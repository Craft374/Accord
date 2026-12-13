// ===== 공동 메모장 (OT 실시간 협업 + 커서 공유) =====
var memoPanes = []; // 메모 창(분할보기면 2개). { root, body, editorHost, preview, controller, session, ... }
var activeMemoPane = null; // 입력·툴바가 향하는 창. state.memo 는 항상 이 창의 세션이다.

// ===== 메모 옆 칸: 목차 · 이 메모를 가리키는 메모 =====
// 오른쪽 멤버 칸 위에 붙는다. 목차는 지금 글에서 바로 뽑고, 가리키는 메모는 서버에 "[[방이름" 으로 찾는다(방이 바뀔 때만).
function scheduleMemoSide() {
  clearTimeout(state.memoSideTimer);
  state.memoSideTimer = setTimeout(renderMemoSide, 250);
}
function memoOutline(text) {
  const out = [];
  let fenced = false;
  let offset = 0;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const h = !fenced && /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) out.push({ level: h[1].length, text: h[2], offset });
    offset += line.length + 1;
  }
  return out;
}
function renderMemoSide() {
  if (!dom.memberList) return;
  dom.memberList.querySelector(".memo-side")?.remove();
  const m = state.memo;
  const channel = currentChannel();
  const open = Boolean(m && channel && document.body.classList.contains("memo-open"));
  dom.memberList.classList.toggle("solo-memo", open && (channel.members || []).length <= 1);
  if (!open) { state.memoSide = null; return; }
  const room = channel.rooms.find((r) => r.id === m.roomId);
  if (!room) return;
  if (state.memoSide?.roomId !== room.id || state.memoSide.name !== room.name) {
    state.qs.reqId = (state.qs.reqId || 0) + 1;
    state.memoSide = { roomId: room.id, name: room.name, reqId: state.qs.reqId, links: null };
    sendSocket({ type: "memo:search", reqId: state.memoSide.reqId, channelId: channel.id, q: `[[${room.name}` });
    // 서버가 횟수 제한으로 버렸으면 다시 묻는다.
    const reqId = state.memoSide.reqId;
    setTimeout(() => { if (state.memoSide?.reqId === reqId && state.memoSide.links === null) { state.memoSide = null; renderMemoSide(); } }, 1500);
  }
  const side = el("div", "memo-side");
  const outline = memoOutline(m.pane.controller?.getText() || m.doc || "");
  side.append(el("div", "member-head", "목차"));
  if (!outline.length) side.append(el("p", "memo-side-empty", "# 제목을 쓰면 여기에 목차가 생깁니다."));
  for (const h of outline.slice(0, 40)) {
    const b = el("button", `memo-side-row h${h.level}`, h.text);
    b.type = "button";
    b.dataset.memoJump = String(h.offset);
    side.append(b);
  }
  // 서버는 "[[이름" 으로 찾으니 [[이름록]] 같은 다른 이름은 여기서 거른다.
  // shortcut: 서버가 메모마다 첫 일치 줄만 주므로 같은 메모에 [[이름록]] 이 먼저 나오면 놓친다. 정확히 하려면 서버가 링크 목록을 뽑아야 한다.
  const linkTo = ["]]", "|", "#"].map((end) => `[[${room.name}${end}`);
  const links = (state.memoSide.links || []).filter((hit) => hit.roomId !== room.id && linkTo.some((t) => hit.snippet.includes(t)));
  side.append(el("div", "member-head", "이 메모를 가리키는 메모"));
  if (state.memoSide.links === null) side.append(el("p", "memo-side-empty", "찾는 중…"));
  else if (!links.length) side.append(el("p", "memo-side-empty", `다른 메모에 [[${room.name}]] 을 쓰면 여기에 나옵니다.`));
  for (const hit of links) {
    const r = channel.rooms.find((x) => x.id === hit.roomId);
    if (!r) continue;
    const b = el("button", "memo-side-row link");
    b.type = "button";
    b.dataset.memoLink = r.id;
    b.append(el("b", "", `📝 ${r.name}`), el("small", "", hit.snippet.trim()));
    side.append(b);
  }
  dom.memberList.prepend(side);
}

const MEMO_CURSOR_COLORS = ["#f0b232", "#23a559", "#eb459e", "#00a8fc", "#f23f43", "#e67e22", "#1abc9c", "#a855f7"];
const MEMO_CURSOR_THROTTLE = 120;
const MEMO_FONT_MIN = 10;
const MEMO_FONT_MAX = 32;
const MEMO_FONT_DEFAULT = 13;
let memoFontSize = clampMemoFont(Number(localStorage.getItem("accordMemoFontSize")) || MEMO_FONT_DEFAULT);
const MEMO_VIEWS = ["split", "edit", "preview", "live"];
const savedMemoView = localStorage.getItem("accordMemoView");
let memoViewPref = MEMO_VIEWS.includes(savedMemoView) ? savedMemoView : "split";

function clampMemoFont(px) {
  return Math.min(MEMO_FONT_MAX, Math.max(MEMO_FONT_MIN, Math.round(px)));
}

