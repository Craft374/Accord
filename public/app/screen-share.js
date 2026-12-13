// ===== 화면 공유 보내기 (화면 · 카메라) =====
async function toggleScreenShare() {
  if (state.screenSharing) {
    announceMediaIntent("screenOff");
    await stopScreenShare();
    return;
  }
  announceMediaIntent("screenOn");
  // 모니터는 화면 공유 설정의 "공유 대상"을 따른다(자동이면 지금 커서가 있는 모니터).
  await applyScreenDisplayTarget();
  await startScreenShare();
}

// 공유할 모니터를 main에 넘긴다(""=커서가 있는 모니터). getScreenSource와 getDisplayMedia 핸들러가 이 값을 쓴다.
function applyScreenDisplayTarget() {
  return desktop.setScreenCaptureConfig?.({ displayId: state.screenDisplayId, mode: "screen-share" })
    .catch((error) => recordClientError("screen-target-config-failed", getErrorDetail(error)));
}

// "공유 대상" 목록(모니터 + 프로그램 창)을 다시 채운다. 창은 수시로 바뀌므로 화면 공유 설정을 열 때마다 부른다.
async function refreshScreenTargets() {
  const select = dom.screenTargetSelect;
  if (!select || dom.screenTargetField.hidden) return;
  const [diag, windows = []] = await Promise.all([
    desktop.getScreenDiagnostics?.().catch(() => null),
    desktop.listScreenWindows?.().catch(() => []),
  ]);
  const monitors = document.createElement("optgroup");
  monitors.label = "모니터";
  (diag?.displays || []).forEach((d, i) => {
    const sf = d.scaleFactor || 1;
    const name = d.internal ? "노트북 화면" : `모니터 ${i + 1}`;
    monitors.append(new Option(`${name} · ${Math.round(d.bounds.width * sf)}×${Math.round(d.bounds.height * sf)}`, `display:${d.id}`));
  });
  const apps = document.createElement("optgroup");
  apps.label = "프로그램 창";
  for (const win of windows) apps.append(new Option(win.name, win.id));
  select.replaceChildren(new Option("자동 (커서가 있는 모니터)", ""), monitors, apps);
  select.value = state.screenWindow?.id || (state.screenDisplayId && `display:${state.screenDisplayId}`);
  // 고른 창이 닫혔거나 모니터가 빠졌으면 자동으로 되돌린다.
  if (select.selectedIndex < 0) {
    state.screenWindow = null;
    state.screenDisplayId = "";
    select.value = "";
  }
}

// ── 카메라 공유(웹캠 / OBS 가상카메라) ──
// 듀얼모니터를 한 화면으로 합쳐 캡처하는 건 화면 캡처 API가 지원하지 않으므로, 대신 카메라(가상카메라 포함)를
// 화면 공유 슬롯으로 내보낼 수 있게 한다. OBS 가상카메라를 켜면 카메라 목록에 잡혀 그대로 공유된다.
async function toggleCameraShare() {
  if (state.screenSharing && state.screenSource === "camera") {
    announceMediaIntent("screenOff");
    await stopScreenShare({ message: "카메라 공유를 껐습니다." });
    return;
  }
  announceMediaIntent("screenOn");
  await requestCameraShare();
}

async function requestCameraShare() {
  if (!state.currentRoom) { setMessage("방에 들어가면 카메라를 켤 수 있습니다."); return; }
  if (!isScreenShareSendSupported()) { setMessage("이 환경에서는 영상 송출을 지원하지 않습니다."); return; }
  let cams = [];
  try {
    let devices = await navigator.mediaDevices.enumerateDevices();
    cams = devices.filter((d) => d.kind === "videoinput");
    // 라벨은 카메라 권한이 있어야 채워지므로, 여러 대인데 라벨이 비어 있으면 한 번 열어 라벨을 확보한다.
    if (cams.length > 1 && cams.every((c) => !c.label)) {
      const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }).catch(() => null);
      if (probe) {
        probe.getTracks().forEach((t) => t.stop());
        devices = await navigator.mediaDevices.enumerateDevices();
        cams = devices.filter((d) => d.kind === "videoinput");
      }
    }
  } catch (error) {
    recordClientError("camera-list-failed", getErrorDetail(error));
  }
  if (cams.length > 1) { openCameraPicker(cams); return; }
  await startCameraShare(cams[0]?.deviceId || "");
}

