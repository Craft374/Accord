// ===== 레이아웃 · 설정 창 · 단축키 =====
function toggleSettingsModal(open) {
  if (!dom.settingsModal) return;
  dom.settingsModal.hidden = !open;
  if (open) {
    setSettingsTab(state.settingsTab || "audio");
    refreshDevices().catch(() => {});
    renderClientLogs();
  }
}

function setSettingsTab(tab) {
  const name = String(tab || "audio");
  state.settingsTab = name;
  for (const btn of document.querySelectorAll("[data-settings-tab]")) {
    btn.classList.toggle("active", btn.dataset.settingsTab === name);
  }
  for (const pane of document.querySelectorAll("[data-settings-pane]")) {
    pane.classList.toggle("active", pane.dataset.settingsPane === name);
  }
  if (name === "log") renderClientLogs();
  if (name === "sound") renderSoundPrefs();
}

// ===== 사이드바 레이아웃(폭 조절 · 접기) =====
// 방 목록/멤버 목록의 폭을 가장자리 드래그로 조절하고, 상단 버튼/설정으로 여닫는다.
// 값은 localStorage 에 저장하며 설정의 "기본 폭으로 초기화" 로 되돌린다.
// 상수는 함수 내부에 두어 init() 조기 호출로 인한 TDZ 를 피한다.
function layoutSizingConfig() {
  return {
    rooms: { key: "accordRoomsWidth", def: 232, min: 168, max: 460, cssVar: "--rooms-w" },
    members: { key: "accordMembersWidth", def: 208, min: 150, max: 380, cssVar: "--members-w" },
    drawLayers: { key: "accordDrawLayersWidth", def: 200, min: 140, max: 400, cssVar: "--draw-layers-w" },
  };
}

function clampLayoutWidth(kind, value) {
  const c = layoutSizingConfig()[kind];
  const n = Number(value);
  if (!Number.isFinite(n)) return c.def;
  return Math.min(c.max, Math.max(c.min, Math.round(n)));
}

function applyLayoutSizing() {
  if (!dom.layout) return;
  const cfg = layoutSizingConfig();
  const roomsW = clampLayoutWidth("rooms", localStorage.getItem(cfg.rooms.key) || cfg.rooms.def);
  const membersW = clampLayoutWidth("members", localStorage.getItem(cfg.members.key) || cfg.members.def);
  dom.layout.style.setProperty("--rooms-w", `${roomsW}px`);
  dom.layout.style.setProperty("--members-w", `${membersW}px`);
  const roomsCollapsed = localStorage.getItem("accordRoomsCollapsed") === "1";
  const membersCollapsed = localStorage.getItem("accordMembersCollapsed") === "1";
  dom.layout.classList.toggle("rooms-collapsed", roomsCollapsed);
  dom.layout.classList.toggle("members-collapsed", membersCollapsed);
  // 좁은 화면에서는 버튼이 '접힘'이 아니라 '드로어 열림'을 뜻한다(폴드 펼치기·태블릿 회전 때도 맞게).
  const narrow = isNarrowLayout();
  const roomsPressed = narrow ? dom.layout.classList.contains("mobile-rooms-open") : roomsCollapsed;
  const membersPressed = narrow ? dom.layout.classList.contains("mobile-members-open") : membersCollapsed;
  if (dom.toggleRoomsButton) dom.toggleRoomsButton.setAttribute("aria-pressed", String(roomsPressed));
  if (dom.toggleMembersButton) dom.toggleMembersButton.setAttribute("aria-pressed", String(membersPressed));
  if (dom.roomsCollapseToggle) dom.roomsCollapseToggle.checked = roomsCollapsed;
  if (dom.membersCollapseToggle) dom.membersCollapseToggle.checked = membersCollapsed;
}

function setLayoutCollapsed(kind, collapsed) {
  localStorage.setItem(kind === "rooms" ? "accordRoomsCollapsed" : "accordMembersCollapsed", collapsed ? "1" : "0");
  applyLayoutSizing();
}

// UI 배율: --ui-scale 만 세팅하고 실제 확대(.app 의 zoom)와 높이 보정은 CSS 가 한다.
// (Electron 은 Menu.setApplicationMenu(null) 이라 기본 Ctrl+± 확대가 없어 설정으로 제공한다.)
function applyUiScale() {
  let v = Number(localStorage.getItem("accordUiScale"));
  if (!Number.isFinite(v) || v < 0.9 || v > 1.25) v = 1;
  document.documentElement.style.setProperty("--ui-scale", String(v));
  if (dom.uiScaleSelect) dom.uiScaleSelect.value = String(v);
}

function isNarrowLayout() {
  return window.matchMedia("(max-width: 920px)").matches;
}

