// ===== 오디오 설정 (송출 조정 · 음성 처리 · 설정 상태) =====
function tuneSender(sender, role) {
  if (!sender?.setParameters) return;
  const params = sender.getParameters();
  params.encodings = params.encodings?.length ? params.encodings : [{}];
  const encoding = params.encodings[0];
  const high = dom.highQualityToggle.checked;
  const before = role === "screen" ? summarizeSenderParameters(params) : "";
  if (role === "screen") {
    const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
    encoding.maxBitrate = getScreenShareBitrate();
    encoding.maxFramerate = fps;
    encoding.scaleResolutionDownBy = 1;
    // 오디오보다 낮은 우선순위: 화면공유 비디오가 대역폭을 다 차지해
    // 통화/컴퓨터 사운드가 밀리는 것을 막는다.
    encoding.priority = "medium";
    encoding.networkPriority = "medium";
    params.degradationPreference = "maintain-framerate";
  } else {
    encoding.maxBitrate = role === "system" ? high ? 510000 : 320000 : high ? 192000 : 96000;
    encoding.priority = "high";
    encoding.networkPriority = "high";
    delete encoding.maxFramerate;
    delete encoding.scaleResolutionDownBy;
    delete params.degradationPreference;
  }
  sender.setParameters(params)
    .then(() => {
      if (role === "screen") {
        logClientEvent("screen-sender-parameters", `before=${before} after=${summarizeSenderParameters(sender.getParameters())}`);
      }
    })
    .catch((error) => {
      if (role === "screen") recordClientError("screen-set-parameters-failed", `${getErrorText(error)} before=${before}`);
    });
}

function getScreenShareBitrate() {
  // 설정값이 아니라 실제 캡처 크기로 정한다 — 4K로 설정해도 캡처가 1080p면 1080p 상한을 쓴다.
  // 16:9가 아니면 한 변만 기준에 닿으므로(1920x1200→1728x1080 등) 가로·세로 중 하나만 넘어도 그 등급으로 본다.
  const fps = Number(state.screenFps || 30);
  const settings = state.screenTrack?.getSettings?.() || {};
  const width = Number(settings.width || 1920);
  const height = Number(settings.height || 1080);
  const atLeast = (w, h) => width >= w || height >= h;
  if (atLeast(3840, 2160)) return fps >= 60 ? 34000000 : 22000000;
  if (atLeast(2560, 1440)) return fps >= 60 ? 18000000 : 11000000;
  if (atLeast(1920, 1080)) return fps >= 60 ? 9000000 : 6000000;
  return fps >= 60 ? 4500000 : 2800000;
}

function tuneOpus(sdp) {
  const opusPayload = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i)?.[1];
  if (!opusPayload) return sdp;

  const bitrate = dom.highQualityToggle.checked ? 510000 : 256000;
  const ptime = dom.lowLatencyToggle.checked ? 10 : 20;
  const maxptime = dom.lowLatencyToggle.checked ? 10 : 30;
  // 스테레오와 FEC는 항상 켠다. 모노 강제는 컴퓨터 사운드(음악) 음질을 크게 떨어뜨리고,
  // FEC를 끄면 화면공유로 링크가 바빠질 때 패킷 손실이 그대로 잡음이 된다.
  // cbr=1은 같은 비트레이트에서 VBR보다 음질이 나빠 제거.
  const params = [
    `minptime=${ptime}`,
    "maxplaybackrate=48000",
    "useinbandfec=1",
    "stereo=1",
    "sprop-stereo=1",
    `maxaveragebitrate=${bitrate}`,
    "usedtx=0",
  ].join(";");

  const fmtp = new RegExp(`a=fmtp:${opusPayload} .+\\r\\n`, "g");
  if (fmtp.test(sdp)) {
    fmtp.lastIndex = 0;
    sdp = sdp.replace(fmtp, (line) => `${line.trim()};${params}\r\n`);
  } else {
    sdp = sdp.replace(
      new RegExp(`(a=rtpmap:${opusPayload} opus/48000/2\\r\\n)`, "gi"),
      `$1a=fmtp:${opusPayload} ${params}\r\n`,
    );
  }

  sdp = sdp.replace(/a=ptime:\d+\r\n/g, "");
  sdp = sdp.replace(/a=maxptime:\d+\r\n/g, "");
  sdp = sdp.replace(
    new RegExp(`(a=fmtp:${opusPayload} .+\\r\\n)`, "g"),
    `$1a=ptime:${ptime}\r\na=maxptime:${maxptime}\r\n`,
  );
  return sdp;
}