let cameraPickerEl = null;
function closeCameraPicker() {
  if (cameraPickerEl) { cameraPickerEl.remove(); cameraPickerEl = null; }
  document.removeEventListener("keydown", onCameraPickerKey, true);
}
function onCameraPickerKey(e) { if (e.key === "Escape") { e.preventDefault(); closeCameraPicker(); } }
function openCameraPicker(cams) {
  closeCameraPicker();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop monitor-picker-backdrop";
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeCameraPicker(); });
  const panel = document.createElement("div");
  panel.className = "modal monitor-picker";
  panel.innerHTML = `
    <header class="modal-head"><h2>공유할 카메라 선택</h2><button class="ghost small" data-cam-close="1" type="button">닫기</button></header>
    <div class="modal-body">
      <p class="modal-hint">OBS 가상카메라를 켜면 이 목록에 나타나요.</p>
      <div class="camera-list" data-cam-list></div>
    </div>`;
  backdrop.append(panel);
  document.body.append(backdrop);
  cameraPickerEl = backdrop;
  panel.querySelector("[data-cam-close]").addEventListener("click", closeCameraPicker);
  const list = panel.querySelector("[data-cam-list]");
  cams.forEach((cam, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "camera-option";
    btn.textContent = cam.label || `카메라 ${i + 1}`;
    btn.addEventListener("click", () => { closeCameraPicker(); startCameraShare(cam.deviceId || ""); });
    list.append(btn);
  });
  document.addEventListener("keydown", onCameraPickerKey, true);
}

async function startCameraShare(deviceId) {
  if (!state.currentRoom) return;
  // 화면 공유와 같은 송출 슬롯을 쓰므로, 화면 공유 중이면 먼저 끈다(동시 1개).
  if (state.screenSharing) await stopScreenShare({ renegotiate: false, message: "" });
  let stream = null;
  try {
    if (dom.cameraShareButton) dom.cameraShareButton.disabled = true;
    const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("카메라 영상 트랙을 가져오지 못했습니다.");
    state.screenStream = stream;
    state.screenTrack = track;
    state.screenSharing = true;
    state.screenSource = "camera";
    state.selectedScreenPeerId = state.screenPreviewEnabled ? "local" : "";
    track.contentHint = "motion";
    track.addEventListener("ended", () => {
      if (Date.now() < state.ignoreScreenEndedUntil) return;
      announceMediaIntent("screenOff");
      stopScreenShare().catch(() => {});
    });
    rebuildLocalStream();
    for (const peer of state.peers.values()) {
      peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
      tuneSender(peer.senders.screen, "screen");
    }
    await renegotiatePeers();
    renderParticipants();
    renderScreenStage();
    setMessage("카메라를 공유 중입니다.");
  } catch (error) {
    cleanupStream(stream);
    state.screenSharing = false;
    state.screenStream = null;
    state.screenTrack = null;
    state.screenSource = "screen";
    setMessage(error.message || "카메라를 켜지 못했습니다.");
  } finally {
    updateControls();
  }
}

async function startScreenShare() {
  if (state.screenSharing) return;
  if (!state.currentRoom) {
    setMessage("방에 들어가면 화면 공유를 켤 수 있습니다.");
    return;
  }
  if (!isScreenShareSendSupported()) {
    setMessage("이 환경에서는 화면 공유 송출을 지원하지 않습니다.");
    updateControls();
    return;
  }

  let stream = null;
  const roomId = state.currentRoom.id;
  try {
    dom.screenShareButton.disabled = true;
    stream = await getScreenShareStream();
    // 앱은 허용 창을 기다리는 동안 방을 나갈 수 있다 — 그 사이 방이 바뀌었으면 붙이지 않는다.
    if (isAndroidApp() && state.currentRoom?.id !== roomId) throw new Error("방이 바뀌어 화면 공유를 취소했습니다.");
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("화면 영상 트랙을 가져오지 못했습니다.");
    assertFullScreenShareTrack(track);
    await applyScreenShareTrackConstraints(track);

    state.screenStream = stream;
    state.screenTrack = track;
    state.screenSharing = true;
    state.selectedScreenPeerId = state.screenPreviewEnabled ? "local" : "";
    track.contentHint = Number(state.screenFps || 30) >= 60 ? "motion" : "detail";
    track.addEventListener("ended", () => {
      if (Date.now() < state.ignoreScreenEndedUntil) return;
      announceMediaIntent("screenOff");
      stopScreenShare().catch(() => {});
    });
    startScreenCaptureProbe(track);
    rebuildLocalStream();
    await setDesktopScreenShareActive(true);
    state.screenStats.capture = getScreenCaptureStatsText();
    updateScreenStatsLabel();
    await logScreenDesktopDiagnostics();
    logScreenShareSetup("screen-share-setup");

    for (const peer of state.peers.values()) {
      peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
      tuneSender(peer.senders.screen, "screen");
    }
    await renegotiatePeers();
    renderParticipants();
    renderScreenStage();
    logScreenShareStats("screen-share-start");
    scheduleScreenShareStatsLog("screen-share-5s");
    const target = state.screenWindow ? `'${state.screenWindow.name}' 창` : "전체 화면";
    setMessage(Number(state.screenFps || 30) >= 60
      ? `${target} 공유를 시작했습니다. 60fps는 PC 상태에 따라 불안정할 수 있습니다.`
      : `${target} 공유를 시작했습니다. 소리는 컴퓨터 사운드 공유를 따로 사용합니다.`);
  } catch (error) {
    cleanupStream(stream);
    stopScreenCaptureProbe();
    stopAndroidScreenCapture();
    state.screenSharing = false;
    state.screenStream = null;
    state.screenTrack = null;
    await setDesktopScreenShareActive(false);
    updateScreenStatsLabel();
    setMessage(error.message || "화면 공유를 시작하지 못했습니다.");
  } finally {
    updateControls();
  }
}

