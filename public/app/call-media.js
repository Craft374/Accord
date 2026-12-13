// ===== 통화 미디어 (입장 · 마이크 · 음소거) =====
async function joinRoom(roomId) {
  if (state.currentRoom?.id === roomId) return;
  if (!await prepareForRoom()) return;
  sendSocket({ type: "join-room", roomId });
}

async function prepareForRoom() {
  leaveRoom("", false);
  try {
    state.callSessionId = makeSessionId();
    logClientEvent("call-session-start", state.callSessionId);
    ensureSecureAudioContext();
    await openLocalMedia();
    return true;
  } catch (error) {
    setStatus("마이크 실패", "bad");
    setMessage(describeMediaError(error));
    stopLocalMedia();
    sendAndroidControl({ type: "call", active: false }); // 방에 못 들어갔다 — 앱의 통화 유지도 끈다
    return false;
  }
}

function ensureSecureAudioContext() {
  if (window.isSecureContext || isLocalHost(location.hostname)) return;
  throw new Error("HTTPS가 아니라서 마이크/오디오 처리 기능이 막힐 수 있습니다. 서버를 HTTPS로 열어 주세요.");
}

async function openLocalMedia() {
  stopLocalMedia();
  // 안드로이드 앱에서는 장치 이름을 얻으려고 마이크를 잠깐 여는 것도 하지 않는다. 기본 제약(에코 제거)으로 열리면
  // 그 순간 통화 모드가 켜지고, 그때 만들어진 소리 출력이 통화 스트림으로 굳어 음소거로 들어와도 통화 모드가 된다.
  // (웹뷰는 마이크를 한 번 허용하면 그 뒤로 장치 이름을 그냥 보여 준다.)
  if (!isAndroidApp()) await ensureDeviceLabels();
  await refreshDevices();
  selectSafeInputDevice();
  if (dom.systemAudioToggle.checked && !await selectSafeOutputDeviceForSystemShare()) {
    throw new Error(getWindowsSystemShareOutputMessage());
  }
  assertSafeMacAudioRouting(Boolean(dom.systemAudioToggle.checked));
  // 모바일은 음소거로 들어오면 마이크를 아예 열지 않는다 — 한 번이라도 열면 OS 가 통화 모드로 잡는다.
  // 마이크를 켜는 순간 syncMobileMicCapture 가 연다.
  if (isMobileWeb() && state.muted) {
    rebuildLocalStream();
  } else {
    await openMic();
    rebuildLocalStream();
    dom.localMonitor.srcObject = new MediaStream([state.rawMicTrack]);
    startLocalMeter();
  }
  updateTrackStats();
  updateControls();
  warnIfVirtualInputBleeds();

  if (dom.systemAudioToggle.checked) {
    await startSystemAudioShare();
  }
}

async function openMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("이 브라우저에서는 마이크를 사용할 수 없습니다. HTTPS 주소로 접속했는지 확인해 주세요.");
  }
  try {
    state.rawMicStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: getMicConstraints(),
    });
  } catch (error) {
    // 마이크가 없는 PC(행사장 데스크탑 등)도 듣기 전용으로 들어갈 수 있게 무음 트랙으로 대신한다.
    if (error?.name !== "NotFoundError") throw error;
    state.silentMicContext ||= new (window.AudioContext || window.webkitAudioContext)();
    state.rawMicStream = state.silentMicContext.createMediaStreamDestination().stream;
    state.muted = true; // 저장하지 않는다(퇴장 시 resetRoomState 가 선호값으로 되돌린다)
    setMessage("마이크가 없어 듣기 전용으로 들어갑니다.");
  }

  state.rawMicTrack = state.rawMicStream.getAudioTracks()[0] || null;
  if (!state.rawMicTrack) throw new Error("마이크 트랙이 없습니다.");

  await enforceMicProcessingConstraints();
  state.rawMicTrack.contentHint = "speech";
  applyMicTrackEnabled();
  state.rawMicTrack.addEventListener("ended", () => scheduleMicRestart("마이크 연결이 끊겨 다시 여는 중입니다."));
  state.micTrack = await createSendMicTrack();
  applyMicTrackEnabled();
}