async function applyAudioSettings({ restartMic = false, renegotiate = false } = {}) {
  if (state.applyingSettings) return;
  state.applyingSettings = true;
  try {
    if (restartMic && state.currentRoom) await replaceMicTrack({ renegotiate: !renegotiate });
    for (const peer of state.peers.values()) {
      tuneSender(peer.senders.mic, "mic");
      tuneSender(peer.senders.system, "system");
      applyReceiverLatency(peer);
    }
    if (renegotiate && state.currentRoom) await renegotiatePeers();
    applyRemoteVolumes();
    updateTrackStats();
    setMessage(state.currentRoom ? "오디오 설정을 적용했습니다." : "");
  } catch (error) {
    setMessage(error.message || "오디오 설정을 적용하지 못했습니다.");
  } finally {
    state.applyingSettings = false;
    updateControls();
  }
}

async function repairAudio() {
  if (!state.currentRoom || state.applyingSettings || state.repairingAudio) return;

  const wantsSystem = state.systemSharing || dom.systemAudioToggle.checked;
  const selectedScreenPeerId = state.selectedScreenPeerId;
  const screenViewerStream = dom.screenViewer?.srcObject || null;
  state.applyingSettings = true;
  state.repairingAudio = true;
  state.senderHealth.clear();
  state.latencyHealth.clear();
  setMessage("오디오를 다시 연결하는 중입니다.");
  updateControls();

  try {
    logClientEvent("audio-repair-start", getCallDebugSummary());
    if (state.systemSharing) await stopSystemAudio({ renegotiate: false, notify: false });
    await replaceMicTrack({ renegotiate: false });

    for (const peer of state.peers.values()) {
      tuneSender(peer.senders.mic, "mic");
      applyReceiverLatency(peer);
    }

    if (wantsSystem) {
      dom.systemAudioToggle.checked = true;
      await startSystemAudioShare({ renegotiate: false, notify: false });
    }

    await renegotiatePeers();
    updateTrackStats();
    renderScreenStage();
    setMessage("오디오 복구를 완료했습니다.");
  } catch (error) {
    recordClientError("audio-repair-failed", `${getErrorText(error)} / ${getCallDebugSummary()}`);
    setMessage(error.message || "오디오 복구에 실패했습니다.");
  } finally {
    if (selectedScreenPeerId && getActiveScreenShares().some((item) => item.id === selectedScreenPeerId)) {
      state.selectedScreenPeerId = selectedScreenPeerId;
    }
    if (screenViewerStream && dom.screenViewer && !dom.screenViewer.srcObject) {
      renderScreenStage();
    }
    state.applyingSettings = false;
    state.repairingAudio = false;
    updateControls();
  }
}

async function testAudioSettings() {
  if (isAndroidApp() && state.rawMicTrack?.readyState !== "live") {
    setMessage("앱에서는 통화방에서 마이크를 켠 상태로 진단할 수 있습니다.");
    return;
  }
  let stream = null;
  let track = state.rawMicTrack?.readyState === "live" ? state.rawMicTrack : null;
  try {
    if (!track) {
      await ensureDeviceLabels();
      await refreshDevices();
      selectSafeInputDevice();
      if (dom.systemAudioToggle.checked) await selectSafeOutputDeviceForSystemShare();
      stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: getMicConstraints(),
      });
      track = stream.getAudioTracks()[0];
    }
    if (!track) throw new Error("마이크 트랙을 가져오지 못했습니다.");

    const settings = track.getSettings?.() || {};
    setCompactStat(dom.statSampleRate, formatSampleRate(settings.sampleRate));
    setCompactStat(dom.statChannels, settings.channelCount ? `${settings.channelCount}ch` : "-");
    setCompactStat(dom.statProcessing, getProcessingText(settings));
    setCompactStat(dom.statInput, `${dom.inputDeviceSelect.selectedOptions[0]?.textContent || "-"} / 출력 ${dom.outputDeviceSelect.selectedOptions[0]?.textContent || "-"}`);

    setMessage("짧은 테스트음으로 에코 누수를 확인하는 중입니다.");
    await runEchoLeakProbe(track);
    updateSetupStatus();
    applyRemoteVolumes();
    setMessage(`오디오 진단 완료. ${getEchoProbeMessage()}`);
  } catch (error) {
    setMessage(describeMediaError(error));
  } finally {
    for (const track of stream?.getTracks() || []) track.stop();
  }
}