async function stopScreenShare({ renegotiate = true, message = "화면 공유를 껐습니다." } = {}) {
  if (!state.screenSharing && !state.screenTrack && !state.screenStream) return;
  cleanupLocalScreenShare();

  for (const peer of state.peers.values()) {
    if (!peer.senders.screen) continue;
    peer.pc.removeTrack(peer.senders.screen);
    peer.senders.screen = null;
    peer.localStreams.screen = null;
  }
  if (renegotiate) await renegotiatePeers();
  renderParticipants();
  renderScreenStage();
  updateControls();
  setMessage(message);
}

async function restartScreenShare() {
  // 카메라 공유 중에 해상도·fps를 바꿔도 화면 캡처로 갈아타지 않는다.
  if (!state.currentRoom || !state.screenSharing || state.screenSource !== "screen") return;
  // 앱은 캡처를 새로 열면 허용 창이 다시 뜨므로, 크기·fps만 바꾼다.
  if (isAndroidApp()) {
    sendAndroidControl({ type: "screenConfig", ...getAndroidScreenConfig() });
    for (const peer of state.peers.values()) if (peer.senders.screen) tuneSender(peer.senders.screen, "screen"); // 새 fps·비트레이트
    return;
  }
  let stream = null;
  const oldStream = state.screenStream;
  const oldTrack = state.screenTrack;
  // 네이티브 캡처는 새 캡처를 열기 전에 이전 helper를 끄므로, 실패하면 옛 트랙으로 되돌려도 멈춘 화면만 남는다.
  const wasNative = Boolean(state.nativeScreenCapture);
  try {
    dom.screenShareButton.disabled = true;
    stream = await getScreenShareStream();
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("화면 영상 트랙을 가져오지 못했습니다.");
    assertFullScreenShareTrack(track);
    await applyScreenShareTrackConstraints(track);
    track.contentHint = Number(state.screenFps || 30) >= 60 ? "motion" : "detail";
    track.addEventListener("ended", () => {
      if (Date.now() < state.ignoreScreenEndedUntil) return;
      stopScreenShare().catch(() => {});
    });

    state.ignoreScreenEndedUntil = Date.now() + 1200;
    state.screenSoftwareEncodeStrikes = 0; // 해상도·fps가 바뀌면 인코더를 다시 고르므로 다시 확인한다
    state.screenStream = stream;
    state.screenTrack = track;
    state.screenSharing = true;
    state.selectedScreenPeerId = state.screenPreviewEnabled ? "local" : "";
    startScreenCaptureProbe(track);
    rebuildLocalStream();

    let needsOffer = false;
    for (const peer of state.peers.values()) {
      if (!peer.senders.screen || !peer.localStreams.screen) {
        if (peer.senders.screen) peer.pc.removeTrack(peer.senders.screen);
        peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
        needsOffer = true;
      } else {
        await peer.senders.screen.replaceTrack(state.screenTrack);
        sendTrackInfo(peer, peer.localStreams.screen.id, "screen");
      }
      tuneSender(peer.senders.screen, "screen");
    }
    if (needsOffer) await renegotiatePeers();

    cleanupStream(oldStream);
    if (oldTrack && oldStream?.getTracks?.().includes(oldTrack) === false) oldTrack.stop();
    await logScreenDesktopDiagnostics();
    logScreenShareSetup("screen-share-restart-setup");
    updateTrackStats();
    renderParticipants();
    renderScreenStage();
    logScreenShareStats("screen-share-restart");
    scheduleScreenShareStatsLog("screen-share-restart-5s");
    setMessage("화면 공유 설정을 적용했습니다. 오디오 설정은 변경하지 않았습니다.");
  } catch (error) {
    cleanupStream(stream);
    stopNativeScreenCapture(); // 새로 띄운 helper가 있으면 같이 끈다
    if (wasNative) {
      recordClientError("screen-restart-failed", getErrorText(error));
      await stopScreenShare({ message: error.message || "화면 공유 설정을 바꾸지 못해 공유를 껐습니다." });
      return;
    }
    if (state.screenTrack !== oldTrack) {
      state.screenStream = oldStream;
      state.screenTrack = oldTrack;
      state.screenSharing = Boolean(oldTrack && oldTrack.readyState === "live");
      stopScreenCaptureProbe();
      if (oldTrack?.readyState === "live") startScreenCaptureProbe(oldTrack);
    }
    recordClientError("screen-restart-failed", getErrorText(error));
    setMessage(error.message || "화면 공유 설정을 바꾸지 못했습니다.");
  } finally {
    updateControls();
  }
}

