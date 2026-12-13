// ===== 컴퓨터 소리 공유 =====
// 우상단 아이콘·통화 캡슐 공용: 컴퓨터 소리 공유 켜기/끄기. 끝나면 버튼 상태를 다시 그린다.
async function toggleSystemAudioShare() {
  dom.systemAudioToggle.checked = !dom.systemAudioToggle.checked;
  try { await handleSystemAudioToggle(); } finally { updateControls(); }
}

async function handleSystemAudioToggle() {
  if (!dom.systemAudioToggle.checked) {
    if (state.currentRoom) {
      announceMediaIntent("soundOff");
      await stopSystemAudio();
    }
    return;
  }

  if (!state.currentRoom) {
    setMessage("방에 들어가면 컴퓨터 사운드가 같이 켜집니다.");
    return;
  }

  announceMediaIntent("soundOn");
  await startSystemAudioShare();
}

async function startSystemAudioShare(options = {}) {
  if (state.systemSharing) return;

  if (isProgramSystemAudioMode()) {
    await startProgramSystemAudioShare(options);
    return;
  }

  if (isVirtualSystemAudioSupported()) {
    await startVirtualSystemAudioShare(options);
    return;
  }

  if (!isDirectSystemAudioSupported()) {
    dom.systemAudioToggle.checked = false;
    setMessage("이 환경에서는 컴퓨터 사운드 공유를 지원하지 않습니다.");
    return;
  }

  await (isAndroidApp() ? startAndroidSoundShare(options) : startDisplaySystemAudioShare(options));
}

async function startProgramSystemAudioShare(options = {}) {
  try {
    dom.systemAudioToggle.disabled = true;
    const stream = await getProgramSystemAudioStream();
    const track = stream.getAudioTracks()[0];
    if (!track) {
      await stopProgramAudioProcess();
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("프로그램별 오디오 트랙을 만들지 못했습니다.");
    }

    const message = getSelectedProgramAudioPids().length
      ? "선택한 프로그램 소리만 공유 중입니다."
      : "프로그램 소리 공유를 켰습니다. 공유할 프로그램을 목록에서 고르세요.";
    await attachSystemTrack(stream, track, message, "program", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    recordClientError("program-audio-start-failed", error.message || String(error));
    setMessage(`프로그램별 캡처 실패: ${error.message || "시작하지 못했습니다."}`);
    await stopProgramAudioProcess();
  } finally {
    updateControls();
  }
}

// allPrograms = 전체 컴퓨터 소리 공유: 선택 대신 메인이 기본 출력 장치에서 소리 내는 프로그램을 계속 골라 붙인다.
// pids가 비어 있으니 프로그램 하나가 꺼져 헬퍼가 끝나도 공유 전체를 끄지 않는다.
async function getProgramSystemAudioStream({ allPrograms = false } = {}) {
  let pids = [];
  if (!allPrograms) {
    if (!state.programAudioSourcesLoaded) {
      await refreshProgramAudioSources({ silent: true });
    }

    pids = getSelectedProgramAudioCapturePids();
    if (!isProgramSystemAudioSupported()) throw new Error("Windows 프로그램별 캡처를 사용할 수 없습니다.");
  }

  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !window.AudioWorkletNode) throw new Error("AudioWorklet을 사용할 수 없습니다.");

  await stopProgramAudioProcess();

  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const destination = context.createMediaStreamDestination();
  let node = null;
  let portListener = null;
  let unsubscribeData = null;
  let unsubscribeStopped = null;

  try {
    await context.audioWorklet.addModule("program-audio-worklet.js");
    // 단일 워클릿 노드가 모든 pid 큐를 합산한다.
    node = new AudioWorkletNode(context, "voice-program-audio", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { channels: 2 },
    });
    node.connect(destination);

    // 메인 프로세스가 MessagePort를 보내오면 워클릿(오디오 스레드)에 직결한다.
    // 렌더러 메인 스레드가 바빠도(화면공유 등) PCM 전달이 밀리지 않는다.
    const workletNode = node;
    portListener = (event) => {
      if (event.source !== window || !event.data?.accordProgramAudioPort) return;
      const port = event.ports?.[0];
      if (port) workletNode.port.postMessage({ type: "port", port }, [port]);
    };
    window.addEventListener("message", portListener);

    // 포트를 못 받는 구버전 클라이언트/실패 시 폴백 경로
    unsubscribeData = desktop.onProgramAudioData?.((payload) => {
      const data = toTransferableAudioBuffer(payload.data);
      if (!data) return;
      workletNode.port.postMessage({ type: "pcm", pid: Number(payload?.pid), data }, [data]);
    });

    unsubscribeStopped = desktop.onProgramAudioStopped?.((payload) => {
      const pid = Number(payload?.pid);
      if (!pids.includes(pid) || !state.programAudioProcess) return;
      if (state.programAudioProcess.stopping) return;
      const error = payload?.error || `PID ${pid} 캡처가 종료되었습니다.`;
      recordClientError("program-audio-helper-stopped", error);
      setMessage(`프로그램별 캡처 실패: ${error}`);
      stopSystemAudio();
    });

    // 고른 프로그램이 없으면 헬퍼를 띄우지 않고 무음 트랙으로 켜 둔다 — 목록에서 고르면 restartSystemAudio 가 붙인다.
    if (allPrograms) await desktop.startSystemAudioCapture();
    else if (pids.length) await desktop.startProgramAudioCapture(pids);
    await context.resume().catch(() => {});

    state.programAudioProcess = { context, destination, node, portListener, unsubscribeData, unsubscribeStopped, pids, stopping: false };
    return destination.stream;
  } catch (error) {
    if (portListener) window.removeEventListener("message", portListener);
    unsubscribeData?.();
    unsubscribeStopped?.();
    if (node) {
      node.disconnect();
      node.port.close();
    }
    await context.close().catch(() => {});
    await desktop.stopProgramAudioCapture?.().catch(() => {});
    throw error;
  }
}