// 에코 제거(AEC)는 기능 자체를 제거했다. 목소리를 갉아먹는 부작용이 커서 PC 에서는 항상 끈 상태로 캡처한다.
// 앱(폰·태블릿)은 내장 스피커로 듣는 게 기본이라 끄면 상대가 자기 목소리 에코를 듣는다 → 앱에서만 켠다.
function getSpeechProcessingConstraints(noise, autoGain) {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() || {};
  const constraints = {
    echoCancellation: isAndroidApp(),
    noiseSuppression: noise,
    autoGainControl: autoGain,
  };
  if (supported.voiceIsolation) constraints.voiceIsolation = noise;
  return constraints;
}

function getLegacyWebRtcProcessingConstraints(noise, autoGain) {
  return {
    googNoiseSuppression: noise,
    googNoiseSuppression2: noise,
    googAutoGainControl: autoGain,
    googAutoGainControl2: autoGain,
    googHighpassFilter: noise,
    googTypingNoiseDetection: noise,
  };
}

function getAudioProcessingAdvancedConstraints(noise, autoGain) {
  return [
    getSpeechProcessingConstraints(noise, autoGain),
    getLegacyWebRtcProcessingConstraints(noise, autoGain),
  ];
}

function getMicConstraints() {
  const deviceId = dom.inputDeviceSelect.value;
  const noise = shouldUseNativeNoiseSuppression();
  const autoGain = dom.autoGainToggle.checked;
  const constraints = {
    ...getSpeechProcessingConstraints(noise, autoGain),
    ...getLegacyWebRtcProcessingConstraints(noise, autoGain),
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    latency: { ideal: dom.lowLatencyToggle.checked ? 0.01 : 0.02 },
    channelCount: { ideal: dom.highQualityToggle.checked ? 2 : 1 },
    advanced: getAudioProcessingAdvancedConstraints(noise, autoGain),
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  return constraints;
}

async function enforceMicProcessingConstraints() {
  if (!state.rawMicTrack?.applyConstraints) return;
  const noise = shouldUseNativeNoiseSuppression();
  const autoGain = dom.autoGainToggle.checked;
  const constraints = {
    ...getSpeechProcessingConstraints(noise, autoGain),
    ...getLegacyWebRtcProcessingConstraints(noise, autoGain),
    latency: { ideal: dom.lowLatencyToggle.checked ? 0.01 : 0.02 },
    sampleRate: { ideal: 48000 },
    advanced: getAudioProcessingAdvancedConstraints(noise, autoGain),
  };
  await state.rawMicTrack.applyConstraints(constraints).catch(() => {});
}

async function createSendMicTrack() {
  closeMicProcess();
  const gain = getMicGain();
  const fallback = getMicFallbackProcessing(state.rawMicTrack?.getSettings?.() || {});
  if (!fallback.enabled) return state.rawMicTrack;

  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return state.rawMicTrack;

  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const source = context.createMediaStreamSource(new MediaStream([state.rawMicTrack]));
  const highpass = context.createBiquadFilter();
  const lowpass = context.createBiquadFilter();
  const gainNode = context.createGain();
  const destination = context.createMediaStreamDestination();

  highpass.type = "highpass";
  highpass.frequency.value = 85;
  highpass.Q.value = 0.7;
  lowpass.type = "lowpass";
  lowpass.frequency.value = 12000;
  lowpass.Q.value = 0.7;
  gainNode.gain.value = gain;

  source.connect(highpass);
  highpass.connect(lowpass);
  let tail = lowpass;
  const nodes = [source, highpass, lowpass];

  const gateNode = fallback.noiseGate ? await createNoiseGateNode(context) : null;
  if (gateNode) {
    tail.connect(gateNode);
    tail = gateNode;
    nodes.push(gateNode);
  }

  const compressor = fallback.compressor ? context.createDynamicsCompressor() : null;
  if (compressor) {
    compressor.threshold.value = -34;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;
    tail.connect(compressor);
    tail = compressor;
    nodes.push(compressor);
  }

  const bleedSuppressorNode = fallback.bleedSuppressor ? context.createGain() : null;
  if (bleedSuppressorNode) {
    bleedSuppressorNode.gain.value = 1;
    tail.connect(bleedSuppressorNode);
    tail = bleedSuppressorNode;
    nodes.push(bleedSuppressorNode);
  }

  tail.connect(gainNode);
  gainNode.connect(destination);
  nodes.push(gainNode, destination);
  context.resume().catch(() => {});

  state.micProcess = { context, nodes, source, gainNode, destination, gateNode, compressor, bleedSuppressorNode };
  updateSystemBleedSuppressor();
  const track = destination.stream.getAudioTracks()[0];
  track.contentHint = "speech";
  return track;
}

function getMicFallbackProcessing(settings = {}) {
  const manualGain = Math.abs(getMicGain() - 1) >= 0.001;
  const nativeNoise = settings.noiseSuppression === true;
  const nativeGain = settings.autoGainControl === true;
  const noiseGate = dom.noiseSuppressionToggle.checked && getNoiseGateStrength() > 0;
  const compressor = dom.autoGainToggle.checked && settings.autoGainControl === false;
  const bleedSuppressor = shouldUseSystemBleedSuppressor();

  return {
    enabled: manualGain || noiseGate || compressor || bleedSuppressor,
    noiseGate,
    compressor,
    bleedSuppressor,
    nativeNoise,
    nativeGain,
  };
}

function shouldUseSystemBleedSuppressor() {
  return false;
}

async function createNoiseGateNode(context) {
  const workletNode = await createAudioWorkletNoiseGateNode(context);
  if (workletNode) return workletNode;
  return createScriptNoiseGateNode(context);
}

async function createAudioWorkletNoiseGateNode(context) {
  if (!context.audioWorklet || !window.AudioWorkletNode) return null;

  try {
    await context.audioWorklet.addModule("noise-gate-worklet.js");
    return new AudioWorkletNode(context, "voice-noise-gate", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      // 스테레오 마이크는 첫 채널만 보지 않고 브라우저가 (L+R)/2로 모노로 섞어서 넣게 한다.
      channelCount: 1,
      channelCountMode: "explicit",
      outputChannelCount: [1],
      processorOptions: getNoiseGateSettings(),
    });
  } catch {
    return null;
  }
}

