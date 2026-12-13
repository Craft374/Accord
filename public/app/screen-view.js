// ===== 화면 공유 보기 (전체화면 · 맞춤 · 격자 · 높이 조절) =====
async function enterScreenFullscreen() {
  if (!dom.screenStage || dom.screenStage.hidden) return;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await dom.screenStage.requestFullscreen();
    }
  } catch {
    setMessage("전체화면을 열 수 없습니다.");
  }
}

async function closeScreenViewer() {
  if (document.fullscreenElement === dom.screenStage) {
    await document.exitFullscreen().catch(() => {});
  }
  if (document.pictureInPictureElement === dom.screenViewer) {
    await document.exitPictureInPicture().catch(() => {});
  }
  state.selectedScreenPeerId = "";
  renderScreenStage();
  // 참가자 카드의 "보고 있음" 라벨이 남지 않도록 함께 갱신한다.
  renderParticipants();
}

function toggleScreenFitMode() {
  state.screenFitMode = state.screenFitMode === "cover" ? "contain" : "cover";
  localStorage.setItem("voiceChatScreenFitMode", state.screenFitMode);
  applyScreenFitMode();
  revealScreenControls();
}

// ── 화면 공유 PIP(작은 플로팅 창) ──
// 브라우저/일렉트론(크로미움) 내장 Picture-in-Picture API로 진짜 OS 레벨 플로팅 창을 띄운다.
// 예전엔 CSS position:fixed로 흉내냈는데 앱 창 경계 밖으로 못 나가는 한계가 있어서 네이티브 PIP로 교체.
function toggleScreenPip() {
  if (!dom.screenViewer) return;
  if (document.pictureInPictureElement === dom.screenViewer) {
    document.exitPictureInPicture().catch(() => {});
  } else if (document.pictureInPictureEnabled && dom.screenViewer.readyState >= 1) {
    dom.screenViewer.requestPictureInPicture().catch(() => {});
  }
}

function updateScreenPipButton() {
  if (!dom.screenPipButton) return;
  const active = document.pictureInPictureElement === dom.screenViewer;
  dom.screenPipButton.hidden = !document.pictureInPictureEnabled || dom.screenStage.classList.contains("is-grid");
  dom.screenPipButton.classList.toggle("active", active);
  setStageIconButton(dom.screenPipButton, "pip", active ? "원래 위치로 되돌리기" : "작은 창으로 띄우기 (PIP)");
}

function applyScreenFitMode() {
  if (!dom.screenStage) return;
  dom.screenStage.dataset.fit = state.screenFitMode;
  if (dom.screenFitButton) {
    setStageIconButton(dom.screenFitButton, state.screenFitMode === "cover" ? "fit" : "fill",
      state.screenFitMode === "cover" ? "잘림 없이 맞춤으로 보기" : "꽉 채우기 (일부 잘릴 수 있음)");
  }
}

// 화면 공유 칸 위 버튼은 캡슐처럼 아이콘만, 설명은 툴팁으로.
function setStageIconButton(button, icon, label) {
  button.innerHTML = uiIcon(icon);
  button.title = label;
  button.setAttribute("aria-label", label);
}

function revealScreenControls() {
  if (!dom.screenStage || dom.screenStage.hidden) return;
  dom.screenStage.classList.remove("screen-controls-hidden");
  if (state.screenControlsHideTimer) window.clearTimeout(state.screenControlsHideTimer);
  state.screenControlsHideTimer = window.setTimeout(() => {
    if (!dom.screenStage || dom.screenStage.hidden) return;
    dom.screenStage.classList.add("screen-controls-hidden");
  }, 2200);
}

