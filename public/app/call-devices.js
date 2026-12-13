// ===== 통화 장치 (입출력 장치 · 미터) =====
async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter((device) => device.kind === "audioinput");
    renderDeviceOptions(
      dom.inputDeviceSelect,
      audioInputs,
      "기본 입력",
      "voiceChatInputDeviceId",
    );
    renderDeviceOptions(
      dom.systemInputDeviceSelect,
      audioInputs,
      "선택 안 함",
      "voiceChatSystemInputDeviceId",
    );
    renderDeviceOptions(
      dom.outputDeviceSelect,
      devices.filter((device) => device.kind === "audiooutput"),
      "기본 출력",
      "voiceChatOutputDeviceId",
    );
    selectSafeInputDevice();
    selectDefaultSystemInputDevice();
    if (state.systemSharing || dom.systemAudioToggle.checked) await selectSafeOutputDeviceForSystemShare();
    if (state.currentRoom) await selectSafeOutputDeviceForEchoGuard();
    await applyOutputDevice();
    applyRemoteVolumes();
    updateSetupStatus();
    updateSecurityStatus();
  } catch {
    setMessage("오디오 장치 목록을 불러오지 못했습니다.");
  }
}

async function ensureDeviceLabels() {
  if (!navigator.mediaDevices?.enumerateDevices || !navigator.mediaDevices?.getUserMedia) return;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  if (devices.some((device) => device.kind === "audioinput" && device.label)) return;
  if (!devices.some((device) => device.kind === "audioinput")) return; // 마이크 없음 → openMic 이 무음으로 대신한다

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
  } finally {
    for (const track of stream?.getTracks() || []) track.stop();
  }
}

function renderDeviceOptions(select, devices, fallbackLabel, storageKey) {
  const saved = localStorage.getItem(storageKey || "");
  const previous = select.value || saved || "";
  select.innerHTML = "";
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = fallbackLabel;
  select.append(defaultOption);

  devices.forEach((device, index) => {
    const option = document.createElement("option");
    option.value = device.deviceId;
    option.textContent = device.label || `${fallbackLabel} ${index + 1}`;
    select.append(option);
  });

  if ([...select.options].some((option) => option.value === previous)) {
    select.value = previous;
  }
}

async function applyOutputDevice() {
  state.outputSink.supported = supportsOutputSinkSelection();
  state.outputSink.failed = false;
  state.outputSink.lastError = "";

  if (!state.outputSink.supported) {
    if (dom.outputDeviceSelect.value) {
      state.outputSink.failed = true;
      state.outputSink.lastError = "unsupported";
      setMessage("이 환경에서는 앱 안에서 출력 장치를 바꿀 수 없습니다. 운영체제 출력 장치를 확인해 주세요.");
    }
    updateSetupStatus();
    return !state.outputSink.failed;
  }

  const audios = [dom.localMonitor, ...dom.remoteAudios.querySelectorAll("audio")];
  let ok = true;
  for (const audio of audios) {
    if (!await applySinkToAudio(audio)) ok = false;
  }
  updateSetupStatus();
  return ok;
}

async function applySinkToAudio(audio) {
  state.outputSink.supported = supportsOutputSinkSelection();
  applyPlaybackContextSink();
  if (!audio) return true;
  if (!audio.setSinkId) {
    state.outputSink.failed = Boolean(dom.outputDeviceSelect.value);
    state.outputSink.lastError = state.outputSink.failed ? "unsupported" : "";
    return !state.outputSink.failed;
  }
  try {
    await audio.setSinkId(dom.outputDeviceSelect.value || "");
    return true;
  } catch {
    state.outputSink.failed = true;
    state.outputSink.lastError = "failed";
    setMessage("선택한 출력 장치를 적용하지 못했습니다.");
    return false;
  }
}

function supportsOutputSinkSelection() {
  return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
}