function createScriptNoiseGateNode(context) {
  if (!context.createScriptProcessor) return null;

  const node = context.createScriptProcessor(256, 1, 1);
  const settings = getNoiseGateSettings();
  let noiseFloor = settings.noiseFloor;
  let gateGain = 1;
  let level = 0;
  let holdLeftMs = 0;

  node.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    const output = event.outputBuffer.getChannelData(0);
    let sum = 0;
    for (let index = 0; index < input.length; index += 1) sum += input[index] * input[index];

    const rms = Math.sqrt(sum / input.length);
    if (rms < noiseFloor * settings.noiseAdaptRatio) {
      noiseFloor = Math.min(settings.maxNoiseFloor, Math.max(settings.minNoiseFloor, noiseFloor * 0.985 + rms * 0.015));
    }

    // 판단은 평활화한 레벨로 하고 열린 뒤엔 holdMs 동안 유지한다(noise-gate-worklet.js와 같은 로직).
    const blockMs = input.length / context.sampleRate * 1000;
    level += (rms - level) * (1 - Math.exp(-blockMs / settings.levelMs));
    const threshold = Math.max(settings.minThreshold, noiseFloor * settings.thresholdScale);
    const openThreshold = threshold * settings.openScale;
    holdLeftMs = level >= openThreshold ? settings.holdMs : holdLeftMs - blockMs;
    const target = holdLeftMs > 0 ? 1 : level < threshold ? settings.closedGain : settings.holdGain;
    gateGain += (target - gateGain) * (target > gateGain ? settings.attack : settings.release);

    for (let index = 0; index < input.length; index += 1) {
      output[index] = input[index] * gateGain;
    }
  };

  return node;
}