// 터치·펜으로 화면 공유 보기를 확대(두 손가락 1~4배)·이동(확대 중 끌기)한다. 폰에서 데스크톱 공유 글자를 읽으려고.
// 마우스는 건드리지 않는다. 확대했을 때만 touch-action 을 막아 평소에는 패널 스크롤이 그대로 된다.
// 보는 화면이 바뀌거나(loadstart) 전체화면이 바뀌면 원래 크기로 돌린다.
function bindScreenViewerPinch() {
  const video = dom.screenViewer;
  if (!video) return;
  const points = new Map();
  let scale = 1;
  let x = 0;
  let y = 0;
  let startDist = 1;
  let startScale = 1;
  const center = () => {
    let cx = 0;
    let cy = 0;
    for (const p of points.values()) { cx += p.x; cy += p.y; }
    return { x: cx / points.size, y: cy / points.size };
  };
  const spread = () => {
    const [a, b] = points.values();
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  };
  const apply = () => {
    const maxX = ((scale - 1) * video.clientWidth) / 2;
    const maxY = ((scale - 1) * video.clientHeight) / 2;
    x = Math.max(-maxX, Math.min(maxX, x));
    y = Math.max(-maxY, Math.min(maxY, y));
    video.style.transform = scale > 1 ? `translate(${x}px, ${y}px) scale(${scale})` : "";
    video.style.touchAction = scale > 1 ? "none" : "";
  };
  const reset = () => {
    points.clear();
    scale = 1;
    apply();
  };
  video.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") return;
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (points.size === 2) {
      startDist = spread();
      startScale = scale;
    }
  });
  video.addEventListener("pointermove", (event) => {
    const p = points.get(event.pointerId);
    if (!p) return;
    const before = center();
    p.x = event.clientX;
    p.y = event.clientY;
    if (points.size >= 2) scale = Math.max(1, Math.min(4, (startScale * spread()) / startDist));
    const after = center();
    if (scale > 1) {
      x += after.x - before.x;
      y += after.y - before.y;
    }
    apply();
  });
  const release = (event) => {
    points.delete(event.pointerId);
    if (points.size === 2) {
      startDist = spread();
      startScale = scale;
    }
  };
  video.addEventListener("pointerup", release);
  video.addEventListener("pointercancel", release);
  video.addEventListener("loadstart", reset);
  document.addEventListener("fullscreenchange", reset);
}

// ===== 화면 공유 보기 높이 조절 =====
// 아래 가장자리 손잡이를 위아래로 끌어 보기 높이를 줄이거나 패널 끝까지 늘린다(디스코드처럼).
// 높이는 --screen-stage-h 로만 넣는다. 창이 줄어 자리가 모자라면 CSS(flex 줄어듦)가 보기를 줄여 도크는 밀려나지 않는다.
// 더블클릭하면 기본 높이로, 손잡이에 포커스가 있으면 ↑/↓ 로 40px 씩 조절한다.
function screenStageMaxHeight() {
  // 통화 패널 안에서 제목줄·도크·간격을 뺀 나머지 전부(참가자 목록 자리까지 다 쓸 수 있다).
  const stage = dom.screenStage;
  const panel = stage.parentElement;
  const style = getComputedStyle(panel);
  const shown = [...panel.children].filter((el) => el.getClientRects().length && !/absolute|fixed/.test(getComputedStyle(el).position));
  let used = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  used += (parseFloat(style.rowGap) || 0) * Math.max(0, shown.length - 1);
  for (const el of shown) if (el !== stage && !el.classList.contains("participants")) used += el.offsetHeight;
  return panel.clientHeight - used;
}

function bindScreenStageResize() {
  const stage = dom.screenStage;
  const handle = dom.screenStageResize;
  if (!stage || !handle) return;
  const key = "accordScreenStageHeight";
  const min = 160;
  const saved = Number(localStorage.getItem(key));
  if (saved >= min) stage.style.setProperty("--screen-stage-h", `${Math.round(saved)}px`);
  const setHeight = (value, max) => {
    const h = Math.round(Math.max(min, Math.min(Math.max(min, max), value)));
    stage.style.setProperty("--screen-stage-h", `${h}px`);
    return h;
  };
  let startY = 0;
  let startH = 0;
  let maxH = 0;
  let lastH = 0;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    startY = event.clientY;
    startH = stage.offsetHeight;
    maxH = screenStageMaxHeight();
    lastH = 0;
    handle.classList.add("dragging");
    document.body.classList.add("resizing-screen-stage");
    try { handle.setPointerCapture(event.pointerId); } catch {}
  });
  handle.addEventListener("pointermove", (event) => {
    if (!handle.classList.contains("dragging")) return;
    // 탭할 때 손가락이 1~2px 흔들린 건 끌기로 치지 않는다(기본 반응형 높이를 고정값으로 덮지 않게).
    if (!lastH && Math.abs(event.clientY - startY) < 3) return;
    lastH = setHeight(startH + event.clientY - startY, maxH);
  });
  // 손을 떼거나 취소(제스처·회전)되면 끝낸다. 실제로 끈 경우에만 저장한다 — 그냥 누르기만 하면 기본(반응형) 높이 유지.
  const end = () => {
    if (!handle.classList.contains("dragging")) return;
    handle.classList.remove("dragging");
    document.body.classList.remove("resizing-screen-stage");
    if (lastH) localStorage.setItem(key, String(lastH));
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("lostpointercapture", end);
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const h = setHeight(stage.offsetHeight + (event.key === "ArrowDown" ? 40 : -40), screenStageMaxHeight());
    localStorage.setItem(key, String(h));
  });
  handle.addEventListener("dblclick", () => {
    stage.style.removeProperty("--screen-stage-h");
    localStorage.removeItem(key);
  });
}