async function runEchoLeakProbe(track) {
  resetEchoProbe();
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !track || track.readyState !== "live") {
    state.echoProbe.status = "unknown";
    return;
  }

  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const micSource = context.createMediaStreamSource(new MediaStream([track]));
  const analyser = context.createAnalyser();
  const oscillator = context.createOscillator();
  const gainNode = context.createGain();
  const destination = context.createMediaStreamDestination();
  const audio = document.createElement("audio");

  try {
    analyser.fftSize = 1024;
    micSource.connect(analyser);
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gainNode.gain.value = 0.055;
    oscillator.connect(gainNode);
    gainNode.connect(destination);
    audio.autoplay = false;
    audio.playsInline = true;
    audio.srcObject = destination.stream;

    if (!await applySinkToAudio(audio)) {
      state.echoProbe.status = "unknown";
      return;
    }

    await context.resume().catch(() => {});
    const baseline = await measureAnalyserRms(analyser, 280);
    await audio.play();
    oscillator.start();
    const probe = await measureAnalyserRms(analyser, 520);
    oscillator.stop();

    const floor = Math.max(0.0005, baseline);
    const ratio = probe / floor;
    const leaked = probe >= 0.012 && (ratio >= 2.2 || probe - baseline >= 0.008);
    state.echoProbe.status = leaked ? "leak" : "ok";
    state.echoProbe.ratio = ratio;
    state.echoProbe.baseline = baseline;
    state.echoProbe.probe = probe;
  } catch {
    state.echoProbe.status = "unknown";
  } finally {
    audio.remove();
    micSource.disconnect();
    oscillator.disconnect();
    gainNode.disconnect();
    context.close().catch(() => {});
    updateSetupStatus();
  }
}

async function measureAnalyserRms(analyser, durationMs) {
  const samples = new Float32Array(analyser.fftSize);
  const startedAt = performance.now();
  let sum = 0;
  let count = 0;

  while (performance.now() - startedAt < durationMs) {
    analyser.getFloatTimeDomainData(samples);
    for (let index = 0; index < samples.length; index += 1) {
      const value = samples[index];
      sum += value * value;
    }
    count += samples.length;
    await wait(24);
  }

  return count ? Math.sqrt(sum / count) : 0;
}

function resetEchoProbe() {
  state.echoProbe.status = "";
  state.echoProbe.ratio = 0;
  state.echoProbe.baseline = 0;
  state.echoProbe.probe = 0;
  resetLiveEchoGuard();
  updateSetupStatus();
}

function resetLiveEchoGuard() {
  if (state.liveEchoGuard.protectionTimer) {
    window.clearTimeout(state.liveEchoGuard.protectionTimer);
    state.liveEchoGuard.protectionTimer = 0;
  }
  state.liveEchoGuard.status = "";
  state.liveEchoGuard.micLevel = 0;
  state.liveEchoGuard.sendMicLevel = 0;
  state.liveEchoGuard.remoteLevel = 0;
  state.liveEchoGuard.strikes = 0;
  state.liveEchoGuard.lastDetectedAt = 0;
  state.liveEchoGuard.lastSampleAt = 0;
  state.liveEchoGuard.protectUntil = 0;
  applyMicTrackEnabled();
}