function toTransferableAudioBuffer(value) {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  if (Array.isArray(value?.data)) return new Uint8Array(value.data).buffer;
  return null;
}

async function startDisplaySystemAudioShare(options = {}) {
  try {
    dom.systemAudioToggle.disabled = true;
    await ensureDeviceLabels();
    await refreshDevices();
    await selectSafeOutputDeviceForSystemShare();
    const stream = await getSystemAudioDisplayStream();
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("컴퓨터 사운드 트랙을 가져오지 못했습니다.");
    }

    await attachSystemTrack(stream, track, "컴퓨터 사운드를 공유 중입니다.", "device", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    setMessage(error.message || "컴퓨터 사운드를 공유하지 못했습니다.");
  } finally {
    updateControls();
  }
}

async function getSystemAudioDisplayStream() {
  const failures = [];

  // 출력 장치 루프백은 스피커 음향효과(APO)까지 입힌 소리라 스피커로 두면 통화음질이 됐다. 기본 출력 장치에서 소리 내는
  // 프로그램을 프로그램별 공유 방식으로 모아 잡으면 효과 전 소리이고, 통화 소리·가상 케이블로 가는 마이크도 안 섞인다.
  // 구버전 클라이언트거나 실패하면 기존 루프백으로 내려간다.
  if (typeof desktop.startSystemAudioCapture === "function") {
    const processStream = await getSystemAudioStreamOrNull("Windows process loopback", () => getProgramSystemAudioStream({ allPrograms: true }), failures);
    if (processStream) return processStream;
  }

  if (isElectronLoopbackSystemAudioSupported()) {
    const displayStream = await getSystemAudioStreamOrNull("Windows display loopback", getElectronDisplayLoopbackSystemAudioStream, failures);
    if (displayStream?.getAudioTracks().length) return displayStream;

    const rawStream = await getSystemAudioStreamOrNull("Windows raw loopback", getElectronLoopbackSystemAudioStream, failures);
    if (rawStream?.getAudioTracks().length) return rawStream;
  }

  try {
    return await getBrowserSystemAudioDisplayStream();
  } catch (error) {
    if (failures.length) {
      throw new Error(`컴퓨터 사운드 캡처 실패: ${failures.join(" / ")} / 기본 캡처: ${getErrorText(error)}`);
    }
    throw error;
  }
}

async function getSystemAudioStreamOrNull(label, factory, failures) {
  let stream = null;
  try {
    stream = await factory();
    if (stream?.getAudioTracks().length) return stream;
    cleanupStream(stream);
    failures.push(`${label}: 오디오 트랙 없음`);
  } catch (error) {
    cleanupStream(stream);
    failures.push(`${label}: ${getErrorText(error)}`);
  }
  return null;
}