function updateScreenFullscreenButton() {
  if (!dom.screenFullscreenButton) return;
  const full = document.fullscreenElement === dom.screenStage;
  setStageIconButton(dom.screenFullscreenButton, full ? "unfull" : "full", full ? "전체화면 나가기" : "전체화면");
}

function renderScreenStage() {
  const shares = getActiveScreenShares();
  // "grid" = 켜진 화면 공유를 한 번에 모두 보기(디스코드처럼). 타일을 누르면 그 사람만 크게 본다.
  const grid = state.selectedScreenPeerId === "grid" && shares.length > 0;
  const selected = grid ? null : shares.find((item) => item.id === state.selectedScreenPeerId) || null;
  // 보던 사람이 공유를 끄면 창을 바로 닫지 않고 알린다(디스코드처럼). 보는 사람이 직접 닫으면 되고, 그 사람이 다시 공유하면 바로 이어서 보인다.
  const endedPeer = selected || grid ? null : state.peers.get(state.selectedScreenPeerId);
  dom.screenEndedNotice.hidden = !endedPeer;
  dom.screenStage.classList.toggle("is-grid", grid);
  renderScreenGrid(grid ? shares : []);
  updateScreenPipButton();
  if (!selected && !endedPeer && !grid) {
    // 보던 공유가 사라져도 다른 공유로 자동 전환하지 않는다 — 잘못된 "보고 있음" 표시의 원인.
    // 내 미리보기("local")는 공유 재시작 중 잠깐 사라질 수 있으니 선택을 유지한다.
    if (state.selectedScreenPeerId && state.selectedScreenPeerId !== "local") {
      state.selectedScreenPeerId = "";
      renderParticipants();
    }
    // 공유가 끝났는데 전체화면이 유지되면 검은 화면만 남는다.
    if (document.fullscreenElement === dom.screenStage) {
      document.exitFullscreen().catch(() => {});
    }
    dom.screenStage.hidden = true;
    dom.screenStage.classList.remove("screen-controls-hidden");
    dom.screenViewer.srcObject = null;
    dom.screenShareList.innerHTML = "";
    if (state.screenControlsHideTimer) window.clearTimeout(state.screenControlsHideTimer);
    state.screenControlsHideTimer = 0;
    updateScreenStatsOverlay();
    return;
  }

  dom.screenStage.hidden = false;
  applyScreenFitMode();
  updateScreenFullscreenButton();
  const viewing = selected || (endedPeer ? { name: endedPeer.name, kind: "screen", stream: null } : null);
  dom.screenViewerTitle.textContent = viewing
    ? `${viewing.name}님의 ${viewing.kind === "camera" ? "카메라" : "화면"}`
    : `화면 공유 ${shares.length}개 모두 보기`;
  dom.screenEndedNotice.textContent = endedPeer ? `${endedPeer.name}님이 화면 공유를 껐습니다` : "";
  if (viewing && dom.screenViewer.srcObject !== viewing.stream) {
    dom.screenViewer.srcObject = viewing.stream;
    dom.screenViewer.play?.().catch(() => {});
  }
  revealScreenControls();

  dom.screenShareList.innerHTML = "";
  // 공유가 둘 이상일 때만 고르는 줄을 보인다(하나면 제목이 이미 누구 화면인지 말해 준다).
  const pills = shares.length >= 2 ? [{ id: "grid", name: "모두 보기" }, ...shares] : [];
  for (const share of pills) {
    const button = document.createElement("button");
    button.className = "screen-share-pill";
    button.type = "button";
    button.dataset.screenPeerId = share.id;
    button.textContent = share.name;
    button.classList.toggle("active", share.id === state.selectedScreenPeerId);
    dom.screenShareList.append(button);
  }
  updateScreenStatsOverlay();
}