function startPlaybackLevelProbe(playback) {
  const context = getPlaybackAudioContext();
  if (!context || !playback?.sourceStream) return null;

  try {
    const source = context.createMediaStreamSource(playback.sourceStream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    let stopped = false;

    source.connect(analyser);

    const tick = () => {
      playback.level = readAnalyserLevel(analyser, samples);
      const now = Date.now();
      playback.levelUpdatedAt = now;
      // 무음 오탐 방지용 최근(~3초) 피크 레벨 — 순간 값만 보면 말 사이 쉬는 구간을 무음으로 오판한다.
      if (playback.level >= (playback.recentPeakLevel || 0) || now - (playback.recentPeakAt || 0) > 3000) {
        playback.recentPeakLevel = playback.level;
        playback.recentPeakAt = now;
      }
      updatePlaybackOutputLevel(playback);
      updateSystemBleedSuppressor();
      updateLiveEchoGuard();
      updateParticipantMeters();
      frame = requestAnimationFrame(tick);
    };
    tick();

    return {
      stop() {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(frame);
        source.disconnect();
        analyser.disconnect();
      },
    };
  } catch {
    return null;
  }
}

function startMeter(stream, element, onLevel) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !stream) return null;
  const context = new AudioContext({ latencyHint: "interactive" });
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  const samples = new Uint8Array(analyser.fftSize);
  let frame = 0;
  let stopped = false;
  source.connect(analyser);
  context.resume().catch(() => {});

  const tick = () => {
    const level = readAnalyserLevel(analyser, samples);
    onLevel?.(level);
    element?.style?.setProperty("--level", `${Math.min(100, Math.round(level * 420))}%`);
    frame = requestAnimationFrame(tick);
  };
  tick();

  return () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    source.disconnect();
    context.close().catch(() => {});
  };
}

function startLocalMeter() {
  stopMicMeters(false);

  state.rawMicMeterStop = startMeter(new MediaStream([state.rawMicTrack]), null, (level) => {
    state.liveEchoGuard.micLevel = level;
    updateSystemBleedSuppressor();
    updateLiveEchoGuard();
    updateParticipantMeters();
  });

  const sendTrack = state.micTrack || state.rawMicTrack;
  state.localMeterStop = startMeter(new MediaStream([sendTrack]), dom.localMeter, (level) => {
    state.liveEchoGuard.sendMicLevel = level;
    updateParticipantMeters();
  });
}

function stopMicMeters(resetDisplay = true) {
  state.localMeterStop?.();
  state.rawMicMeterStop?.();
  state.localMeterStop = null;
  state.rawMicMeterStop = null;
  state.liveEchoGuard.micLevel = 0;
  state.liveEchoGuard.sendMicLevel = 0;
  if (resetDisplay) dom.localMeter.style.setProperty("--level", "0%");
}

function startRemoteMeter() {
  state.remoteMeterStop?.();
  state.remoteMeterStop = null;
  updateParticipantMeters();
}

function startSystemShareMeter() {
  stopSystemShareMeter();
  if (!state.systemTrack) return;
  state.systemMeterStop = startMeter(new MediaStream([state.systemTrack]), dom.systemMeter, (level) => {
    state.liveEchoGuard.systemLevel = level;
    updateSystemBleedSuppressor();
    updateLiveEchoGuard();
    updateParticipantMeters();
  });
}

function stopSystemShareMeter() {
  state.systemMeterStop?.();
  state.systemMeterStop = null;
  state.liveEchoGuard.systemLevel = 0;
  dom.systemMeter?.style?.setProperty("--level", "0%");
  updateSystemBleedSuppressor();
  updateParticipantMeters();
}

function scheduleProgramAudioSilenceWarning() {
  clearProgramAudioSilenceWarning();
  state.programAudioSilenceTimer = window.setTimeout(() => {
    state.programAudioSilenceTimer = 0;
    if (!state.systemSharing || state.systemCaptureKind !== "program") return;
    if (!getSelectedProgramAudioPids().length) return; // 아직 고른 프로그램이 없으면 조용한 게 정상
    if ((state.liveEchoGuard.systemLevel || 0) >= 0.006) return;
    setMessage("선택한 프로그램 소리가 감지되지 않습니다. 보호된 오디오이거나 보조 프로세스에서 재생되는 앱이면 전체 컴퓨터 공유를 사용하세요.");
  }, 4500);
}

function clearProgramAudioSilenceWarning() {
  if (!state.programAudioSilenceTimer) return;
  window.clearTimeout(state.programAudioSilenceTimer);
  state.programAudioSilenceTimer = 0;
}

async function ensureSystemBleedSuppressor() {
  if (!shouldUseSystemBleedSuppressor()) return;
  if (state.micProcess?.bleedSuppressorNode) {
    updateSystemBleedSuppressor();
    return;
  }
  if (!state.currentRoom || state.applyingSettings) return;
  await replaceMicTrack({ renegotiate: false });
}

function readAnalyserLevel(analyser, samples) {
  analyser.getByteTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) {
    const value = (sample - 128) / 128;
    sum += value * value;
  }
  return Math.sqrt(sum / samples.length);
}

function updateLiveEchoGuard() {
  return;
}

function getMaxRemotePlaybackLevel() {
  let level = 0;
  for (const peer of state.peers.values()) {
    level = Math.max(level, peer.remote.mic?.outputLevel || 0, peer.remote.system?.outputLevel || 0);
  }
  return level;
}

function stopMeters() {
  stopMicMeters();
  state.remoteMeterStop?.();
  stopSystemShareMeter();
  state.remoteMeterStop = null;
}