function cleanupLocalScreenShare() {
  const tracks = state.screenStream?.getTracks?.() || [];
  const screenTrack = state.screenTrack;
  state.ignoreScreenEndedUntil = Date.now() + 1200;
  state.screenStream = null;
  state.screenTrack = null;
  state.screenSharing = false;
  state.screenSource = "screen";
  state.screenStats.capture = "";
  state.screenStats.sender = "";
  state.screenStats.receiver = "";
  state.screenStats.bottleneck = "";
  state.screenCaptureMethod = "";
  state.screenCaptureSource = null;
  state.screenCaptureRequested = null;
  state.lastScreenStatsLogAt = 0;
  state.screenLowFpsWarned = false;
  state.screenSoftwareEncodeStrikes = 0;
  if (state.selectedScreenPeerId === "local") state.selectedScreenPeerId = "";
  stopScreenCaptureProbe();
  stopNativeScreenCapture();
  stopAndroidScreenCapture();
  rebuildLocalStream();
  setDesktopScreenShareActive(false).catch(() => {});
  for (const track of tracks) track.stop();
  if (screenTrack && !tracks.includes(screenTrack)) {
    screenTrack.stop();
  }
  updateScreenStatsLabel();
}

function getScreenShareVideoConstraints() {
  const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  // 크기는 여기서 요청하지 않는다: 모니터 크기로 받은 뒤 applyScreenShareTrackConstraints가 필요할 때만 줄인다.
  return { frameRate: { ideal: fps, max: fps }, displaySurface: "monitor" };
}

async function getScreenShareStream() {
  state.screenCaptureMethod = "";
  state.screenCaptureSource = null;
  state.screenCaptureRequested = null;
  state.screenDesktopDiagnostics = null;
  stopNativeScreenCapture(); // 재시작이면 이전 helper부터 끈다(레거시 방식으로 바꿔도 뒤에 남지 않게)
  if (isAndroidApp()) return getAndroidScreenStream();

  // 네이티브 캡처(모니터·창 모두)가 자동의 첫 선택이다. 실패하면 자동일 때만 아래 레거시 경로로 넘어간다.
  if ((state.screenCaptureMode === "auto" || state.screenCaptureMode === "native") && isNativeScreenCaptureSupported()) {
    try {
      return await getNativeScreenShareStream();
    } catch (error) {
      recordClientError("screen-native-capture-failed", getErrorDetail(error));
      if (state.screenCaptureMode === "native") throw error;
    }
  }

  // 창 공유는 그 창 id로 직접 캡처한다. 실패해도 모니터 전체로 넘어가지 않는다(고른 창 밖의 화면이 새지 않게).
  if (state.screenWindow) {
    state.screenCaptureMethod = "electron-window";
    logClientEvent("screen-capture-path", `electron-window ${state.screenWindow.name}`);
    return getElectronDesktopScreenShareStream(state.screenWindow);
  }

  if ((state.screenCaptureMode === "auto" || state.screenCaptureMode === "handler") && isElectronDisplayMediaHandlerSupported()) {
    try {
      return await getElectronDisplayMediaHandlerScreenShareStream();
    } catch (error) {
      recordClientError("screen-handler-capture-failed", getErrorDetail(error));
      if (state.screenCaptureMode === "handler") throw error;
    }
  }

  if (state.screenCaptureMode === "electron" && isElectronDesktopScreenCaptureSupported()) {
    try {
      const stream = await getElectronDesktopScreenShareStream();
      state.screenCaptureMethod = "electron-desktopCapturer-getUserMedia";
      logClientEvent("screen-capture-path", "electron-desktopCapturer-getUserMedia");
      return stream;
    } catch (error) {
      recordClientError("screen-electron-capture-failed", getErrorDetail(error));
      if (state.screenCaptureMode === "electron") throw error;
    }
  }

  logClientEvent("screen-capture-path", "getDisplayMedia");
  const constraints = getScreenShareVideoConstraints();
  state.screenCaptureMethod = "getDisplayMedia";
  state.screenCaptureRequested = { video: constraints, audio: false };
  return navigator.mediaDevices.getDisplayMedia({
    video: constraints,
    audio: false,
  });
}

function isElectronDesktopScreenCaptureSupported() {
  return desktop.isDesktop && desktop.platform === "win32" && typeof desktop.getScreenSource === "function";
}

function isElectronDisplayMediaHandlerSupported() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    typeof desktop.getScreenSource === "function" &&
    typeof desktop.setScreenCaptureConfig === "function";
}