// 좁은 화면에서 방목록/멤버목록을 전체화면 드로어로 여닫는다(둘 중 하나만).
function toggleMobileDrawer(kind) {
  const [selfClass, selfBtn, otherClass, otherBtn] =
    kind === "rooms"
      ? ["mobile-rooms-open", dom.toggleRoomsButton, "mobile-members-open", dom.toggleMembersButton]
      : ["mobile-members-open", dom.toggleMembersButton, "mobile-rooms-open", dom.toggleRoomsButton];
  dom.layout?.classList.remove(otherClass);
  otherBtn?.setAttribute("aria-pressed", "false");
  const open = dom.layout?.classList.toggle(selfClass);
  selfBtn?.setAttribute("aria-pressed", String(open));
}

function resetLayoutSizing() {
  const cfg = layoutSizingConfig();
  localStorage.removeItem(cfg.rooms.key);
  localStorage.removeItem(cfg.members.key);
  localStorage.setItem("accordRoomsCollapsed", "0");
  localStorage.setItem("accordMembersCollapsed", "0");
  localStorage.removeItem("accordUiScale");
  applyLayoutSizing();
  applyUiScale();
}

// target: 폭 CSS 변수를 적용할 요소(기본 dom.layout — 사이드바). growsLeft: 핸들을 왼쪽으로 끌 때
// 넓어지면 true(그림판 레이어 패널처럼 오른쪽 끝 요소), 기본은 오른쪽으로 끌 때 넓어짐(방 목록).
// onReset: 더블클릭 시 기본값 복원 후 추가로 할 일(없으면 target 에 다시 적용만).
function bindLayoutResizeHandle(handle, kind, { target = dom.layout, growsLeft = false, onReset } = {}) {
  if (!handle || !target) return;
  const cfg = layoutSizingConfig()[kind];
  const cssVar = cfg.cssVar;
  let startX = 0;
  let startWidth = 0;
  let pointerId = 0;

  const onMove = (event) => {
    const delta = event.clientX - startX;
    const next = clampLayoutWidth(kind, growsLeft ? startWidth - delta : startWidth + delta);
    target.style.setProperty(cssVar, `${next}px`);
  };
  const onUp = () => {
    handle.classList.remove("dragging");
    document.body.classList.remove("resizing-layout");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    try { handle.releasePointerCapture(pointerId); } catch {}
    const current = parseInt(target.style.getPropertyValue(cssVar), 10);
    if (Number.isFinite(current)) localStorage.setItem(cfg.key, String(current));
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    pointerId = event.pointerId;
    startX = event.clientX;
    const cur = parseInt(getComputedStyle(target).getPropertyValue(cssVar), 10);
    startWidth = Number.isFinite(cur) ? cur : cfg.def;
    handle.classList.add("dragging");
    document.body.classList.add("resizing-layout");
    try { handle.setPointerCapture(pointerId); } catch {}
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    // S Pen 손바닥 무시·시스템 제스처·회전으로 pointerup 대신 취소가 오면 끌기 상태가 남지 않게 같이 끝낸다.
    window.addEventListener("pointercancel", onUp);
    handle.addEventListener("lostpointercapture", onUp, { once: true });
  });

  // 더블클릭하면 해당 목록 폭을 기본값으로 되돌린다.
  handle.addEventListener("dblclick", () => {
    localStorage.removeItem(cfg.key);
    if (onReset) onReset();
    else target.style.setProperty(cssVar, `${cfg.def}px`);
  });
}

function initLayoutControls() {
  applyLayoutSizing();
  applyUiScale();
  dom.uiScaleSelect?.addEventListener("change", () => {
    localStorage.setItem("accordUiScale", dom.uiScaleSelect.value);
    applyUiScale();
  });
  bindLayoutResizeHandle(dom.roomsResizeHandle, "rooms", { onReset: applyLayoutSizing });
  // 멤버 목록은 레이아웃 오른쪽 끝, 핸들은 그 왼쪽 경계에 있으므로 왼쪽으로 끌면 넓어진다(growsLeft).
  bindLayoutResizeHandle(dom.membersResizeHandle, "members", { growsLeft: true, onReset: applyLayoutSizing });
  // 폴드를 펴거나 태블릿을 돌려 넓은 화면이 되면 좁은 화면용 드로어를 닫는다(다시 좁아졌을 때 열린 채로 남지 않게).
  window.matchMedia("(max-width: 920px)").addEventListener("change", () => {
    dom.layout?.classList.remove("mobile-rooms-open", "mobile-members-open");
    applyLayoutSizing();
  });
  dom.toggleRoomsButton?.addEventListener("click", () => {
    if (isNarrowLayout()) { toggleMobileDrawer("rooms"); return; }
    setLayoutCollapsed("rooms", !dom.layout?.classList.contains("rooms-collapsed"));
  });
  dom.toggleMembersButton?.addEventListener("click", () => {
    if (isNarrowLayout()) { toggleMobileDrawer("members"); return; }
    setLayoutCollapsed("members", !dom.layout?.classList.contains("members-collapsed"));
  });
  dom.roomsCollapseToggle?.addEventListener("change", () => {
    setLayoutCollapsed("rooms", dom.roomsCollapseToggle.checked);
  });
  dom.membersCollapseToggle?.addEventListener("change", () => {
    setLayoutCollapsed("members", dom.membersCollapseToggle.checked);
  });
  dom.resetLayoutButton?.addEventListener("click", resetLayoutSizing);
  applyDrawLayerNamesPref();
  dom.drawLayerNamesToggle?.addEventListener("change", () => {
    localStorage.setItem("accordDrawLayerNamesHidden", dom.drawLayerNamesToggle.checked ? "0" : "1");
    applyDrawLayerNamesPref();
  });
  applyDrawHintPref();
  dom.drawHintToggle?.addEventListener("change", () => {
    localStorage.setItem("accordDrawHintHidden", dom.drawHintToggle.checked ? "0" : "1");
    applyDrawHintPref();
  });
}