async function replaceMicTrack({ renegotiate = true } = {}) {
  if (!isMobileWeb()) return openReplacementMic({ renegotiate });
  // 모바일: 마이크 열기를 한 번에 하나씩만 한다. 겹치면 먼저 연 스트림이 고아로 남아 음소거해도 통화 모드가 안 풀린다.
  state.micReplacing = (state.micReplacing || Promise.resolve())
    .catch(() => {})
    .then(() => openReplacementMic({ renegotiate }));
  return state.micReplacing;
}

async function openReplacementMic({ renegotiate }) {
  // 모바일 음소거 중에는 어떤 경로(설정 변경·오디오 복구·자동 재시작)로도 마이크를 다시 열지 않는다.
  if (shouldReleaseMicWhileMuted()) {
    await syncMobileMicCapture();
    return;
  }
  stopMicOnly();
  selectSafeInputDevice();
  if ((state.systemSharing || dom.systemAudioToggle.checked) && !await selectSafeOutputDeviceForSystemShare()) {
    throw new Error(getWindowsSystemShareOutputMessage());
  }
  assertSafeMacAudioRouting(state.systemSharing);
  await openMic();
  // 모바일: 마이크를 여는 사이 방을 나갔거나 다시 음소거했으면 바로 놓는다(열린 채 남으면 통화 모드가 안 풀린다).
  if (isMobileWeb() && (!state.currentRoom || state.muted)) {
    stopMicOnly();
    rebuildLocalStream();
    syncAndroidCallMode();
    return;
  }
  rebuildLocalStream();
  dom.localMonitor.srcObject = new MediaStream([state.rawMicTrack]);

  let needsRenegotiate = false;
  for (const peer of state.peers.values()) {
    if (!peer.senders.mic || !peer.localStreams.mic) {
      if (peer.senders.mic) peer.pc.removeTrack(peer.senders.mic);
      peer.senders.mic = addLocalTrack(peer, state.micTrack, "mic");
      needsRenegotiate = true;
    } else {
      await peer.senders.mic.replaceTrack(state.micTrack);
      sendTrackInfo(peer, peer.localStreams.mic.id, "mic");
    }
    tuneSender(peer.senders.mic, "mic");
  }
  if (needsRenegotiate && renegotiate) await renegotiatePeers();

  startLocalMeter();
  updateTrackStats();
  warnIfVirtualInputBleeds();
  syncAndroidCallMode();
}

function rebuildLocalStream() {
  const tracks = [];
  if (state.micTrack) tracks.push(state.micTrack);
  if (state.systemTrack) tracks.push(state.systemTrack);
  if (state.screenTrack) tracks.push(state.screenTrack);
  state.localStream = new MediaStream(tracks);
  dom.localState.textContent = getLocalStateText();
}

function toggleMute(persist = true) {
  state.muted = !state.muted;
  if (persist) localStorage.setItem("accordMicMutePref", state.muted ? "1" : "0");
  applyMicTrackEnabled();
  playUiSound(state.muted ? "micOff" : "micOn", state.currentRoom?.id);
  dom.localState.textContent = getLocalStateText();
  updateControls();
  // 상태 변화를 즉시 반영 — 주기 전송(~2초)만 기다리면 표시가 어긋난다.
  renderParticipants();
  for (const peer of state.peers.values()) sendMediaStatus(peer);
  syncMobileMicCapture().catch(() => {});
  if (state.currentRoom) sendSocket({ type: "stats:media", kind: "mic", on: !state.muted });
}

function applyMicTrackEnabled() {
  const enabled = !state.muted && !isMicSendProtected();
  if (state.rawMicTrack) state.rawMicTrack.enabled = enabled;
  if (state.micTrack) state.micTrack.enabled = enabled;
  dom.localState.textContent = getLocalStateText();
}

function updateSystemBleedSuppressor() {
  const node = state.micProcess?.bleedSuppressorNode;
  if (!node) {
    state.liveEchoGuard.bleedGain = 1;
    return;
  }

  const target = getSystemBleedSuppressorGain();
  state.liveEchoGuard.bleedGain = target;
  try {
    const currentTime = state.micProcess.context.currentTime;
    node.gain.setTargetAtTime(target, currentTime, target < node.gain.value ? 0.025 : 0.08);
  } catch {
    node.gain.value = target;
  }
}