function cleanupStream(stream) {
  for (const track of stream?.getTracks?.() || []) track.stop();
}

function getErrorText(error) {
  return String(error?.message || error?.name || error || "실패");
}

async function getBrowserSystemAudioDisplayStream() {
  return navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      ...getLegacyWebRtcProcessingConstraints(false, false),
      suppressLocalAudioPlayback: true,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48000 },
      advanced: getAudioProcessingAdvancedConstraints(false, false),
    },
  });
}

function isElectronLoopbackSystemAudioSupported() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    typeof desktop.getSystemAudioSource === "function";
}

async function getElectronDisplayLoopbackSystemAudioStream() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: getSystemAudioCaptureConstraints(),
  });
  if (stream.getAudioTracks().length) return stream;
  stream.getTracks().forEach((track) => track.stop());
  throw new Error("컴퓨터 사운드 loopback 트랙을 가져오지 못했습니다.");
}

async function getElectronLoopbackSystemAudioStream() {
  const source = await desktop.getSystemAudioSource();
  if (!source?.id) throw new Error("공유할 화면 소스를 찾지 못했습니다.");

  const videoMandatory = {
    chromeMediaSource: "desktop",
    chromeMediaSourceId: source.id,
    maxFrameRate: 1,
  };
  const attempts = [
    {
      video: { mandatory: videoMandatory },
      audio: getElectronRawLoopbackAudioConstraints({ chromeMediaSource: "desktop", chromeMediaSourceId: source.id }),
    },
    {
      video: { mandatory: videoMandatory },
      audio: getElectronRawLoopbackAudioConstraints({ chromeMediaSource: "desktop" }),
    },
  ];

  let lastError = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (stream.getAudioTracks().length) return stream;
      for (const track of stream.getTracks()) track.stop();
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("컴퓨터 사운드 트랙을 가져오지 못했습니다.");
}

function getElectronRawLoopbackAudioConstraints(mandatory) {
  return { mandatory };
}

function getSystemAudioCaptureConstraints() {
  return {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    ...getLegacyWebRtcProcessingConstraints(false, false),
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    channelCount: { ideal: 2 },
    latency: { ideal: 0.005 },
    suppressLocalAudioPlayback: false,
    advanced: getAudioProcessingAdvancedConstraints(false, false),
  };
}

async function startVirtualSystemAudioShare(options = {}) {
  try {
    dom.systemAudioToggle.disabled = true;
    await ensureDeviceLabels();
    await refreshDevices();
    selectSafeInputDevice();
    const systemOption = selectDefaultSystemInputDevice();
    if (!systemOption || !dom.systemInputDeviceSelect.value) {
      throw new Error("BlackHole 또는 Loopback 같은 컴퓨터 사운드 입력 장치를 선택해 주세요.");
    }
    if (dom.systemInputDeviceSelect.value === dom.inputDeviceSelect.value) {
      throw new Error("마이크 입력과 컴퓨터 입력은 서로 다른 장치여야 합니다.");
    }
    if (!await selectSafeOutputDeviceForSystemShare()) {
      throw new Error(getWindowsSystemShareOutputMessage());
    }
    assertSafeMacAudioRouting(true);

    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: getSystemInputConstraints(),
    });
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("컴퓨터 사운드 입력 트랙을 가져오지 못했습니다.");
    }

    await attachSystemTrack(stream, track, "macOS 컴퓨터 사운드 입력을 공유 중입니다.", "device", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    setMessage(error.message || "컴퓨터 사운드를 공유하지 못했습니다.");
  } finally {
    updateControls();
  }
}

function getSystemInputConstraints() {
  const deviceId = dom.systemInputDeviceSelect.value;
  const constraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    ...getLegacyWebRtcProcessingConstraints(false, false),
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    latency: { ideal: 0.01 },
    channelCount: { ideal: 2 },
    advanced: getAudioProcessingAdvancedConstraints(false, false),
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  return constraints;
}