// 그림판 레이어 이름 표시 여부(설정 > 화면). 기본은 표시.
function applyDrawLayerNamesPref() {
  const hidden = localStorage.getItem("accordDrawLayerNamesHidden") === "1";
  document.body.classList.toggle("hide-draw-layer-names", hidden);
  if (dom.drawLayerNamesToggle) dom.drawLayerNamesToggle.checked = !hidden;
}

// 그림판 아래 사용법 설명(.draw-hint) 표시 여부(설정 > 화면). 기본은 표시.
function applyDrawHintPref() {
  const hidden = localStorage.getItem("accordDrawHintHidden") === "1";
  document.body.classList.toggle("hide-draw-hint", hidden);
  if (dom.drawHintToggle) dom.drawHintToggle.checked = !hidden;
}

function toggleProfileModal(open) {
  if (!dom.profileModal) return;
  dom.profileModal.hidden = !open;
  if (open) {
    // 저장된 프로필 기준으로 미리보기(카드·그라데이션 선택)를 최신화한다.
    if (state.auth.user) applyAuthedUser(state.auth.user);
    setAccountMessage("");
  }
}

// ===== 집중모드 =====
// 채팅 · 메모장 · 그림판 · 화이트보드를 화면 가득 채우고, 상단/사이드 UI를 모두 숨긴다.
// 상단에는 제목과 "집중모드 나가기"만 남는다.
function focusablePanel() {
  const body = document.body.classList;
  if (body.contains("chat-open")) return { kind: "chat", name: state.activeChat?.name || "채팅방", icon: "#" };
  if (body.contains("memo-open")) return { kind: "memo", name: state.memo?.name || "메모장", icon: "📝" };
  if (body.contains("draw-open")) return { kind: "draw", name: state.draw?.name || "그림판", icon: "🎨" };
  if (body.contains("table-open")) return { kind: "table", name: state.table?.name || "화이트보드", icon: "🧩" };
  return null;
}

function enterFocusMode() {
  // 메모 옆 채팅 중엔 메모만 집중모드로 보낸다(옆 채팅 닫기).
  if (document.body.classList.contains("chat-side")) closeChatView();
  const panel = focusablePanel();
  if (!panel) {
    setMessage("집중모드는 채팅방 · 메모장 · 그림판 · 화이트보드에서 사용할 수 있습니다.");
    return;
  }
  closeProfileCard();
  document.body.classList.add("focus-mode");
  const channel = currentChannel();
  if (dom.focusBarTitle) {
    dom.focusBarTitle.textContent = `${panel.icon} ${panel.name}${channel ? ` · ${channel.name}` : ""}`;
  }
  // 레이아웃이 바뀌었으니 캔버스 등 크기에 의존하는 UI를 다시 맞춘다.
  window.dispatchEvent(new Event("resize"));
}

function exitFocusMode() {
  if (!document.body.classList.contains("focus-mode")) return;
  document.body.classList.remove("focus-mode");
  window.dispatchEvent(new Event("resize"));
}

function toggleFocusMode() {
  if (document.body.classList.contains("focus-mode")) exitFocusMode();
  else enterFocusMode();
}

function handleGlobalHotkeys(event) {
  if (event.key === "Escape" && document.body.classList.contains("focus-mode")
    && dom.settingsModal?.hidden !== false && dom.profileModal?.hidden !== false) {
    exitFocusMode();
    return;
  }
  if (event.key === "Escape" && dom.profileModal && !dom.profileModal.hidden) {
    toggleProfileModal(false);
    return;
  }
  if (event.key === "Escape" && dom.settingsModal && !dom.settingsModal.hidden) {
    toggleSettingsModal(false);
    return;
  }
  if (event.ctrlKey && event.shiftKey && event.code === "KeyM") {
    if (!state.currentRoom || !state.rawMicTrack) return;
    event.preventDefault();
    toggleMute();
    setMessage(state.muted ? "마이크를 껐습니다. (Ctrl+Shift+M)" : "마이크를 켰습니다. (Ctrl+Shift+M)");
  }
}