async function getElectronDisplayMediaHandlerScreenShareStream() {
  const source = await desktop.getScreenSource();
  rememberScreenCaptureSource(source);
  await desktop.setScreenCaptureConfig({
    mode: "screen-share",
    displayId: source.source?.displayId || "",
  });
  const constraints = getScreenTestDisplayMediaConstraints();
  state.screenCaptureMethod = "electron-display-media-handler";
  state.screenCaptureRequested = { audio: false, video: constraints };
  logClientEvent("screen-capture-path", "electron-display-media-handler");
  logClientEvent("screen-capture-source", getScreenCaptureSourceText());
  return navigator.mediaDevices.getDisplayMedia({
    audio: false,
    video: constraints,
  });
}

async function getElectronDesktopScreenShareStream(win = null) {
  // 창 공유면 캡처·로그의 id/name을 그 창으로 덮는다(디스플레이 진단 정보는 모니터 것 유지).
  const source = { ...(await desktop.getScreenSource()), ...win };
  rememberScreenCaptureSource(source);
  const constraints = getElectronScreenCaptureConstraints(source.id);
  state.screenCaptureRequested = { audio: false, video: constraints };
  logClientEvent("screen-capture-source", getScreenCaptureSourceText());
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: constraints,
  });
}

function isNativeScreenCaptureSupported() {
  return desktop.platform === "win32" && typeof desktop.startNativeScreenCapture === "function";
}

// 네이티브 캡처(Windows): helper가 WGC로 캡처하고 GPU에서 크기 조절·NV12 변환까지 끝낸 프레임을 preload가 VideoFrame으로 넘겨준다.
// Chromium 캡처기는 CPU 한 코어의 50%를 넘지 않게 스스로 fps를 깎아서(4K≈30fps) 그 앞단을 통째로 바꾼다. 송출(WebRTC)은 그대로다.
async function getNativeScreenShareStream() {
  const generator = new MediaStreamTrackGenerator({ kind: "video" });
  const writer = generator.writable.getWriter();
  let started = null;
  const firstFrame = new Promise((resolve, reject) => {
    started = { resolve, reject };
  });
  // WGC는 화면이 바뀔 때만 프레임을 준다. 정지 화면이면 새로 들어온 시청자·키프레임 요청에 줄 프레임이 없으니
  // 1초 넘게 조용하면 마지막 프레임을 새 타임스탬프로 다시 넣는다(디스코드의 stale frame repaint와 같은 역할).
  let lastFrame = null;
  let lastFrameAt = 0;
  const repeatTimer = setInterval(() => {
    if (state.nativeScreenCapture !== onMessage) {
      clearInterval(repeatTimer);
      lastFrame?.close();
      lastFrame = null;
      return;
    }
    if (!lastFrame || performance.now() - lastFrameAt < 1000 || writer.desiredSize <= 0) return;
    const repeated = new VideoFrame(lastFrame, { timestamp: lastFrame.timestamp + Math.round((performance.now() - lastFrameAt) * 1000) });
    writer.write(repeated).catch(() => repeated.close());
  }, 1000);
  const onMessage = (event) => {
    if (event.source !== window) return;
    const frame = event.data?.accordNativeScreenFrame;
    if (frame) {
      lastFrame?.close();
      lastFrame = frame.clone();
      lastFrameAt = performance.now();
      // 인코더 쪽이 밀려 있으면 쌓지 않고 버린다. 버린 프레임은 직접 닫아야 메모리가 새지 않는다.
      if (writer.desiredSize > 0) writer.write(frame).catch(() => frame.close());
      else frame.close();
      started.resolve();
      return;
    }
    const error = event.data?.accordNativeScreenStopped;
    if (typeof error !== "string") return;
    started.reject(new Error(error));
    recordClientError("screen-native-helper-stopped", error);
    if (state.screenTrack === generator) stopScreenShare({ message: `${error} 화면 공유를 껐습니다.` }).catch(() => {});
  };
  state.nativeScreenCapture = onMessage;
  window.addEventListener("message", onMessage);
  try {
    await desktop.startNativeScreenCapture({
      windowId: state.screenWindow?.id || "",
      fps: Math.max(15, Math.min(60, Number(state.screenFps || 30))),
      ...getScreenShareTargetSize(),
    });
    // 첫 프레임이 와야 성공으로 본다 — 시작하자마자 helper가 죽으면 여기서 실패해 자동 모드가 레거시로 넘어간다.
    await Promise.race([firstFrame, wait(5000).then(() => {
      throw new Error("화면 캡처 helper가 화면을 보내지 않습니다.");
    })]);
  } catch (error) {
    stopNativeScreenCapture();
    generator.stop();
    throw error;
  }
  state.screenCaptureMethod = "native-wgc";
  state.screenCaptureSource = {
    id: state.screenWindow?.id || `display:${state.screenDisplayId || "cursor"}`,
    name: state.screenWindow?.name || "모니터",
    detail: null,
  };
  logClientEvent("screen-capture-path", "native-wgc");
  return new MediaStream([generator]);
}