// 편집기·미리보기의 공유 글꼴을 바꾼다(공유 속성이므로 로컬 저장은 하지 않음).
function applyMemoFont(key, m = state.memo) {
  const stack = memoFontStack(key);
  const { base, weight } = parseMemoFontKey(key);
  if (m) {
    m.pane.preview.style.fontFamily = stack;
    m.pane.preview.style.fontWeight = weight || "";
    m.pane.controller?.setTypography({ fontFamily: stack, fontWeight: weight || "400", fontSize: memoFontSize });
  }
  if (m !== state.memo) return; // 툴바는 입력 중인 창의 글꼴만 보여준다
  if (dom.memoFontSelect && dom.memoFontSelect.value !== base) {
    dom.memoFontSelect.value = memoFontExists(base) ? base : MEMO_FONT_DEFAULT_KEY;
  }
  populateMemoFontWeight(key);
}

// 굵기 변형이 2개 이상인 업로드 패밀리일 때만 굵기 드롭다운을 보여준다.
function populateMemoFontWeight(key) {
  const sel = dom.memoFontWeightSelect;
  if (!sel) return;
  const { base, weight } = parseMemoFontKey(key);
  const slug = typeof base === "string" && base.startsWith("custom-family:") ? base.slice(14) : "";
  const group = slug ? groupMemoFonts(memoChannelFonts()).get(slug) : null;
  const items = (group?.items || []).slice().sort((a, b) => a.weight - b.weight);
  if (items.length < 2) {
    sel.hidden = true;
    sel.innerHTML = "";
    return;
  }
  sel.innerHTML = "";
  sel.append(new Option("기본 굵기", ""));
  for (const it of items) sel.append(new Option(it.label || MEMO_FONT_WEIGHT_LABELS[it.weight] || String(it.weight), String(it.weight)));
  sel.value = weight ? String(weight) : "";
  sel.hidden = false;
}

// 편집기에서 선택한 텍스트(없으면 자리표시자)를 색 마크업 {색:#hex}…{/색} 으로 감싼다.
// 마크업은 문서 텍스트에 그대로 들어가 OT 로 동기화되고, 미리보기에서 색으로 렌더된다.
function applyMemoColor(color) {
  const m = state.memo;
  if (!m || !m.writable || !m.pane.controller) return;
  const hex = /^#[0-9a-fA-F]{3,8}$/.test(String(color || "")) ? color : "#f0b232";
  m.pane.controller.wrapSelection(`{색:${hex}}`, "{/색}", "색 글자");
}

// 캡슐 자리만큼 메모 본문 위·아래 여백(CSS)이 바뀌면 CM6 가 다시 재지 않아 줄번호가 어긋난다 → 같은 크기로 다시 적용해 재게 한다.
function remeasureMemoEditors() {
  if (memoSessions().length) applyMemoFontSize(memoFontSize);
}

// 편집기·미리보기 글자 크기를 함께 조절한다(Ctrl/Cmd+휠).
function applyMemoFontSize(px) {
  memoFontSize = clampMemoFont(px);
  localStorage.setItem("accordMemoFontSize", String(memoFontSize));
  for (const pane of memoPanes) {
    pane.preview.style.fontSize = `${memoFontSize}px`;
    const key = pane.session?.font || MEMO_FONT_DEFAULT_KEY;
    const { weight } = parseMemoFontKey(key);
    pane.controller?.setTypography({ fontFamily: memoFontStack(key), fontWeight: weight || "400", fontSize: memoFontSize });
  }
}

// 설정 > 메모장 탭의 색 선택값을 편집기(CSS 변수)에 반영.
function applyMemoLiveColors() {
  for (const pane of memoPanes) pane.controller?.setPalette(memoLiveColors);
  if (dom.memoColorEm) dom.memoColorEm.value = memoLiveColors.em;
  if (dom.memoColorStrong) dom.memoColorStrong.value = memoLiveColors.strong;
  if (dom.memoColorStrongEm) dom.memoColorStrongEm.value = memoLiveColors.strongem;
  if (dom.memoColorMarker) dom.memoColorMarker.value = memoLiveColors.marker;
}

function bindMemoColorSettings() {
  const inputs = [
    [dom.memoColorEm, "em"],
    [dom.memoColorStrong, "strong"],
    [dom.memoColorStrongEm, "strongem"],
    [dom.memoColorMarker, "marker"],
  ];
  for (const [input, key] of inputs) {
    input?.addEventListener("input", () => {
      memoLiveColors = { ...memoLiveColors, [key]: input.value };
      localStorage.setItem("accordMemoLiveColors", JSON.stringify(memoLiveColors));
      for (const pane of memoPanes) pane.controller?.setPalette(memoLiveColors);
    });
  }
  dom.resetMemoColorsButton?.addEventListener("click", () => {
    memoLiveColors = { ...MEMO_LIVE_COLOR_DEFAULTS };
    localStorage.removeItem("accordMemoLiveColors");
    applyMemoLiveColors();
  });
}