async function attachSystemTrack(stream, track, message, captureKind = "device", { renegotiate = true, notify = true } = {}) {
  state.systemStream = stream;
  state.systemCaptureTrack = track;
  state.systemCaptureKind = captureKind;
  await enforceSystemAudioTrackConstraints(state.systemCaptureTrack);
  state.systemTrack = state.systemCaptureTrack;
  state.systemTrack.contentHint = "music";
  state.systemSharing = true;
  state.systemCaptureTrack.addEventListener("ended", () => {
    if (Date.now() < state.ignoreSystemEndedUntil) return;
    announceMediaIntent("soundOff"); // OS/브라우저가 직접 공유를 끊은 경우(우리 토글을 안 거침)라 여기서도 알려야 함
    stopSystemAudio();
  });
  startSystemShareMeter();
  await ensureSystemBleedSuppressor();
  rebuildLocalStream();

  for (const peer of state.peers.values()) {
    peer.senders.system = addLocalTrack(peer, state.systemTrack, "system");
    tuneSender(peer.senders.system, "system");
  }
  if (renegotiate) await renegotiatePeers();
  updateTrackStats();
  updateSetupStatus();
  if (notify) setMessage(message);
  if (captureKind === "program") scheduleProgramAudioSilenceWarning();
}

async function enforceSystemAudioTrackConstraints(track) {
  if (!track?.applyConstraints) return;
  await track.applyConstraints(getSystemAudioCaptureConstraints()).catch(() => {});
}

async function stopSystemAudio({ renegotiate = true, notify = true } = {}) {
  state.ignoreSystemEndedUntil = Date.now() + 1200;
  clearProgramAudioSilenceWarning();
  stopSystemShareMeter();
  await stopProgramAudioProcess();
  for (const track of state.systemStream?.getTracks() || []) track.stop();
  state.systemStream = null;
  state.systemCaptureTrack = null;
  state.systemTrack = null;
  state.systemCaptureKind = "";
  state.systemSharing = false;
  endAutoOutputOverride();
  rebuildLocalStream();

  for (const peer of state.peers.values()) {
    if (!peer.senders.system) continue;
    peer.pc.removeTrack(peer.senders.system);
    peer.senders.system = null;
    peer.localStreams.system = null;
  }
  if (renegotiate) await renegotiatePeers();
  updateTrackStats();
  updateControls();
  if (notify) setMessage("컴퓨터 사운드 공유를 껐습니다.");
}

async function stopProgramAudioProcess() {
  clearProgramAudioSilenceWarning();
  const process = state.programAudioProcess;
  state.programAudioProcess = null;
  if (!process) {
    await desktop.stopProgramAudioCapture?.().catch(() => {});
    return;
  }

  process.stopping = true;
  if (process.portListener) window.removeEventListener("message", process.portListener);
  process.unsubscribeData?.();
  process.unsubscribeStopped?.();
  if (process.node) {
    process.node.disconnect();
    process.node.port.close();
  }
  for (const node of process.nodes?.values?.() || []) {
    node.disconnect();
    node.port.close();
  }
  await desktop.stopProgramAudioCapture?.().catch(() => {});
  await process.context?.close?.().catch(() => {});
}

async function restartSystemAudio() {
  if (!state.currentRoom || !state.systemSharing) return;
  await stopSystemAudio();
  dom.systemAudioToggle.checked = true;
  await startSystemAudioShare();
}

function updateSystemAudioAvailability() {
  dom.systemInputField.hidden = !isVirtualSystemAudioSupported();
  updateProgramAudioControls();
  if (isDirectSystemAudioSupported() || isVirtualSystemAudioSupported()) return;
  dom.systemAudioToggle.checked = false;
  dom.systemAudioToggle.disabled = true;
  dom.systemAudioToggle.title = "이 환경에서는 컴퓨터 사운드 공유를 지원하지 않습니다.";
}

function updateProgramAudioControls() {
  const supported = isProgramSystemAudioSupported();
  if (dom.programAudioPanel) dom.programAudioPanel.hidden = !(desktop.isDesktop && desktop.platform === "win32");
  if (dom.systemCaptureProgramRadio) dom.systemCaptureProgramRadio.disabled = !supported || state.applyingSettings;
  if (dom.systemCaptureFullRadio) dom.systemCaptureFullRadio.disabled = state.applyingSettings;
  if (dom.programAudioList) {
    dom.programAudioList.toggleAttribute("hidden", state.systemCaptureMode !== "program");
  }
  if (dom.programAudioSearchInput) dom.programAudioSearchInput.hidden = state.systemCaptureMode !== "program";
  if (dom.refreshProgramAudioButton) {
    dom.refreshProgramAudioButton.hidden = state.systemCaptureMode !== "program";
    dom.refreshProgramAudioButton.disabled = !supported || state.applyingSettings;
  }
  if (state.systemCaptureMode === "program" && !supported) {
    state.systemCaptureMode = "full";
    localStorage.setItem("voiceChatSystemCaptureMode", "full");
    restoreSystemCaptureModeSetting();
  }
}