function stopNativeScreenCapture() {
  if (!state.nativeScreenCapture) return;
  window.removeEventListener("message", state.nativeScreenCapture);
  state.nativeScreenCapture = null;
  desktop.stopNativeScreenCapture?.();
}

function rememberScreenCaptureSource(source) {
  state.screenCaptureSource = {
    id: source.id,
    name: source.name,
    detail: source.source || null,
  };
  state.screenDesktopDiagnostics = source.diagnostics || null;
}

function getScreenTestDisplayMediaConstraints() {
  const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  const constraints = {
    frameRate: { ideal: fps, max: fps },
    displaySurface: "monitor",
  };
  const size = getScreenShareTargetSize() || getScreenCapturePhysicalSize();
  if (size) {
    constraints.width = { ideal: size.width };
    constraints.height = { ideal: size.height };
  }
  return constraints;
}

function getScreenCapturePhysicalSize() {
  const display = state.screenCaptureSource?.detail?.display || getPrimaryDisplayDiagnostics();
  if (display?.physicalEstimate?.width && display?.physicalEstimate?.height) {
    return {
      width: display.physicalEstimate.width,
      height: display.physicalEstimate.height,
    };
  }
  if (display?.size?.width && display?.size?.height && display.scaleFactor) {
    return {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    };
  }
  return null;
}

function getElectronScreenCaptureConstraints(sourceId) {
  const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  const mandatory = {
    chromeMediaSource: "desktop",
    chromeMediaSourceId: sourceId,
    minFrameRate: Math.min(15, fps),
    maxFrameRate: fps,
  };
  const size = getScreenShareTargetSize();
  if (size) {
    mandatory.maxWidth = size.width;
    mandatory.maxHeight = size.height;
  }
  return { mandatory };
}

function getScreenShareTargetSize() {
  if (state.screenResolution === "720") return { width: 1280, height: 720 };
  if (state.screenResolution === "1080") return { width: 1920, height: 1080 };
  if (state.screenResolution === "1440") return { width: 2560, height: 1440 };
  if (state.screenResolution === "2160") return { width: 3840, height: 2160 };
  return null;
}

async function applyScreenShareTrackConstraints(track) {
  // 네이티브 캡처는 helper가 이미 설정 크기·fps로 맞춰 보내므로 트랙 제약을 걸지 않는다.
  if (!track?.applyConstraints || state.screenCaptureMethod === "native-wgc" || state.screenCaptureMethod === "android-native") return;
  const constraints = { frameRate: getScreenShareVideoConstraints().frameRate };
  // 설정 해상도가 지금 잡힌 화면보다 작을 때만 줄인다. 크거나 같으면(맥 1496x967에 1080p·4K 등) 모니터 크기 그대로 둔다 —
  // 더 크게 요청하면 맥에서 374x240처럼 오히려 작아졌다.
  const size = getScreenShareTargetSize();
  const { width = 0, height = 0 } = track.getSettings?.() || {};
  if (size && size.width < width && size.height < height) {
    constraints.width = { ideal: size.width };
    constraints.height = { ideal: size.height };
  }
  await track.applyConstraints(constraints).catch((error) => {
    logClientEvent("screen-constraints-error", error.message || String(error));
  });
}

function assertFullScreenShareTrack(track) {
  const surface = track.getSettings?.().displaySurface;
  if (!surface || surface === "monitor" || state.screenWindow) return;
  track.stop();
  throw new Error("전체 화면 공유만 지원합니다. 창 공유는 사용할 수 없습니다.");
}