function getSystemBleedSuppressorGain() {
  if (!state.currentRoom || !shouldUseSystemBleedSuppressor()) return 1;
  const system = state.systemSharing ? state.liveEchoGuard.systemLevel || 0 : 0;
  const remote = getMaxRemotePlaybackLevel();
  const reference = Math.max(system, remote);
  const mic = state.liveEchoGuard.micLevel || 0;
  if (reference < 0.025 || mic < 0.012) return 1;
  if (state.liveEchoGuard.status === "suspect") return 0.12;

  const ratio = mic / Math.max(reference, 0.001);
  if (ratio < 0.4) return 0.18;
  if (ratio < 0.75) return 0.35;
  if (ratio < 1.1 && reference > 0.05) return 0.55;
  return 1;
}

function isMicSendProtected() {
  return false;
}

function protectMicSend(durationMs = 1200) {
  state.liveEchoGuard.protectUntil = 0;
}

function leaveRoom(message = "방에서 나갔습니다.", notifyServer = true) {
  if (notifyServer && state.currentRoom) sendSocket({ type: "leave-room" });
  resetRoomState();
  setMessage(message);
}

function resetRoomState() {
  for (const peerId of [...state.peers.keys()]) removePeer(peerId);
  stopLocalMedia();
  syncAndroidCallMode(); // 방을 나오면(끊김 포함) 미디어 모드로 되돌린다
  stopStatsTimer();
  stopHealthTimer();
  state.currentRoom = null;
  state.deafened = false;
  state.muted = localStorage.getItem("accordMicMutePref") === "1";
  dom.remoteState.textContent = "대기";
  dom.remoteMeter.style.setProperty("--level", "0%");
  resetStatsView();
  renderCurrentRoom();
  renderParticipants();
  updateControls();
}

function removePeer(peerId) {
  const peer = state.peers.get(peerId);
  if (!peer) return;
  if (peer.offerRetryTimer) window.clearTimeout(peer.offerRetryTimer);
  clearPeerReconnectTimer(peer);
  cleanupPlayback(peer.remote.mic);
  cleanupPlayback(peer.remote.system);
  cleanupScreenPlayback(peer.remote.screen);
  peer.pc.close();
  state.peers.delete(peerId);
  state.senderHealth.delete(`${peerId}:mic`);
  state.senderHealth.delete(`${peerId}:system`);
  state.senderHealth.delete(`${peerId}:screen`);
  state.mediaRepairCooldowns.delete(`${peerId}:mic`);
  state.mediaRepairCooldowns.delete(`${peerId}:system`);
  state.mediaRepairCooldowns.delete(`${peerId}:screen`);
  state.latencyHealth.delete(peerId);
  state.latencyNudges.delete(peerId);
  if (state.peers.size === 0) {
    dom.remoteState.textContent = "대기";
    dom.remoteMeter.style.setProperty("--level", "0%");
  }
  if (state.selectedScreenPeerId === peerId) {
    state.selectedScreenPeerId = "";
    renderScreenStage();
  }
  updateCallStatus();
}

function stopLocalMedia() {
  stopMeters();
  clearProgramAudioSilenceWarning();
  cleanupLocalScreenShare();
  stopMicOnly();
  state.ignoreSystemEndedUntil = Date.now() + 1200;
  // 프로그램별·전체 컴퓨터 소리(윈도우 헬퍼)와 안드로이드 사운드 공유는 트랙만 멈추면 캡처가 계속 도므로 함께 끈다.
  if (state.programAudioProcess) stopProgramAudioProcess().catch(() => {});
  for (const track of state.systemStream?.getTracks() || []) track.stop();
  state.systemStream = null;
  state.systemCaptureTrack = null;
  state.systemTrack = null;
  state.systemSharing = false;
  state.localStream = null;
  state.senderHealth.clear();
  state.micSendSilentStrikes = 0;
  state.latencyHealth.clear();
  state.latencyNudges.clear();
  state.mediaRepairCooldowns.clear();
  resetLiveEchoGuard();
  dom.localMonitor.srcObject = null;
  dom.localState.textContent = "꺼짐";
  dom.localMeter.style.setProperty("--level", "0%");
}