function isProgramSystemAudioSupported() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    typeof desktop.listProgramAudioSources === "function" &&
    typeof desktop.startProgramAudioCapture === "function";
}

function isProgramSystemAudioMode() {
  return isProgramSystemAudioSupported() && state.systemCaptureMode === "program";
}

function saveProgramAudioSelection() {
  localStorage.setItem("voiceChatProgramAudioPids", JSON.stringify(getSelectedProgramAudioPids()));
}

function getSelectedProgramAudioPids() {
  return [...state.selectedProgramAudioPids].filter((pid) => Number.isInteger(pid) && pid > 0);
}

function syncProgramAudioSelectionWithSources() {
  if (!state.programAudioSourcesLoaded) return;
  const available = new Set(getVisibleProgramAudioSources().map((item) => Number(item.pid)));
  let changed = false;
  for (const pid of [...state.selectedProgramAudioPids]) {
    if (available.has(pid)) continue;
    state.selectedProgramAudioPids.delete(pid);
    changed = true;
  }
  if (changed) saveProgramAudioSelection();
}

function getVisibleProgramAudioSources() {
  return state.programAudioSources.filter(shouldShowProgramAudioSource);
}

function getSelectedProgramAudioCapturePids() {
  if (!state.programAudioSourcesLoaded) return [];
  syncProgramAudioSelectionWithSources();
  const selected = getSelectedProgramAudioPids();
  const capturePids = new Set();
  for (const pid of selected) {
    capturePids.add(pid);
    const source = state.programAudioSources.find((item) => Number(item.pid) === pid);
    for (const relatedPid of getProgramAudioSourcePids(source)) capturePids.add(relatedPid);
    for (const relatedSource of getRelatedProgramAudioSources(source)) {
      for (const relatedPid of getProgramAudioSourcePids(relatedSource)) capturePids.add(relatedPid);
    }
  }
  return [...capturePids].filter((pid) => Number.isInteger(pid) && pid > 0);
}

function getProgramAudioSourcePids(source) {
  const values = Array.isArray(source?.pids) ? source.pids : [source?.pid];
  return values.map((value) => Number(value)).filter((pid) => Number.isInteger(pid) && pid > 0);
}

function getRelatedProgramAudioSources(source) {
  if (!source) return [];
  const appId = String(source.appId || "").trim().toLowerCase();
  const packageFamily = String(source.packageFamily || "").trim().toLowerCase();
  if (appId || packageFamily) {
    return state.programAudioSources.filter((item) => {
      const itemAppId = String(item.appId || "").trim().toLowerCase();
      const itemPackageFamily = String(item.packageFamily || "").trim().toLowerCase();
      return (appId && itemAppId === appId) || (packageFamily && itemPackageFamily === packageFamily);
    });
  }
  // 같은 이름이라도 설치 위치(경로)가 다르면 다른 프로그램이다(예: 블루아카이브 한섭·일섭). 경로를 알면 경로로 묶는다.
  const path = String(source.path || "").trim().toLowerCase();
  if (path) return state.programAudioSources.filter((item) => String(item.path || "").trim().toLowerCase() === path);
  const key = normalizeProgramAudioName(source.name);
  if (!key) return [];
  return state.programAudioSources.filter((item) => !item.path && normalizeProgramAudioName(item.name) === key);
}