function startScreenCaptureProbe(track) {
  stopScreenCaptureProbe();
  state.screenCaptureProbe = { stop: null, fps: 0, method: "", frames: 0, enabled: state.screenProbeEnabled, sampling: false };
  if (!state.screenProbeEnabled) {
    state.screenCaptureProbe.method = "disabled";
    logClientEvent("screen-capture-probe", getScreenProbeDebugText());
    return;
  }
  if (!track || track.readyState !== "live") return;

  if (typeof window.MediaStreamTrackProcessor !== "function") {
    state.screenCaptureProbe.method = "unsupported";
    logClientEvent("screen-capture-probe", "MediaStreamTrackProcessor unsupported");
    return;
  }

  let stopped = false;
  let sampleTimer = 0;
  let currentReader = null;
  let currentProbeTrack = null;
  state.screenCaptureProbe = {
    fps: 0,
    method: "track-processor-sampled",
    frames: 0,
    enabled: true,
    sampling: false,
    stop: () => {
      stopped = true;
      if (sampleTimer) window.clearInterval(sampleTimer);
      currentReader?.cancel?.().catch(() => {});
      currentProbeTrack?.stop?.();
    },
  };

  const runSample = async () => {
    if (stopped || state.screenCaptureProbe.sampling || track.readyState !== "live") return;
    state.screenCaptureProbe.sampling = true;
    const probeTrack = track.clone();
    currentProbeTrack = probeTrack;
    let reader = null;
    try {
      const processor = new window.MediaStreamTrackProcessor({ track: probeTrack });
      reader = processor.readable.getReader();
      currentReader = reader;
      const startAt = performance.now();
      const stopAt = startAt + 1600;
      let frames = 0;
      while (!stopped && performance.now() < stopAt) {
        const result = await reader.read();
        if (result.done) break;
        frames += 1;
        state.screenCaptureProbe.frames += 1;
        result.value?.close?.();
      }
      const elapsed = performance.now() - startAt;
      if (elapsed > 0 && frames > 0) state.screenCaptureProbe.fps = (frames * 1000) / elapsed;
    } catch (error) {
      if (!stopped) recordClientError("screen-capture-probe-read-failed", getErrorText(error));
    } finally {
      reader?.cancel?.().catch(() => {});
      probeTrack.stop();
      if (currentReader === reader) currentReader = null;
      if (currentProbeTrack === probeTrack) currentProbeTrack = null;
      state.screenCaptureProbe.sampling = false;
    }
  };

  runSample();
  sampleTimer = window.setInterval(runSample, 10000);
  logClientEvent("screen-capture-probe", getScreenProbeDebugText());
}

function stopScreenCaptureProbe() {
  state.screenCaptureProbe?.stop?.();
  state.screenCaptureProbe = { stop: null, fps: 0, method: "", frames: 0, enabled: state.screenProbeEnabled, sampling: false };
}

async function logScreenDesktopDiagnostics() {
  if (!desktop.isDesktop || typeof desktop.getScreenDiagnostics !== "function") return;
  try {
    state.screenDesktopDiagnostics = state.screenDesktopDiagnostics || await desktop.getScreenDiagnostics();
    logClientEvent("screen-desktop-diagnostics", getScreenDesktopDiagnosticsText());
  } catch (error) {
    recordClientError("screen-diagnostics-failed", getErrorText(error));
  }
}

function logScreenShareSetup(event) {
  logClientEvent(event, [
    `captureMode=${state.screenCaptureMode}`,
    `captureMethod=${state.screenCaptureMethod || "-"}`,
    `electron=${desktop.electronVersion || state.screenDesktopDiagnostics?.electronVersion || "-"}`,
    `resolutionSetting=${state.screenResolution}`,
    `fpsSetting=${state.screenFps}`,
    getScreenPreviewDebugText(),
    getScreenProbeDebugText(),
    getScreenCaptureSourceText(),
    `requested=${formatCompactJson(state.screenCaptureRequested)}`,
    `actual=${getScreenSettingsDebugText()}`,
    getScreenCaptureSizeComparisonText(),
    `contentHint=${state.screenTrack?.contentHint || "-"}`,
    `devicePixelRatio=${window.devicePixelRatio || 1}`,
  ].filter(Boolean).join(" / "));
}

function getScreenPreviewDebugText() {
  return `localPreview=${state.screenPreviewEnabled ? "on" : "off"} viewer=${dom.screenViewer?.srcObject ? "attached" : "detached"} stage=${dom.screenStage?.hidden ? "hidden" : "visible"}`;
}

function getScreenProbeDebugText() {
  const probe = state.screenCaptureProbe || {};
  if (!state.screenProbeEnabled || probe.method === "disabled") {
    return "captureProbe=off method=disabled sampling=0 fps=not measured";
  }
  const fpsText = Number(probe.fps || 0) > 0 ? Number(probe.fps || 0).toFixed(1) : "not measured";
  return `captureProbe=on method=${probe.method || "-"} sampling=${probe.sampling ? "1" : "0"} fps=${fpsText}`;
}

function getScreenCaptureSourceText() {
  if (!state.screenCaptureSource) return "source=-";
  const detail = state.screenCaptureSource.detail || {};
  const thumbnail = detail.thumbnailSize ? `${detail.thumbnailSize.width}x${detail.thumbnailSize.height}` : "";
  const display = detail.display;
  const logical = display?.size ? `${display.size.width}x${display.size.height}` : "";
  const physical = display?.physicalEstimate ? `${display.physicalEstimate.width}x${display.physicalEstimate.height}` : "";
  return [
    `source=${state.screenCaptureSource.name || "-"}`,
    `id=${state.screenCaptureSource.id || "-"}`,
    detail.displayId ? `displayId=${detail.displayId}` : "",
    thumbnail ? `thumbnail=${thumbnail}` : "",
    logical ? `displayLogical=${logical}` : "",
    physical ? `displayPhysicalEstimate=${physical}` : "",
    display?.scaleFactor ? `displayScaleFactor=${display.scaleFactor}` : "",
  ].filter(Boolean).join(" ");
}