function getEchoProbeMessage() {
  if (state.echoProbe.status === "leak") {
    return "에코 누수가 감지됐습니다. 출력 소리가 마이크로 들어오고 있습니다.";
  }
  if (state.echoProbe.status === "ok") return "에코 누수는 감지되지 않았습니다.";
  return "에코 누수 측정은 확인하지 못했습니다.";
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function updateSetupStatus() {
  dom.statSetup.textContent = getSetupStatusText();
}

function updateSecurityStatus() {
  if (window.isSecureContext) {
    dom.statSecurity.textContent = state.config.secure ? "HTTPS" : "로컬 허용";
    return;
  }
  dom.statSecurity.textContent = "HTTPS 필요";
}

function getSetupStatusText() {
  if (!window.isSecureContext && !isLocalHost(location.hostname)) return "보안 확인";
  const issue = getWindowsAudioRoutingIssue() || getMacAudioRoutingIssue();
  if (issue) return issue;
  return "좋음";
}

function assertSafeMacAudioRouting(wantsSystem = state.systemSharing || dom.systemAudioToggle.checked) {
  const issue = getWindowsAudioRoutingIssue(wantsSystem) || getMacAudioRoutingIssue(wantsSystem);
  if (!issue) return;
  throw new Error(getAudioRoutingMessage(issue));
}

// 전체 컴퓨터 소리 공유 중 헤드셋 출력을 "문제"로 보고하지 않는다 — 사용자가 원치 않으면
// 프로그램별 소리 공유를 직접 선택한다(자동 강제전환/차단 없음).
function getWindowsAudioRoutingIssue(wantsSystem = state.systemSharing || dom.systemAudioToggle.checked) {
  if (!wantsSystem || !desktop.isDesktop || desktop.platform !== "win32") return "";
  if (isProgramSystemAudioMode()) return "";
  if (state.outputSink.failed) {
    return state.outputSink.lastError === "unsupported" ? "출력 미지원" : "출력 실패";
  }
  return "";
}

function getMacAudioRoutingIssue(wantsSystem = state.systemSharing || dom.systemAudioToggle.checked) {
  if (wantsSystem && state.outputSink.failed) {
    return state.outputSink.lastError === "unsupported" ? "출력 미지원" : "출력 실패";
  }
  if (!desktop.isDesktop || desktop.platform !== "darwin") return "";

  const micOption = dom.inputDeviceSelect.selectedOptions[0];
  const outputOption = dom.outputDeviceSelect.selectedOptions[0];
  const systemOption = dom.systemInputDeviceSelect.selectedOptions[0];
  const needsEchoSafeOutput = wantsSystem;

  if (!micOption?.value || isVirtualAudioDeviceLabel(micOption.textContent)) return "마이크 확인";
  if (needsEchoSafeOutput && (!outputOption?.value || isVirtualAudioDeviceLabel(outputOption.textContent))) return "출력 확인";

  if (!wantsSystem) return "";
  if (!systemOption?.value) return "컴퓨터 입력 없음";
  if (systemOption.value === micOption.value) return "입력 중복";
  if (!isVirtualAudioDeviceLabel(systemOption.textContent)) return "컴퓨터 입력 확인";

  return "";
}

function getAudioRoutingMessage(issue) {
  return getMacAudioRoutingMessage(issue);
}

function getMacAudioRoutingMessage(issue) {
  if (issue === "마이크 확인") return "macOS에서는 입력 장치를 실제 마이크로 선택해야 에코가 줄어듭니다.";
  if (issue === "출력 확인") return "macOS에서는 출력 장치를 실제 스피커/헤드폰으로 명시 선택해야 에코를 막을 수 있습니다.";
  if (issue === "출력 미지원") return "이 환경에서는 앱 안에서 출력 장치를 바꿀 수 없습니다. 운영체제 출력 장치를 먼저 확인해 주세요.";
  if (issue === "출력 실패") return "선택한 출력 장치를 적용하지 못했습니다. 다른 출력 장치를 선택해 주세요.";
  if (issue === "에코 누수") return "출력 소리가 마이크로 다시 들어오고 있습니다. 헤드폰을 쓰거나 출력/입력 장치를 바꿔 주세요.";
  if (issue === "컴퓨터 입력 없음") return "컴퓨터 사운드를 공유하려면 BlackHole 또는 Loopback 같은 컴퓨터 입력 장치를 선택해 주세요.";
  if (issue === "입력 중복") return "마이크 입력과 컴퓨터 입력은 서로 다른 장치여야 합니다.";
  if (issue === "컴퓨터 입력 확인") return "컴퓨터 입력은 BlackHole 또는 Loopback 같은 가상 입력 장치여야 합니다.";
  return "오디오 장치 설정을 확인해 주세요.";
}

function getProcessingText(settings) {
  const noise = formatSetting(settings.noiseSuppression, shouldUseNativeNoiseSuppression());
  const gain = formatSetting(settings.autoGainControl, dom.autoGainToggle.checked);
  return `잡음 ${noise} / 자동 ${gain} / 힌트 ${getProcessingHintText()} / 보조 ${getLocalProcessingText()}`;
}

function getProcessingHintText() {
  const parts = [];
  if (shouldUseNativeNoiseSuppression()) parts.push("NS강");
  if (dom.noiseSuppressionToggle.checked && getNoiseGateStrength() > 0) parts.push(`게이트${Math.round(getNoiseGateStrength() * 100)}%`);
  if (dom.autoGainToggle.checked) parts.push("AGC");
  return parts.length ? `Chromium ${parts.join("+")}` : "꺼짐";
}

function getLocalProcessingText() {
  const planned = getPlannedLocalProcessingParts();
  if (!state.micProcess) {
    if (state.rawMicTrack?.readyState === "live" && planned.length) return `네이티브 ${planned.join("+")}`;
    return planned.length ? `예정 ${planned.join("+")}` : "꺼짐";
  }
  const parts = [];
  if (state.micProcess.gateNode) parts.push(`게이트${Math.round(getNoiseGateStrength() * 100)}%`);
  if (state.micProcess.compressor) parts.push("압축");
  if (state.micProcess.bleedSuppressorNode) parts.push(getBleedSuppressorText());
  if (Math.abs(getMicGain() - 1) >= 0.001) parts.push("증폭");
  return parts.length ? parts.join("+") : "필터";
}

function getBleedSuppressorText() {
  return "";
}

function getPlannedLocalProcessingParts() {
  const parts = [];
  if (dom.noiseSuppressionToggle.checked && getNoiseGateStrength() > 0) parts.push(`게이트${Math.round(getNoiseGateStrength() * 100)}%`);
  if (dom.autoGainToggle.checked) parts.push("AGC");
  if (Math.abs(getMicGain() - 1) >= 0.001) parts.push("증폭");
  return parts;
}

function formatSetting(actual, requested) {
  if (typeof actual === "boolean") return actual ? "켜짐" : "꺼짐";
  return requested ? "요청" : "꺼짐";
}

function applyMicGainLabel() {
  dom.micGainValue.textContent = `${Math.round(getMicGain() * 100)}%`;
  if (state.micProcess?.gainNode) state.micProcess.gainNode.gain.value = getMicGain();
}

function getMicGain() {
  return Number(dom.micGainInput.value || 100) / 100;
}

function applyNoiseGateLabel() {
  const strength = getNoiseGateStrength();
  if (strength <= 0) {
    dom.noiseGateValue.textContent = "꺼짐";
  } else if (strength < 0.4) {
    dom.noiseGateValue.textContent = "부드럽게";
  } else if (strength < 0.75) {
    dom.noiseGateValue.textContent = "보통";
  } else {
    dom.noiseGateValue.textContent = "강하게";
  }
  updateTrackStats();
}

function getNoiseGateStrength() {
  return Math.max(0, Math.min(1, Number(dom.noiseGateInput.value || 0) / 100));
}

function shouldUseNativeNoiseSuppression() {
  return dom.noiseSuppressionToggle.checked;
}

function getNoiseGateSettings() {
  const strength = getNoiseGateStrength();
  return {
    noiseFloor: 0.005,
    minNoiseFloor: 0.002,
    maxNoiseFloor: 0.022,
    noiseAdaptRatio: 1.45 + strength * 0.3,
    minThreshold: 0.0035 + strength * 0.002,
    thresholdScale: 1.55 + strength * 1.55,
    openScale: 1.25 + strength * 0.2,
    closedGain: Math.max(0.04, 0.55 - strength * 0.52),
    holdGain: Math.max(0.22, 0.76 - strength * 0.54),
    attack: 0.22 + strength * 0.23,
    release: 0.22 - strength * 0.1,
    holdMs: 150,
    levelMs: 10,
  };
}