function normalizeProgramAudioName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\.(exe|app)$/i, "")
    .replace(/\b(helper|renderer|service|update|broker|webview|crashpad|agent|daemon|host)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function refreshProgramAudioSources({ silent = false } = {}) {
  if (!isProgramSystemAudioSupported()) {
    renderProgramAudioSources();
    return;
  }

  try {
    if (!silent && dom.programAudioStatus) dom.programAudioStatus.textContent = "프로그램 목록을 새로고침 중입니다.";
    const items = await desktop.listProgramAudioSources();
    state.programAudioSources = Array.isArray(items) ? items : [];
    state.programAudioSourcesLoaded = true;
    renderProgramAudioSources();
  } catch (error) {
    state.programAudioSources = [];
    state.programAudioSourcesLoaded = false;
    const message = error.message || "프로그램별 오디오 목록을 불러오지 못했습니다.";
    recordClientError("program-audio-list-failed", message);
    renderProgramAudioSources(`프로그램별 오디오 목록을 불러오지 못했습니다: ${message}`);
  }
}

function renderProgramAudioSources(error = "") {
  if (!dom.programAudioList || !dom.programAudioStatus) return;
  updateProgramAudioControls();
  dom.programAudioList.innerHTML = "";

  if (!isProgramSystemAudioSupported()) {
    dom.programAudioStatus.textContent = desktop.platform === "win32"
      ? "프로그램별 캡처 helper가 없습니다."
      : "";
    if (dom.programAudioSelectedList) dom.programAudioSelectedList.hidden = true;
    return;
  }

  if (error) {
    dom.programAudioStatus.textContent = error;
    if (dom.programAudioSelectedList) dom.programAudioSelectedList.hidden = true;
    return;
  }

  syncProgramAudioSelectionWithSources();
  const selected = state.programAudioSourcesLoaded ? getSelectedProgramAudioPids() : [];
  dom.programAudioStatus.textContent = state.systemCaptureMode === "program"
    ? `${selected.length}개 프로그램 선택됨`
    : "전체 컴퓨터 소리 공유";
  renderSelectedProgramAudioSummary(selected);

  const query = (dom.programAudioSearchInput?.value || "").trim().toLowerCase();
  const sources = getVisibleProgramAudioSources().filter((item) => {
    if (!query) return true;
    return `${item.name || ""} ${item.title || ""} ${item.path || ""} ${item.appId || ""} ${item.packageFamily || ""} ${item.pid || ""}`.toLowerCase().includes(query);
  });

  if (!sources.length) {
    const empty = document.createElement("div");
    empty.className = "program-audio-empty";
    empty.textContent = query ? "검색 결과가 없습니다." : "표시할 프로그램이 없습니다.";
    dom.programAudioList.append(empty);
    return;
  }

  for (const item of sources) {
    const pid = Number(item.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;

    const label = document.createElement("label");
    label.className = "program-audio-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.programAudioPid = String(pid);
    checkbox.checked = state.selectedProgramAudioPids.has(pid);
    const text = document.createElement("span");
    text.textContent = getProgramAudioSourceText(item, pid);
    label.append(checkbox, text);
    dom.programAudioList.append(label);
  }
}

function renderSelectedProgramAudioSummary(selectedPids) {
  if (!dom.programAudioSelectedList) return;
  dom.programAudioSelectedList.innerHTML = "";
  dom.programAudioSelectedList.hidden = state.systemCaptureMode !== "program";
  if (state.systemCaptureMode !== "program") return;

  const selectedSources = selectedPids
    .map((pid) => state.programAudioSources.find((item) => Number(item.pid) === pid))
    .filter(Boolean);

  if (!selectedSources.length) {
    const chip = document.createElement("span");
    chip.className = "program-audio-chip";
    chip.textContent = "선택 없음";
    dom.programAudioSelectedList.append(chip);
    return;
  }

  for (const item of selectedSources) {
    const chip = document.createElement("span");
    chip.className = "program-audio-chip";
    chip.textContent = item.name || `PID ${item.pid}`;
    chip.title = getProgramAudioSourceText(item, Number(item.pid));
    dom.programAudioSelectedList.append(chip);
  }
}

function getProgramAudioSourceText(item, pid) {
  let name = item.name || `PID ${pid}`;
  // 이름이 같은 프로그램이 둘 이상이면 설치 폴더 이름으로 구분해 보여 준다.
  const folder = String(item.path || "").split(/[\\/]/).slice(-2, -1)[0];
  if (folder && state.programAudioSources.some((other) => other !== item && other.name === item.name && other.path !== item.path)) {
    name = `${name} (${folder})`;
  }
  const title = item.title && item.title !== name ? ` · ${item.title}` : "";
  const stateText = item.state === "active" ? "재생 중" : item.state === "ready" ? "열림" : "대기";
  return `${name}${title} · PID ${pid} · ${stateText}`;
}

function shouldShowProgramAudioSource(item) {
  if (!item || !Number.isInteger(Number(item.pid))) return false;
  if (isOwnProgramAudioSource(item)) return false;
  if (isNoisyProgramAudioName(item.name)) return false;
  return Boolean(item.name || item.title || item.path || item.appId || item.packageFamily);
}

function isOwnProgramAudioSource(item) {
  const text = `${item.name || ""} ${item.path || ""}`.toLowerCase();
  return text.includes("accord") || text.includes("accordprocessloopback") || text.includes("voice chat") || text.includes("voicechatprocessloopback");
}

function isNoisyProgramAudioName(name) {
  const text = String(name || "").toLowerCase();
  return text.includes("update") ||
    text.includes("service") ||
    text.includes("helper") ||
    text.includes("crash") ||
    text.includes("agent") ||
    text.includes("daemon") ||
    text.includes("host");
}

function isDirectSystemAudioSupported() {
  return (desktop.isDesktop && desktop.platform !== "darwin") || isAndroidApp();
}

function isVirtualSystemAudioSupported() {
  return desktop.isDesktop && desktop.platform === "darwin";
}

function isScreenShareSendSupported() {
  if (isAndroidApp()) return true; // 앱이 화면을 캡처해 준다(카메라는 WebView getUserMedia)
  return desktop.isDesktop && !isMobileWeb() && Boolean(navigator.mediaDevices?.getDisplayMedia);
}

function isMobileWeb() {
  if (desktop.isDesktop) return false;
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || "");
}

function selectSafeInputDevice() {
  if (!desktop.isDesktop || desktop.platform !== "darwin") return;

  const selected = dom.inputDeviceSelect.selectedOptions[0];
  if (!selected) return;

  const selectedIsDefault = selected.value === "";
  const selectedIsVirtual = isVirtualAudioDeviceLabel(selected.textContent);
  if (!selectedIsDefault && !selectedIsVirtual) return;

  const safeOption = findSafeInputOption();

  if (safeOption) {
    dom.inputDeviceSelect.value = safeOption.value;
    localStorage.setItem("voiceChatInputDeviceId", safeOption.value);
    setMessage("컴퓨터 소리가 섞일 수 있는 입력 대신 실제 마이크 입력으로 바꿨습니다.");
    return;
  }

  setMessage("현재 입력 장치가 컴퓨터 소리를 포함할 수 있습니다. 실제 마이크 입력을 선택해 주세요.");
}

function selectDefaultSystemInputDevice() {
  if (!isVirtualSystemAudioSupported()) return null;

  const selected = dom.systemInputDeviceSelect.selectedOptions[0];
  if (selected?.value && isVirtualAudioDeviceLabel(selected.textContent)) return selected;

  const saved = localStorage.getItem("voiceChatSystemInputDeviceId") || "";
  const savedOption = [...dom.systemInputDeviceSelect.options].find((option) => {
    return option.value === saved && isVirtualAudioDeviceLabel(option.textContent);
  });
  const option = savedOption || findVirtualInputOption();
  if (!option) return null;

  dom.systemInputDeviceSelect.value = option.value;
  localStorage.setItem("voiceChatSystemInputDeviceId", option.value);
  return option;
}

function findSafeInputOption() {
  const options = [...dom.inputDeviceSelect.options].filter((option) => {
    return option.value && !isVirtualAudioDeviceLabel(option.textContent);
  });
  if (!options.length) return null;

  return options.find((option) => isLikelyMicrophoneLabel(option.textContent)) || options[0];
}

function findVirtualInputOption() {
  return [...dom.systemInputDeviceSelect.options].find((option) => {
    return option.value && isVirtualAudioDeviceLabel(option.textContent);
  }) || null;
}

// 에코 방지를 위해 출력 장치를 임시로 바꿀 때, 사용자의 실제 선택을 기억해뒀다가
// 공유가 끝나면 되돌린다. localStorage(voiceChatOutputDeviceId)는 건드리지 않아
// 사용자가 고른 장치(예: 헤드셋)가 영구히 스피커로 바뀌어버리는 일이 없게 한다.
function beginAutoOutputOverride() {
  if (state.outputOverrideValue !== null) return;
  state.outputOverrideValue = dom.outputDeviceSelect.value || "";
}
function endAutoOutputOverride() {
  if (state.outputOverrideValue === null) return;
  const prev = state.outputOverrideValue;
  state.outputOverrideValue = null;
  if (dom.outputDeviceSelect.value === prev) return;
  if (![...dom.outputDeviceSelect.options].some((option) => option.value === prev)) return;
  dom.outputDeviceSelect.value = prev;
  applyOutputDevice();
}

async function selectSafeOutputDeviceForSystemShare() {
  if (isProgramSystemAudioMode()) return true;
  // Windows 전체 컴퓨터 소리 공유는 출력 장치를 건드리지 않는다(예전엔 헤드셋→스피커로 자동전환해 혼란을
  // 줬음). 에코가 싫으면 프로그램별 소리 공유를 쓰라고 안내만 한다.
  if (isWindowsSystemAudioShareActive()) return true;
  if (!isVirtualSystemAudioSupported()) return true;

  const selected = dom.outputDeviceSelect.selectedOptions[0];
  if (selected?.value && !isVirtualAudioDeviceLabel(selected.textContent)) return true;

  const safeOption = findSafeOutputOption();
  if (safeOption) {
    beginAutoOutputOverride();
    dom.outputDeviceSelect.value = safeOption.value;
    const applied = await applyOutputDevice();
    setMessage(applied
      ? "에코를 막기 위해 앱 출력 장치를 실제 스피커/헤드폰으로 바꿨습니다."
      : "출력 장치를 자동 선택했지만 적용하지 못했습니다. 운영체제 출력 장치를 확인해 주세요.");
    return applied;
  }

  setMessage("컴퓨터 사운드 공유 중에는 앱 출력이 BlackHole/Loopback으로 들어가면 에코가 납니다. 실제 출력 장치를 선택해 주세요.");
  return false;
}

async function selectSafeOutputDeviceForEchoGuard() {
  if (!desktop.isDesktop || desktop.platform !== "darwin") return;
  if (!state.systemSharing && !dom.systemAudioToggle.checked) return;

  const selected = dom.outputDeviceSelect.selectedOptions[0];
  if (selected?.value && !isVirtualAudioDeviceLabel(selected.textContent)) return;

  const safeOption = findSafeOutputOption();
  if (!safeOption) return;

  beginAutoOutputOverride();
  dom.outputDeviceSelect.value = safeOption.value;
  const applied = await applyOutputDevice();
  setMessage(applied
    ? "에코를 줄이기 위해 앱 출력 장치를 실제 출력 장치로 바꿨습니다."
    : "출력 장치를 자동 선택했지만 적용하지 못했습니다. 운영체제 출력 장치를 확인해 주세요.");
}

function findSafeOutputOption() {
  const options = [...dom.outputDeviceSelect.options].filter((option) => {
    return option.value && !isVirtualAudioDeviceLabel(option.textContent);
  });
  if (!options.length) return null;
  return options.find((option) => isLikelyOutputLabel(option.textContent)) || options[0];
}

function isWindowsSystemAudioShareActive() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    (state.systemSharing || dom.systemAudioToggle.checked);
}