// 모두 보기 격자. 다시 그릴 때마다 video 를 새로 만들면 깜빡이므로 공유자별 타일을 재사용한다.
function renderScreenGrid(shares) {
  const gridEl = dom.screenTileGrid;
  const ids = new Set(shares.map((share) => share.id));
  for (const tile of [...gridEl.children]) {
    if (!ids.has(tile.dataset.screenPeerId)) tile.remove();
  }
  gridEl.style.setProperty("--cols", String(Math.ceil(Math.sqrt(shares.length)) || 1));
  for (const share of shares) {
    let tile = gridEl.querySelector(`[data-screen-peer-id="${cssEscape(share.id)}"]`);
    if (!tile) {
      tile = document.createElement("button");
      tile.type = "button";
      tile.className = "screen-tile";
      tile.dataset.screenPeerId = share.id;
      tile.title = "크게 보기";
      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      tile.append(video, document.createElement("span"));
      gridEl.append(tile);
    }
    tile.lastChild.textContent = share.name;
    const video = tile.firstChild;
    if (video.srcObject !== share.stream) {
      video.srcObject = share.stream;
      video.play?.().catch(() => {});
    }
  }
}

// 화면공유 보기 왼쪽 위 해상도·fps 표시. 받은 프레임 수와, 그중 그림이 실제로 바뀐 프레임 수를 따로 센다 —
// 공유 쪽 캡처가 같은 화면을 반복해 보내면 fps는 30이어도 체감은 스톱모션이라 둘을 같이 봐야 한다.
function updateScreenStatsOverlay() {
  const overlay = dom.screenStatsOverlay;
  const video = dom.screenViewer;
  const probe = state.screenStatsOverlay;
  const on = Boolean(overlay) && state.screenStatsOverlayEnabled && !dom.screenStage.hidden && dom.screenEndedNotice.hidden
    && !dom.screenStage.classList.contains("is-grid");
  if (overlay) overlay.hidden = !on;
  if (!on) {
    window.clearInterval(probe.timer);
    video.cancelVideoFrameCallback?.(probe.frameHandle);
    probe.timer = 0;
    return;
  }
  if (probe.timer) return;
  const onFrame = () => {
    probe.frames += 1;
    countScreenFrameChange(video, probe);
    probe.frameHandle = video.requestVideoFrameCallback(onFrame);
  };
  probe.frameHandle = video.requestVideoFrameCallback?.(onFrame);
  overlay.textContent = "측정 중…";
  probe.timer = window.setInterval(() => {
    // 수신지연 = 패킷이 도착해 디코드가 끝날 때까지(지터버퍼 포함). 캡처·인코딩·화면 표시 시간은 빠진 값이다.
    const delayMs = state.peers.get(state.selectedScreenPeerId)?.remote.screen?.receiveDelayMs;
    overlay.textContent = `${video.videoWidth}×${video.videoHeight} · ${probe.frames}fps · 변화 ${probe.changed}fps${delayMs ? ` · 수신지연 ${Math.round(delayMs)}ms` : ""}`;
    probe.frames = 0;
    probe.changed = 0;
  }, 1000);
}

// 32x18로 줄여 직전 프레임과 비교한다. 같은 화면 반복(인코더 skip 프레임)은 픽셀이 그대로라 차이가 0이다.
// createImageBitmap 의 resize 는 GPU에서 줄이므로 원본(4K) 전체를 CPU로 읽어 오지 않는다.
function countScreenFrameChange(video, probe) {
  createImageBitmap(video, { resizeWidth: 32, resizeHeight: 18 }).then((bitmap) => {
    probe.ctx ||= Object.assign(document.createElement("canvas"), { width: 32, height: 18 }).getContext("2d", { willReadFrequently: true });
    probe.ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixels = probe.ctx.getImageData(0, 0, 32, 18).data;
    const prev = probe.prev;
    probe.prev = pixels;
    if (!prev) return;
    let diff = 0;
    for (let i = 0; i < pixels.length; i += 1) diff += Math.abs(pixels[i] - prev[i]);
    // ponytail: 픽셀당 평균 차이 2 미만은 인코딩 잡음으로 보고 안 센다 — 커서 이동 같은 아주 작은 변화도 빠진다.
    if (diff > 32 * 18 * 2) probe.changed += 1;
  }).catch(() => {});
}

function getActiveScreenShares() {
  const shares = [];
  if (state.screenPreviewEnabled && state.screenSharing && state.screenTrack?.readyState === "live" && state.screenStream) {
    shares.push({ id: "local", name: getUserName(), stream: state.screenStream, kind: state.screenSource });
  }
  for (const peer of state.peers.values()) {
    const playback = peer.remote.screen;
    if (playback?.track?.readyState !== "live") continue;
    shares.push({ id: peer.id, name: peer.name, stream: playback.sourceStream });
  }
  return shares;
}

function cssEscape(value) {
  if (window.CSS?.escape) return window.CSS.escape(String(value));
  return String(value).replace(/["\\]/g, "\\$&");
}