function getScreenSettingsDebugText() {
  const settings = state.screenTrack?.getSettings?.() || {};
  return formatCompactJson(settings);
}

function getScreenCaptureSizeComparisonText() {
  const settings = state.screenTrack?.getSettings?.() || {};
  const width = Number(settings.width || 0);
  const height = Number(settings.height || 0);
  const display = state.screenCaptureSource?.detail?.display || getPrimaryDisplayDiagnostics();
  const logical = display?.size;
  const physical = display?.physicalEstimate;
  const parts = [];
  if (width && height) parts.push(`trackSize=${width}x${height}`);
  if (logical?.width && logical?.height) parts.push(`displayLogical=${logical.width}x${logical.height}`);
  if (physical?.width && physical?.height) {
    parts.push(`displayPhysicalEstimate=${physical.width}x${physical.height}`);
    if (width && height) {
      parts.push(`trackVsPhysical=${(width / physical.width).toFixed(2)}x${(height / physical.height).toFixed(2)}`);
    }
  }
  if (display?.scaleFactor) parts.push(`displayScaleFactor=${display.scaleFactor}`);
  return parts.join(" ");
}

function getPrimaryDisplayDiagnostics() {
  const displays = state.screenDesktopDiagnostics?.displays || [];
  return displays[0] || null;
}

function getScreenDesktopDiagnosticsText() {
  const diagnostics = state.screenDesktopDiagnostics || {};
  const switches = (diagnostics.switches || [])
    .map((item) => `${item.name}:${item.enabled ? "1" : "0"}${item.value ? `=${item.value}` : ""}`)
    .join(",");
  const displays = (diagnostics.displays || [])
    .map((display) => {
      const size = display.size ? `${display.size.width}x${display.size.height}` : "";
      const physical = display.physicalEstimate ? `${display.physicalEstimate.width}x${display.physicalEstimate.height}` : "";
      const bounds = display.bounds ? `${display.bounds.width}x${display.bounds.height}@${display.bounds.x},${display.bounds.y}` : "";
      const workArea = display.workArea ? `${display.workArea.width}x${display.workArea.height}@${display.workArea.x},${display.workArea.y}` : "";
      return [
        `id=${display.id}`,
        display.label ? `label=${display.label}` : "",
        size ? `size=${size}` : "",
        physical ? `physicalEstimate=${physical}` : "",
        bounds ? `bounds=${bounds}` : "",
        workArea ? `workArea=${workArea}` : "",
        `scaleFactor=${display.scaleFactor}`,
        `rotation=${display.rotation}`,
        `colorDepth=${display.colorDepth}`,
        `depthPerComponent=${display.depthPerComponent}`,
        `internal=${display.internal ? "1" : "0"}`,
      ].filter(Boolean).join(" ");
    })
    .join(" | ");
  return [
    `platform=${diagnostics.platform || desktop.platform || "-"}`,
    `electron=${desktop.electronVersion || diagnostics.electronVersion || "-"}`,
    `hardwareAcceleration=${diagnostics.hardwareAcceleration === false ? "off" : "on"}`,
    diagnostics.windowsGpuMode ? `windowsGpuMode=${diagnostics.windowsGpuMode}` : "",
    diagnostics.effectiveWindowsGpuMode ? `effectiveGpuMode=${diagnostics.effectiveWindowsGpuMode}` : "",
    `devicePixelRatio=${window.devicePixelRatio || 1}`,
    `switches=${switches || "-"}`,
    `displays=${displays || "-"}`,
    `gpuSummary=${formatCompactJson(diagnostics.gpuSummary)}`,
    `gpuFeatureStatus=${formatCompactJson(diagnostics.gpuFeatureStatus, 500)}`,
    `gpuInfo=${formatCompactJson(diagnostics.gpuInfo, 500)}`,
    diagnostics.gpuInfoError ? `gpuInfoError=${diagnostics.gpuInfoError}` : "",
  ].filter(Boolean).join(" / ");
}

function summarizeSenderParameters(params) {
  const encoding = params?.encodings?.[0] || {};
  return [
    `maxBitrate=${encoding.maxBitrate ?? "-"}`,
    `maxFramerate=${encoding.maxFramerate ?? "-"}`,
    `scaleResolutionDownBy=${encoding.scaleResolutionDownBy ?? "-"}`,
    `priority=${encoding.priority || "-"}`,
    `networkPriority=${encoding.networkPriority || "-"}`,
    `degradationPreference=${params?.degradationPreference || "-"}`,
  ].join(",");
}

function formatCompactJson(value, limit = 900) {
  if (value === null || value === undefined || value === "") return "-";
  try {
    const text = JSON.stringify(value);
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
  } catch {
    return String(value);
  }
}