// 메모방을 다시 열면 마지막으로 있던 커서 자리와 스크롤(휠) 위치를 그대로 되살린다(방별로 localStorage 보관).
function saveMemoPos(m) {
  const controller = m?.pane.controller;
  if (!controller) return;
  localStorage.setItem(`accordMemoPos:${m.roomId}`, JSON.stringify({
    anchor: controller.getSelection().anchor,
    scroll: controller.getScrollTop(),
  }));
}

function restoreMemoPos(m) {
  const controller = m.pane.controller;
  if (!controller) return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(`accordMemoPos:${m.roomId}`) || "null"); } catch {}
  if (!saved) return;
  controller.setSelection(Number(saved.anchor) || 0); // 문서 길이는 setSelection 이 알아서 자름
  controller.setScrollTop(Number(saved.scroll) || 0);
}

function memoPaneOf(roomId) {
  return memoPanes.find((pane) => pane.session?.roomId === roomId) || null;
}
function memoSessions() {
  return memoPanes.map((pane) => pane.session).filter(Boolean);
}

// 창에 떠 있던 메모를 내린다(서버에 보기 중단을 알리고 커서 자리를 저장).
function releaseMemoSession(pane) {
  const m = pane.session;
  if (!m) return;
  saveMemoPos(m);
  if (m.cursorTimer) clearTimeout(m.cursorTimer);
  sendSocket({ type: "memo:close", roomId: m.roomId });
  pane.session = null;
  if (state.memo === m) state.memo = null;
}

// 입력·툴바가 향할 창을 바꾸고, 머리글(제목·글꼴·보기 방식·상태)을 그 창 기준으로 맞춘다.
function setActiveMemoPane(pane) {
  activeMemoPane = pane;
  state.memo = pane.session;
  renderMemoPaneChrome();
  renderTopCrumb();
  scheduleMemoSide();
  const m = state.memo;
  if (!m) {
    setMemoStatus("왼쪽 방 목록이나 탭에서 메모를 고르세요", "muted");
    return;
  }
  populateMemoFonts();
  applyMemoFont(m.font);
  updateMemoFontManageButton();
  applyMemoView(m.view);
  setMemoStatus(m.statusText, m.statusTone);
}

function renderMemoPaneChrome() {
  const m = state.memo;
  if (dom.memoRoomName) dom.memoRoomName.textContent = m?.name || "메모장";
  markRoomNameClickable(dom.memoRoomName, m ? state.channels.find((c) => c.id === m.channelId) : null);
  const split = !memoPanes[1]?.root.hidden;
  dom.memoPanes?.classList.toggle("split", split);
  dom.memoSplitButton?.classList.toggle("active", split);
  dom.memoSplitButton?.setAttribute("aria-pressed", String(split));
  for (const pane of memoPanes) {
    pane.root.classList.toggle("active", split && pane === activeMemoPane);
    pane.name.textContent = pane.session?.name || "메모 선택";
    pane.body.hidden = !pane.session;
    pane.empty.hidden = Boolean(pane.session);
  }
  updateMemoToolsEnabled();
}

function openMemoSplit() {
  const right = memoPanes[1];
  if (!right) return;
  right.root.hidden = false;
  ensureMemoEditor(right);
  setActiveMemoPane(right);
}

function closeMemoSplit() {
  const [left, right] = memoPanes;
  releaseMemoSession(right);
  right.root.hidden = true;
  setActiveMemoPane(left);
}

function openMemoRoom(roomId, { background = false } = {}) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  rememberRecentMemo(roomId);
  if (!state.memoTabs.includes(roomId)) state.memoTabs.push(roomId);
  // 휠클릭으로 배경 탭만 열 때: 지금 보고 있는 메모가 있으면 전환하지 않고 탭 목록에만 추가.
  if (background && state.memo && state.memo.roomId !== roomId) {
    renderMemoTabs();
    return;
  }
  // 같은 메모를 두 창에 띄우지 않는다: 이미 떠 있으면 그 창으로 옮겨 간다.
  const shown = memoPaneOf(roomId);
  if (shown) {
    document.body.classList.add("memo-open");
    setActiveMemoPane(shown);
    if (!isMobileWeb()) shown.controller?.focus(); // 폰·태블릿은 보려고 누른 것뿐인데 키보드가 올라오지 않게
    renderMemoTabs();
    return;
  }
  const pane = activeMemoPane;
  // 폰 좁은 화면은 저장된 보기가 없으면 '라이브'로(나란히는 키보드가 올라오면 편집 칸이 너무 작다).
  const view = pane.session?.view || (!localStorage.getItem("accordMemoView") && isMobileWeb() && isNarrowLayout() ? "live" : memoViewPref);
  releaseMemoSession(pane);
  const m = {
    roomId,
    pane,
    channelId: found.channel.id,
    name: found.room.name,
    view,
    doc: "",
    font: MEMO_FONT_DEFAULT_KEY, // 공유 글꼴(memo:state 로 갱신됨)
    serverRev: 0,
    inflight: null, // 서버에 보내고 ack 대기 중인 op
    buffer: [], // inflight 이후 로컬 편집 op들
    cursors: new Map(), // clientId -> { userId, name, pos, sel, color }
    cursorSentAt: 0,
    cursorTimer: null,
    lastCursor: "",
    folds: new Set(), // 미리보기에서 접어둔 목록 항목(문서 순서 기준 인덱스)
    writable: canWriteRoom(found.channel, found.room),
  };
  pane.session = m;
  state.memo = m;
  document.body.classList.add("memo-open");
  pane.controller?.reset("");
  pane.controller?.setReadOnly(true);
  pane.preview.innerHTML = "";
  applyMemoFontSize(memoFontSize); // 저장된 글자 크기 반영
  clearMemoCursors(m);
  setActiveMemoPane(pane);
  setMemoStatus("불러오는 중…", "muted");
  sendSocket({ type: "memo:open", roomId });
  renderMemoTabs();
  renderRooms();
}