// 모바일 브라우저는 마이크 캡처가 살아있는 동안 OS가 통화 모드로 전환해
// 볼륨 버튼이 미디어 볼륨 대신 통화 볼륨을 조절한다.
// 뮤트 중에는 캡처를 완전히 놓아 미디어 볼륨 조절이 되게 한다.
function shouldReleaseMicWhileMuted() {
  return isMobileWeb() && state.muted && Boolean(state.currentRoom);
}

async function syncMobileMicCapture() {
  if (!isMobileWeb() || !state.currentRoom) return;
  if (state.muted && state.rawMicTrack) {
    for (const peer of state.peers.values()) {
      if (!peer.senders.mic) continue;
      await peer.senders.mic.replaceTrack(null).catch(() => {});
    }
    if (!state.muted) return; // 놓는 사이 다시 켰다 — 마이크를 그대로 둔다
    stopMicOnly();
    rebuildLocalStream();
    updateTrackStats();
    syncAndroidCallMode();
    return;
  }
  if (!state.muted && !state.rawMicTrack) {
    try {
      await replaceMicTrack({ renegotiate: true });
    } catch (error) {
      recordClientError("mobile-mic-reacquire-failed", getErrorText(error));
      setMessage(error.message || "마이크를 다시 켜지 못했습니다.");
      // 못 열었으면 음소거로 되돌린다 — 그대로 두면 상태 점검이 2초마다 마이크 열기를 끝없이 다시 시도한다.
      state.muted = true;
      applyMicTrackEnabled();
      updateControls();
    }
  }
}

// 앱에 지금 마이크를 실제로 잡고 있는지 알린다(앱: 꺼짐이면 볼륨 키를 미디어 볼륨으로).
// 통화 모드 자체는 크로뮴이 정한다 — 에코 제거가 켜진 마이크가 열려 있는 동안만 통화 모드이고, 그때 열린 소리 출력만
// 통화 스트림이 된다. 그래서 '음소거면 마이크를 아예 열지 않는다'를 지키는 것이 통화 모드를 피하는 방법이다.
function syncAndroidCallMode() {
  if (!isAndroidApp()) return;
  // 음소거 표시가 아니라 마이크를 실제로 잡고 있는지로 알린다(방 밖·권한으로 막힌 음소거 포함).
  const micOn = state.rawMicTrack?.readyState === "live";
  sendAndroidControl({ type: "mic", on: micOn });
  logClientEvent("android-mic", `on=${micOn} muted=${state.muted} room=${state.currentRoom ? 1 : 0}`);
}

function stopMicOnly() {
  stopMicMeters();
  state.ignoreMicEndedUntil = Date.now() + 1200;
  if (state.micRestartTimer) {
    window.clearTimeout(state.micRestartTimer);
    state.micRestartTimer = 0;
  }
  closeMicProcess();
  const stopped = new Set();
  for (const stream of [state.rawMicStream]) {
    for (const track of stream?.getTracks() || []) {
      if (stopped.has(track)) continue;
      stopped.add(track);
      track.stop();
    }
  }
  if (state.micTrack && !stopped.has(state.micTrack)) state.micTrack.stop();
  state.rawMicStream = null;
  state.rawMicTrack = null;
  state.micTrack = null;
  state.liveEchoGuard.micLevel = 0;
  state.liveEchoGuard.sendMicLevel = 0;
  updateSystemBleedSuppressor();
}

function closeMicProcess() {
  for (const node of state.micProcess?.nodes || []) {
    node.disconnect?.();
  }
  state.micProcess?.gateNode?.port?.close?.();
  state.micProcess?.context?.close?.().catch(() => {});
  state.micProcess = null;
}

async function scheduleMicRestart(message) {
  if (!state.currentRoom || state.applyingSettings) return;
  if (Date.now() < state.ignoreMicEndedUntil) return;
  if (state.micRestartTimer) return;
  setMessage(message);
  state.micRestartTimer = window.setTimeout(() => {
    state.micRestartTimer = 0;
    applyAudioSettings({ restartMic: true });
  }, 250);
}