function getWindowsSystemShareOutputMessage() {
  return "Windows 헤드셋 출력은 통화 소리가 컴퓨터 사운드 공유에 다시 들어갈 수 있습니다. 프로그램별 소리 공유를 쓰거나 스피커/모니터 같은 별도 출력 장치를 선택해 주세요.";
}

function isVirtualAudioDeviceLabel(label) {
  return /blackhole|soundflower|loopback|aggregate|multi-output|vb-audio|cable|virtual|audio hijack|rogue amoeba|obs|zoom audio|ishowu|background music/i.test(String(label || ""));
}

function isLikelyMicrophoneLabel(label) {
  return /mic|microphone|마이크|내장|internal|airpods|headset|usb|input/i.test(String(label || ""));
}

function isLikelyOutputLabel(label) {
  return /speaker|headphone|headset|airpods|내장|internal|display|usb|output|스피커|헤드폰/i.test(String(label || ""));
}

function warnIfVirtualInputBleeds() {
  if (!desktop.isDesktop || desktop.platform !== "darwin" || state.systemSharing) return;
  const selected = dom.inputDeviceSelect.selectedOptions[0]?.textContent || "";
  if (dom.inputDeviceSelect.value === "" || isVirtualAudioDeviceLabel(selected)) {
    setMessage("선택한 입력 장치에 컴퓨터 소리가 섞일 수 있습니다. 마이크만 쓸 때는 실제 마이크 입력을 선택해 주세요.");
  }
}