function closeMemoView() {
  state.homeStaleAt = Date.now(); // 방금까지 고친 메모라 홈 미리보기를 다시 받아야 한다
  if (!memoPanes.some((pane) => pane.session)) return;
  for (const m of memoSessions()) {
    clearMemoCursors(m);
    releaseMemoSession(m.pane);
  }
  state.memoTabs = [];
  memoPanes[1].root.hidden = true;
  activeMemoPane = memoPanes[0];
  renderMemoPaneChrome();
  closeFontManager();
  document.body.classList.remove("memo-open", "chat-side");
  exitFocusMode();
  renderMemoTabs();
  renderRooms();
  renderMemoSide();
}

// 탭 하나만 닫는다. 창에 떠 있던 탭이면 그 창은 옆 탭으로 넘어가고, 넘어갈 탭이 없으면 창을 줄이거나 패널을 닫는다.
function closeMemoTab(roomId) {
  const idx = state.memoTabs.indexOf(roomId);
  if (idx === -1) return;
  state.memoTabs.splice(idx, 1);
  const pane = memoPaneOf(roomId);
  if (!pane) { renderMemoTabs(); return; }
  const next = [state.memoTabs[idx], state.memoTabs[idx - 1], ...state.memoTabs].find((id) => id && !memoPaneOf(id));
  const other = memoPanes.find((p) => p !== pane && p.session);
  setActiveMemoPane(pane);
  if (next) openMemoRoom(next);
  else if (pane.index === 1) closeMemoSplit();
  else if (other) {
    // 왼쪽 창이 비면 오른쪽 메모를 왼쪽으로 옮겨 분할을 푼다.
    const moved = other.session.roomId;
    closeMemoSplit();
    openMemoRoom(moved);
  } else closeMemoView();
  renderMemoTabs();
  renderRooms();
}

function cycleMemoTab(direction) {
  if (!state.memo || state.memoTabs.length < 2) return;
  const idx = state.memoTabs.indexOf(state.memo.roomId);
  if (idx === -1) return;
  const next = (idx + direction + state.memoTabs.length) % state.memoTabs.length;
  openMemoRoom(state.memoTabs[next]);
}

function renderMemoTabs() {
  const bar = dom.memoTabs;
  if (!bar) return;
  bar.innerHTML = "";
  bar.hidden = state.memoTabs.length < 2;
  for (const roomId of state.memoTabs) {
    const found = findRoomInChannels(roomId);
    const tab = document.createElement("div");
    tab.className = `memo-tab${memoPaneOf(roomId) ? " active" : ""}`;
    tab.dataset.memoTabRoom = roomId;
    tab.setAttribute("role", "tab");
    tab.append(el("span", "memo-tab-name", found?.room.name || "(삭제된 방)"));
    const close = document.createElement("button");
    close.type = "button";
    close.className = "memo-tab-close";
    close.title = "탭 닫기";
    close.setAttribute("aria-label", "탭 닫기");
    close.textContent = "×";
    close.dataset.memoTabClose = roomId;
    tab.append(close);
    bar.append(tab);
  }
}

// 채널 목록 갱신 후, 보고 있던 메모방이 사라졌거나 이름이 바뀌었는지 확인.
function verifyActiveMemo() {
  const isMemoRoom = (roomId) => findRoomInChannels(roomId)?.room.type === "memo";
  for (const m of memoSessions()) {
    if (!isMemoRoom(m.roomId)) closeMemoTab(m.roomId);
  }
  if (!memoSessions().length) return;
  // 다른 탭으로 열어둔 방이 그 사이 삭제됐으면 탭 목록에서도 뗀다.
  const before = state.memoTabs.length;
  state.memoTabs = state.memoTabs.filter(isMemoRoom);
  if (state.memoTabs.length !== before) renderMemoTabs();
  for (const m of memoSessions()) {
    const found = findRoomInChannels(m.roomId);
    m.name = found.room.name;
    m.channelId = found.channel.id;
    m.writable = canWriteRoom(found.channel, found.room);
    m.pane.controller?.setReadOnly(!m.writable);
  }
  renderMemoPaneChrome();
}

function handleMemoState(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  m.doc = message.text || "";
  m.serverRev = message.rev || 0;
  m.inflight = null;
  m.buffer = [];
  m.font = acceptMemoFont(message.font);
  m.pane.controller?.reset(m.doc);
  restoreMemoPos(m);
  m.pane.controller?.setReadOnly(!m.writable);
  applyMemoFont(m.font, m);
  updateMemoToolsEnabled();
  renderMemoPreview(m);
  m.cursors.clear();
  for (const cur of message.cursors || []) setMemoCursor(m, cur);
  renderMemoCursors(m);
  if (!m.writable) setMemoStatus("읽기 전용 — 대표자만 편집", "muted", m);
  else setMemoStatus(m.doc ? "실시간 편집 중" : "빈 메모 — 함께 편집됩니다", "muted", m);
}

// 다른 참가자가 글꼴을 바꾸면 반영한다.
function handleMemoFont(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  m.font = acceptMemoFont(message.font);
  applyMemoFont(m.font, m);
}

// 글꼴/색 도구는 편집 권한이 있을 때만 활성화(읽기 전용이면 잠금).
function updateMemoToolsEnabled() {
  const on = Boolean(state.memo?.writable);
  if (dom.memoFontSelect) dom.memoFontSelect.disabled = !on;
  if (dom.memoFontWeightSelect) dom.memoFontWeightSelect.disabled = !on;
  document.querySelectorAll("#memoPanel [data-memo-color], #memoColorPick").forEach((el) => { el.disabled = !on; });
  const tools = document.querySelector(".memo-tools");
  if (tools) tools.classList.toggle("disabled", !on);
}

// CodeMirror 로컬 변경을 기존 OT op으로 바꿔 서버에 보낸다.
function pushMemoDoc(m, newDoc, changes) {
  const OT = window.OTText;
  let op = OT.fromChanges(changes);
  // 안전장치: 문서 좌표가 어긋나 있으면 글자를 잃지 않도록 전체 비교로 되돌아간다.
  if (OT.apply(m.doc, op) !== newDoc) op = OT.fromDiff(m.doc, newDoc);
  if (!op.length) return;
  m.doc = newDoc;
  // 내 편집으로 문서가 밀린 만큼 원격 커서도 함께 이동시켜 제자리에 고정한다.
  // (안 하면 내가 앞에 글자를 넣어도 상대 커서가 옛 위치에 묶여 뒤로 밀려 보임)
  for (const cur of m.cursors.values()) {
    cur.pos = OT.transformCursor(cur.pos, op, "left");
    cur.sel = OT.transformCursor(cur.sel, op, "left");
  }
  if (m.inflight === null) {
    m.inflight = op;
    sendSocket({ type: "memo:op", roomId: m.roomId, rev: m.serverRev, ops: op });
  } else {
    m.buffer.push(op);
  }
}

function onMemoInput(m, newDoc, changes) {
  pushMemoDoc(m, newDoc, changes);
  renderMemoPreview(m);
  sendMemoCursor(m);
}

function handleMemoOp(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  const OT = window.OTText;
  const controller = m.pane.controller;
  m.serverRev = message.rev;
  if (message.by === state.clientId) {
    // 내 op의 ack → 버퍼에 쌓인 다음 op를 보낸다.
    if (m.buffer.length) {
      m.inflight = m.buffer.shift();
      sendSocket({ type: "memo:op", roomId: m.roomId, rev: m.serverRev, ops: m.inflight });
    } else {
      m.inflight = null;
      sendMemoCursor(m); // 글자가 다 도착했으니 미뤄 둔 커서를 보낸다
    }
    return;
  }
  // 원격 op → 내 미확정 op들을 지나 문서에 적용.
  let r = message.ops;
  if (m.inflight) {
    const ni = OT.transform(m.inflight, r, "right");
    r = OT.transform(r, m.inflight, "left");
    m.inflight = ni;
  }
  const nb = [];
  for (const b of m.buffer) {
    const b2 = OT.transform(b, r, "right");
    r = OT.transform(r, b, "left");
    nb.push(b2);
  }
  m.buffer = nb;

  // 다른 사람이 내 커서 자리에 쓴 글자는 내 커서를 밀지 않는다("left"). 그래서 상대가 같은 자리에서
  // 엔터를 쳐도 내 커서는 제자리에 남는다.
  const selection = controller?.getSelection() || { anchor: 0, head: 0 };
  const nextSelection = {
    anchor: OT.transformCursor(selection.anchor, r, "left"),
    head: OT.transformCursor(selection.head, r, "left"),
  };
  m.doc = OT.apply(m.doc, r);
  controller?.applyOperations(r, nextSelection);
  // 원격 커서들도 이번 op만큼 이동.
  // 작성자 본인 커서는 삽입 위치에서 함께 앞으로 밀려야 하므로 side "right"
  // (side "left"면 삽입 텍스트만 앞으로 나가고 커서가 제자리에 묶여 뒤로 밀리는 것처럼 보임).
  for (const cur of m.cursors.values()) {
    const side = cur.clientId === message.by ? "right" : "left";
    cur.pos = OT.transformCursor(cur.pos, r, side);
    cur.sel = OT.transformCursor(cur.sel, r, side);
  }
  renderMemoPreview(m);
  renderMemoCursors(m);
}

function handleMemoCursor(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  setMemoCursor(m, message);
  renderMemoCursors(m);
}

function handleMemoCursorLeave(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  m.cursors.delete(message.clientId);
  renderMemoCursors(m);
}

// 서버가 보내 준 커서는 서버 문서 기준이라, 서버가 아직 못 받은 내 미확정 op(inflight+buffer)만큼
// 앞으로 당겨 내 로컬 문서 좌표계로 옮긴다. 안 하면 내가 편집 중일 때 상대 커서가 옛 위치로 튄다.
function memoLocalizeCursorPos(m, pos) {
  const OT = window.OTText;
  let p = pos | 0;
  if (m.inflight) p = OT.transformCursor(p, m.inflight, "left");
  for (const b of m.buffer) p = OT.transformCursor(p, b, "left");
  return p;
}

function setMemoCursor(m, cur) {
  if (!cur.clientId) return;
  const existing = m.cursors.get(cur.clientId);
  const color = existing?.color || MEMO_CURSOR_COLORS[m.cursors.size % MEMO_CURSOR_COLORS.length];
  m.cursors.set(cur.clientId, {
    clientId: cur.clientId,
    userId: cur.userId,
    name: cur.name || "익명",
    pos: memoLocalizeCursorPos(m, cur.pos),
    sel: memoLocalizeCursorPos(m, cur.sel ?? cur.pos),
    color,
  });
}

function clearMemoCursors(m) {
  m.cursors.clear();
  m.pane.controller?.setRemoteCursors([]);
}

function sendMemoCursor(m) {
  const controller = m.pane.controller;
  // 서버에 아직 안 간 내 글자가 있으면 미룬다. 커서가 글자보다 먼저 도착하면 상대가 그 글자만큼 두 번
  // 밀어 실제 입력 위치와 다른 곳에 내 커서를 보게 된다. 마지막 ack 때 handleMemoOp 이 다시 부른다.
  if (m.pane.session !== m || !controller || m.inflight !== null || m.buffer.length) return;
  const selection = controller.getSelection();
  const now = Date.now();
  const key = `${selection.anchor}:${selection.head}`;
  if (key === m.lastCursor) return;
  const elapsed = now - m.cursorSentAt;
  if (elapsed < MEMO_CURSOR_THROTTLE) {
    if (m.cursorTimer) clearTimeout(m.cursorTimer);
    m.cursorTimer = setTimeout(() => {
      m.cursorTimer = null;
      sendMemoCursor(m);
    }, MEMO_CURSOR_THROTTLE - elapsed);
    return;
  }
  if (m.cursorTimer) { clearTimeout(m.cursorTimer); m.cursorTimer = null; }
  m.cursorSentAt = now;
  m.lastCursor = key;
  sendSocket({ type: "memo:cursor", roomId: m.roomId, rev: m.serverRev, pos: selection.anchor, sel: selection.head });
}

function renderMemoCursors(m) {
  m.pane.controller?.setRemoteCursors([...m.cursors.values()]);
}

function renderMemoPreview(m = state.memo) {
  if (!m) return;
  if (m === state.memo) scheduleMemoSide();
  m.pane.preview.innerHTML = renderMarkdown(m.pane.controller?.getText() || "", m.folds);
  hydrateLinkImagePreviews(m.pane.preview);
}

// 미리보기의 체크박스를 눌렀을 때 원문에서 해당 항목을 찾아 [ ]↔[x] 로 토글한다.
// index 는 문서 순서상 몇 번째 체크박스인지(코드펜스 안쪽은 세지 않음).
function toggleMemoCheckbox(index) {
  const m = state.memo;
  const controller = m?.pane.controller;
  if (!m || !m.writable || !controller) return;
  const lines = controller.getText().split("\n");
  let fenced = false;
  let count = -1;
  let offset = 0;
  let markAt = -1;
  let nextMark = " ";
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) { fenced = !fenced; offset += lines[i].length + 1; continue; }
    if (fenced) { offset += lines[i].length + 1; continue; }
    const cb = lines[i].match(/^([ \t]*)([-*+])([ \t]+)\[([ xX])\]((?:[ \t][\s\S]*)?)$/);
    if (!cb) { offset += lines[i].length + 1; continue; }
    count++;
    if (count !== index) { offset += lines[i].length + 1; continue; }
    markAt = offset + cb[1].length + cb[2].length + cb[3].length + 1;
    nextMark = cb[4].toLowerCase() === "x" ? " " : "x";
    break;
  }
  if (markAt < 0) return;
  const previewScroll = m.pane.preview.scrollTop;
  controller.replaceRange(markAt, markAt + 1, nextMark);
  m.pane.preview.scrollTop = previewScroll;
}

// 접기/펼치기: 문서 변경이 아니라 미리보기 표시 상태만 바꾼다(m.folds 에 인덱스 저장).
function toggleMemoFold(id) {
  const m = state.memo;
  if (!m) return;
  if (!m.folds) m.folds = new Set();
  if (m.folds.has(id)) m.folds.delete(id);
  else m.folds.add(id);
  const scroll = m.pane.preview.scrollTop;
  renderMemoPreview();
  m.pane.preview.scrollTop = scroll;
}

// 창마다 상태 문구를 기억해 두고, 머리글에는 입력 중인 창의 문구만 보여준다.
function setMemoStatus(text, tone, m = state.memo) {
  if (m) { m.statusText = text; m.statusTone = tone; }
  if (m !== state.memo || !dom.memoStatus) return;
  dom.memoStatus.textContent = text || "";
  dom.memoStatus.className = "memo-status" + (tone ? ` ${tone}` : "");
}

function applyMemoView(view) {
  const v = MEMO_VIEWS.includes(view) ? view : "split";
  const m = state.memo;
  if (m) m.view = v;
  if (memoViewPref !== v) { memoViewPref = v; localStorage.setItem("accordMemoView", v); }
  dom.memoViewSplit?.classList.toggle("active", v === "split");
  dom.memoViewEdit?.classList.toggle("active", v === "edit");
  dom.memoViewPreview?.classList.toggle("active", v === "preview");
  dom.memoViewLive?.classList.toggle("active", v === "live");
  updateMemoToolsEnabled();
  if (!m) return;
  m.pane.body.className = `memo-body view-${v}`;
  m.pane.controller?.setMode(v === "live" ? "live" : "source");
  if (v !== "edit") renderMemoPreview(m);
  renderMemoCursors(m);
}

function ensureMemoEditor(pane) {
  if (pane.controller || !window.AccordMemoEditor) return;
  pane.controller = window.AccordMemoEditor.create({
    parent: pane.editorHost,
    onChange: (newDoc, changes) => { if (pane.session) onMemoInput(pane.session, newDoc, changes); },
    onSelectionChange: () => { if (pane.session) sendMemoCursor(pane.session); },
    onOpenLink: (href) => window.open(href, "_blank", "noopener"),
  });
  pane.controller.setPalette(memoLiveColors);
  applyMemoAutocompletePref();
}

// 메모장 탭 자동완성 켬/꺼짐(설정 > 메모). 기본은 켬.
function applyMemoAutocompletePref() {
  const enabled = localStorage.getItem("accordMemoAutocomplete") !== "0";
  window.AccordMemoEditor?.setAutocomplete?.(enabled);
  if (dom.memoAutocompleteToggle) dom.memoAutocompleteToggle.checked = enabled;
}

function bindMemoEvents() {
  memoPanes = [...document.querySelectorAll(".memo-pane")].map((root, index) => ({
    index,
    root,
    name: root.querySelector(".memo-pane-name"),
    body: root.querySelector(".memo-body"),
    editorHost: root.querySelector(".memo-editor"),
    preview: root.querySelector(".memo-preview"),
    empty: root.querySelector(".memo-pane-empty"),
    controller: null,
    session: null,
  }));
  activeMemoPane = memoPanes[0];
  ensureMemoEditor(memoPanes[0]);
  bindMemoColorSettings();
  applyMemoLiveColors();
  dom.memoAutocompleteToggle?.addEventListener("change", () => {
    localStorage.setItem("accordMemoAutocomplete", dom.memoAutocompleteToggle.checked ? "1" : "0");
    applyMemoAutocompletePref();
  });
  dom.memoViewSplit?.addEventListener("click", () => applyMemoView("split"));
  dom.memoViewEdit?.addEventListener("click", () => applyMemoView("edit"));
  dom.memoViewPreview?.addEventListener("click", () => applyMemoView("preview"));
  dom.memoViewLive?.addEventListener("click", () => applyMemoView("live"));
  // 글꼴 드롭다운 변경 시 모두에게 공유. (옵션 채우기는 openMemoRoom 에서 지연 — MEMO_FONTS TDZ 회피)
  dom.memoFontSelect?.addEventListener("change", () => {
    const m = state.memo;
    if (!m || !m.writable) return;
    // 패밀리를 바꾸면 굵기 선택은 초기화(기본 굵기)한다.
    const key = memoFontExists(dom.memoFontSelect.value) ? dom.memoFontSelect.value : MEMO_FONT_DEFAULT_KEY;
    m.font = key;
    applyMemoFont(key);
    sendSocket({ type: "memo:font", roomId: m.roomId, font: key });
  });
  dom.memoFontWeightSelect?.addEventListener("change", () => {
    const m = state.memo;
    if (!m || !m.writable) return;
    const base = dom.memoFontSelect.value;
    const w = dom.memoFontWeightSelect.value;
    const key = memoFontExists(base) ? (w ? `${base}@${w}` : base) : MEMO_FONT_DEFAULT_KEY;
    m.font = key;
    applyMemoFont(key);
    sendSocket({ type: "memo:font", roomId: m.roomId, font: key });
  });
  dom.memoFontManageButton?.addEventListener("click", openFontManager);
  // 색 버튼: 선택한 텍스트를 {색:#hex}…{/색} 로 감싼다.
  dom.memoPanel?.querySelectorAll("[data-memo-color]").forEach((btn) => {
    btn.addEventListener("click", () => applyMemoColor(btn.dataset.memoColor));
  });
  dom.memoColorPick?.addEventListener("change", () => applyMemoColor(dom.memoColorPick.value));
  // 터치 전용 실행취소·글자 크기 버튼(Ctrl+Z·Ctrl+휠을 못 쓰는 폰·태블릿). pointerdown 을 막아 편집기 포커스(키보드)를 유지한다.
  const memoTouchActions = {
    memoUndo: () => state.memo?.pane.controller?.undo(),
    memoRedo: () => state.memo?.pane.controller?.redo(),
    memoFontDown: () => applyMemoFontSize(memoFontSize - 1),
    memoFontUp: () => applyMemoFontSize(memoFontSize + 1),
  };
  for (const [id, run] of Object.entries(memoTouchActions)) {
    const btn = document.querySelector(`#${id}`);
    btn?.addEventListener("pointerdown", (e) => e.preventDefault());
    btn?.addEventListener("click", run);
  }
  // 미리보기 체크박스·접기 버튼 클릭 처리.
  const handleMemoRenderedClick = (event) => {
    const check = event.target?.closest?.("input.md-check");
    if (check) {
      event.preventDefault(); // 실제 체크 상태는 문서 재렌더로만 반영(원문이 곧 진실)
      const idx = Number(check.dataset.cb);
      if (Number.isInteger(idx)) toggleMemoCheckbox(idx);
      return true;
    }
    const fold = event.target?.closest?.(".md-fold");
    if (fold) {
      const id = Number(fold.dataset.fold);
      if (Number.isInteger(id)) toggleMemoFold(id);
      return true;
    }
    return false;
  };
  const handleMemoRenderedFoldKey = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const fold = event.target?.closest?.(".md-fold");
    if (!fold) return;
    event.preventDefault();
    const id = Number(fold.dataset.fold);
    if (Number.isInteger(id)) toggleMemoFold(id);
  };
  for (const pane of memoPanes) {
    // 눌린 창을 먼저 활성화해야 체크박스·색 도구가 그 창의 메모에 적용된다.
    const activate = () => { if (activeMemoPane !== pane) setActiveMemoPane(pane); };
    pane.root.addEventListener("pointerdown", activate, true);
    pane.root.addEventListener("focusin", activate);
    pane.preview.addEventListener("click", handleMemoRenderedClick);
    pane.preview.addEventListener("keydown", handleMemoRenderedFoldKey);
    // Ctrl(⌘)+휠 로 글자 크기 조절 — 편집기/미리보기 어느 쪽 위에서든 동작.
    pane.body.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      applyMemoFontSize(memoFontSize + (event.deltaY < 0 ? 1 : -1));
    }, { passive: false });
  }
  const toggleMemoSplit = () => {
    if (memoPanes[1].root.hidden) openMemoSplit();
    else closeMemoSplit();
    renderMemoTabs();
    renderRooms();
  };
  dom.memoSplitButton?.addEventListener("click", toggleMemoSplit);
  dom.memoSplitClose?.addEventListener("click", toggleMemoSplit);
  // 탭 클릭 = 전환, × = 닫기, 휠클릭 = 닫기(브라우저 탭과 동일한 관례).
  dom.memoTabs?.addEventListener("click", (event) => {
    const close = event.target?.closest?.("[data-memo-tab-close]");
    if (close) { event.stopPropagation(); closeMemoTab(close.dataset.memoTabClose); return; }
    const tab = event.target?.closest?.("[data-memo-tab-room]");
    if (tab) openMemoRoom(tab.dataset.memoTabRoom);
  });
  dom.memoTabs?.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const tab = event.target?.closest?.("[data-memo-tab-room]");
    if (tab) { event.preventDefault(); closeMemoTab(tab.dataset.memoTabRoom); }
  });
  // Ctrl(+Shift)+Tab: 메모 패널이 열려 있을 때만, CM6 키맵보다 먼저 가로챈다(capture).
  document.addEventListener("keydown", (event) => {
    if (!event.ctrlKey || event.key !== "Tab") return;
    if (!document.body.classList.contains("memo-open") || state.memoTabs.length < 2) return;
    event.preventDefault();
    cycleMemoTab(event.shiftKey ? -1 : 1);
  }, true);
  window.addEventListener("pagehide", () => memoSessions().forEach(saveMemoPos)); // 메모방을 연 채로 앱을 닫아도 위치가 남게
  // 안드로이드 앱은 최근 앱에서 밀어 끄면 pagehide 가 안 오는 일이 많아 숨겨질 때도 저장한다.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") memoSessions().forEach(saveMemoPos); });
}
