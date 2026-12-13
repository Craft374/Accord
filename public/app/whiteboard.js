// ===== 화이트보드 방 (내부 타입은 예전 이름 "table") =====
// 무한 캔버스에 파일 카드·메모지·화살표를 올려 같이 보는 공유 작업대. 위치·크기·내용이 모두에게 동기화된다.
// 좌표는 원점(0,0)이 처음 화면 가운데인 월드 좌표이고, 화면에는 translate(pan)·scale(zoom) 으로 옮겨 그린다.
const TABLE_ZOOM_MIN = 0.1;
const TABLE_ZOOM_MAX = 4;
const TABLE_SEND_THROTTLE = 60;
const TABLE_CARD_WIDTH = 480;
const TABLE_CARD_MIN = 80;
const TABLE_HEAD_HEIGHT = 32;
const TABLE_GRID = 28;
const TABLE_ARROW_GAP = 6; // 카드 테두리와 화살표 끝 사이 여백
const TABLE_ANCHORS = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]]; // 화살표 연결점: 왼위부터 시계 방향, 꼭짓점·변 가운데
const TABLE_SNAP = 20; // 화면 px — 카드 둘레 이만큼 안이면 가장 가까운 연결점에 붙는다
// 파일 카드 미리보기 종류(올린 파일 주소의 확장자로 고른다). 영상·소리는 서버 INLINE_SAFE_UPLOAD_EXT 와 맞춘다.
const TABLE_VIDEO_RE = /\.(mp4|webm|mov)$/i;
const TABLE_AUDIO_RE = /\.(mp3|wav|ogg|m4a)$/i;
const TABLE_TEXT_RE = /\.(txt|md|markdown|csv|tsv|json|jsonl|ya?ml|xml|html?|css|jsx?|tsx?|py|java|c|cc|cpp|h|hpp|go|rs|rb|php|sh|sql|log|ini|toml|cfg|conf)$/i;
const TABLE_TEXT_PREVIEW = 200000; // 글 파일은 앞부분(바이트)만 받아 보여 준다
const TABLE_PDF_RENDER_DELAY = 120;
const TABLE_PDF_MAX_SCALE = 4;
const TABLE_NOTE_COLORS = ["노랑", "분홍", "초록", "하늘", "보라"]; // 실제 색은 CSS(.table-note[data-color]) — 라이트/다크 따로
const TABLE_NOTE_SIZES = [12, 14, 16, 20, 24, 32, 48, 64];
const TABLE_THEME_KEY = "accordWhiteboardDark";
let tablePdfLibPromise = null;

function setTableStatus(text, tone) {
  if (!dom.tableStatus) return;
  dom.tableStatus.textContent = text || "";
  dom.tableStatus.className = "memo-status" + (tone ? ` ${tone}` : "");
}

// 화면 px(clientX) 대비 보드 안쪽 CSS px 비율. 화면 설정의 UI 배율(.app 의 CSS zoom)을 실측으로 반영한다.
function tableViewRatio() {
  return dom.tableScroll.getBoundingClientRect().width / dom.tableScroll.offsetWidth || 1;
}

// 마우스 이동량(화면 px) → 월드 이동량 비율. PDF 선명도 계산에도 쓴다.
function tableScreenScale(t) {
  return t.zoom * tableViewRatio();
}

// 화면 좌표 → 보드 안쪽 CSS px. 좌표 변환은 전부 이 함수와 tableWorldPoint 를 거친다.
function tableLocalPoint(clientX, clientY) {
  const r = dom.tableScroll.getBoundingClientRect();
  const k = tableViewRatio();
  return { x: (clientX - r.left) / k, y: (clientY - r.top) / k };
}

function tableWorldPoint(t, clientX, clientY) {
  const p = tableLocalPoint(clientX, clientY);
  return { x: (p.x - t.panX) / t.zoom, y: (p.y - t.panY) / t.zoom };
}

function tableViewCenter(t) {
  return {
    x: (dom.tableScroll.offsetWidth / 2 - t.panX) / t.zoom,
    y: (dom.tableScroll.offsetHeight / 2 - t.panY) / t.zoom,
  };
}

function applyTableView(t) {
  dom.tableStage.style.transform = `translate(${t.panX}px, ${t.panY}px) scale(${t.zoom})`;
  dom.tableStage.style.setProperty("--table-zoom", t.zoom); // 다른 사람 마우스는 확대해도 같은 크기로
  const grid = TABLE_GRID * t.zoom;
  dom.tableScroll.style.backgroundSize = `${grid}px ${grid}px`;
  dom.tableScroll.style.backgroundPosition = `${t.panX}px ${t.panY}px`;
  dom.tableZoomLabel.textContent = `${Math.round(t.zoom * 100)}%`;
}

function rerenderTablePdfs(t) {
  for (const card of t.cards.values()) if (card.item.kind === "pdf") scheduleTablePdfRender(card);
}

// (lx, ly)(보드 안쪽 CSS px, 기본은 화면 가운데) 아래의 월드 점이 제자리에 있도록 확대한다.
function zoomTable(t, zoom, lx = dom.tableScroll.offsetWidth / 2, ly = dom.tableScroll.offsetHeight / 2) {
  const next = Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, zoom));
  t.panX = lx - (lx - t.panX) * (next / t.zoom);
  t.panY = ly - (ly - t.panY) * (next / t.zoom);
  t.zoom = next;
  applyTableView(t);
  rerenderTablePdfs(t);
}

// 올려 둔 것 전체가 화면 가운데에 오게 맞춘다(100% 이하로만). 비어 있으면 원점이 가운데.
function centerTableView(t) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { item } of t.cards.values()) {
    if (item.kind === "arrow") continue;
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + item.w);
    maxY = Math.max(maxY, item.y + item.h);
  }
  const vw = dom.tableScroll.offsetWidth;
  const vh = dom.tableScroll.offsetHeight;
  const empty = !Number.isFinite(minX);
  const fit = empty ? 1 : Math.min(1, (vw - 80) / (maxX - minX), (vh - 80) / (maxY - minY));
  t.zoom = Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, fit));
  t.panX = vw / 2 - (empty ? 0 : (minX + maxX) / 2) * t.zoom;
  t.panY = vh / 2 - (empty ? 0 : (minY + maxY) / 2) * t.zoom;
  applyTableView(t);
  rerenderTablePdfs(t);
}

// 보드 배경은 기본 흰색. 다크 모드는 내 화면에만 적용된다(동기화 안 함).
function applyTableTheme() {
  const dark = localStorage.getItem(TABLE_THEME_KEY) === "1";
  dom.tablePanel?.classList.toggle("wb-dark", dark);
  if (!dom.tableThemeButton) return;
  dom.tableThemeButton.textContent = dark ? "☀️" : "🌙";
  dom.tableThemeButton.title = dark ? "라이트 모드" : "다크 모드";
  dom.tableThemeButton.setAttribute("aria-label", dom.tableThemeButton.title);
}

function setTableTool(t, tool) {
  t.tool = tool;
  if (tool !== "arrow") showTableSnap(t, null);
  dom.tableArrowButton.classList.toggle("active", tool === "arrow");
  dom.tableScroll.classList.toggle("arrow-tool", tool === "arrow");
}

function selectTableItem(t, itemId) {
  if (t.selected === itemId) return;
  t.cards.get(t.selected)?.el.classList.remove("selected");
  t.selected = itemId;
  t.cards.get(itemId)?.el.classList.add("selected");
  updateTableDeleteButton(t);
}

// 터치 기기는 화이트보드에서 화살표를 지울 방법이 없다(× 버튼이 없고 Delete 키뿐) — 고른 화살표용 지우기 버튼.
function isTableTouch() {
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

function updateTableDeleteButton(t) {
  const button = document.getElementById("tableDeleteButton");
  if (button) button.hidden = !t.writable || t.cards.get(t.selected)?.item.kind !== "arrow" || !isTableTouch();
}

function openTableRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.table?.roomId === roomId) {
    document.body.classList.add("table-open");
    return;
  }
  closeTableView();
  state.table = {
    roomId,
    channelId: found.channel.id,
    name: found.room.name,
    writable: canWriteRoom(found.channel, found.room),
    zoom: 1,
    panX: 0,
    panY: 0,
    tool: "select",
    selected: "",
    noteOffset: 0,
    cards: new Map(), // itemId -> { el, item, ... } (파일 카드·메모지·화살표 공통)
    pdfs: new Map(), // url -> Promise<PDFDocumentProxy>
    drag: null,
    pan: null,
    arrowDraft: null,
    cursors: new Map(), // clientId -> 다른 사람 마우스 요소
    cursorSentAt: 0,
  };
  document.body.classList.add("table-open");
  dom.tableScroll.focus({ preventScroll: true });
  dom.tableStage.replaceChildren();
  applyTableTheme();
  centerTableView(state.table);
  setTableTool(state.table, "select");
  updateTableHeader(found.channel);
  setTableStatus("불러오는 중…", "muted");
  sendSocket({ type: "table:open", roomId });
  renderRooms();
}

function updateTableHeader(channel) {
  const t = state.table;
  dom.tableRoomName.textContent = t.name;
  markRoomNameClickable(dom.tableRoomName, channel);
  dom.tableAddButton.hidden = !t.writable || !canAttachCh(channel);
  dom.tableNoteButton.hidden = !t.writable;
  dom.tableArrowButton.hidden = !t.writable;
  if (!t.writable) setTableTool(t, "select");
  updateTableDeleteButton(t);
}

function closeTableView() {
  const t = state.table;
  if (!t) return;
  sendSocket({ type: "table:close" });
  state.table = null;
  exitFocusMode();
  for (const card of t.cards.values()) {
    clearTimeout(card.renderTimer);
  }
  for (const pdf of t.pdfs.values()) pdf.then((doc) => doc.destroy()).catch(() => {});
  dom.tableStage.replaceChildren();
  dom.tableScroll.classList.remove("arrow-tool");
  document.body.classList.remove("table-open");
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 화이트보드가 사라졌거나 이름·권한이 바뀌었는지 확인.
function verifyActiveTable() {
  const t = state.table;
  if (!t) return;
  const found = findRoomInChannels(t.roomId);
  if (!found || found.room.type !== "table") { closeTableView(); return; }
  t.name = found.room.name;
  t.channelId = found.channel.id;
  t.writable = canWriteRoom(found.channel, found.room);
  updateTableHeader(found.channel);
  for (const card of t.cards.values()) renderTableCardControls(card);
}

function handleTableSocketMessage(message) {
  const t = state.table;
  if (!t || t.roomId !== message.roomId) return;
  if (message.type === "table:state") {
    // 처음 열 때, 또는 서버가 내 메모지 op 를 받지 못해 되돌릴 때 온다 — 카드를 전부 새로 만든다.
    for (const card of t.cards.values()) clearTimeout(card.renderTimer);
    t.cards.clear();
    t.selected = "";
    updateTableDeleteButton(t);
    t.drag = null;
    t.cursors.clear();
    dom.tableStage.replaceChildren();
    for (const item of message.items || []) upsertTableCard(item);
    placeTableArrows(t); // 화살표가 붙은 카드보다 먼저 왔을 수 있다
    if (!t.loaded) centerTableView(t);
    t.loaded = true;
    setTableStatus(t.cards.size ? "" : isTableTouch() ? "메모지·파일 올리기 버튼으로 추가하세요" : "빈 곳을 더블클릭해 메모지를 붙이거나, 파일을 끌어다 놓거나 붙여넣으세요", "muted");
  } else if (message.type === "table:item") {
    const fresh = !t.cards.has(message.item.id);
    const mineEcho = message.by === state.clientId && t.cards.get(message.item.id);
    if (mineEcho?.unacked) mineEcho.unacked -= 1;
    upsertTableCard(message.item);
    setTableStatus("");
    // 내가 방금 붙인 메모지는 바로 쓴다. 채팅 등 다른 입력칸에서 쓰는 중이면 포커스를 뺏지 않는다.
    const card = t.cards.get(message.item.id);
    if (fresh && card.text && message.by === state.clientId && !document.activeElement?.closest("input, textarea, select, [contenteditable]")) {
      selectTableItem(t, card.item.id);
      editTableNote(card);
    }
  } else if (message.type === "table:cursor") {
    showTableCursor(t, message);
  } else if (message.type === "table:text") {
    const card = t.cards.get(message.itemId);
    if (card?.text) applyTableNoteText(card, message);
  } else if (message.type === "table:remove") {
    const card = t.cards.get(message.itemId);
    if (!card) return;
    clearTimeout(card.renderTimer);
    card.el.remove();
    t.cards.delete(message.itemId);
    if (t.selected === message.itemId) t.selected = "";
    updateTableDeleteButton(t);
  }
}

function upsertTableCard(item) {
  const t = state.table;
  let card = t.cards.get(item.id);
  const previous = card?.item;
  if (!card) {
    card = buildTableCard(item);
    t.cards.set(item.id, card);
    dom.tableStage.append(card.el);
  }
  // 끌고 있는 카드·화살표는 서버 메아리보다 내 손이 최신이다. 손을 뗀 뒤에도 끌면서 보낸 위치의 메아리가 늦게 오므로
  // 그게 다 돌아올 때까지 내 위치를 둔다 — 안 그러면 놓은 자리에서 잠깐 뒤로 튀었다 돌아온다.
  // 메아리가 안 오는 경우(서버가 버림)에 갇히지 않게 2초가 지나면 서버 값을 받는다. 메모지 글은 table:text(OT)로만 바뀐다.
  const mine = t.drag?.card === card || (card.unacked > 0 && Date.now() - card.sentAt < 2000);
  const held = !mine ? null : item.kind === "arrow" ? { from: previous.from, to: previous.to, bend: previous.bend } : { x: previous.x, y: previous.y, w: previous.w, h: previous.h };
  card.item = { ...item, ...held, ...(previous && card.text ? { text: card.text.value } : null) };
  placeTableCard(card);
  // 누가 원문을 고쳐 새 파일로 바뀜 — 다시 받아 그린다. 내가 저장한 판이거나 내가 고치는 중이면 그대로 둔다.
  if (previous && card.open && previous.url !== item.url) {
    card.open.href = `${serverUrl}${item.url}`;
    const editing = card.rawEl && card.rawEl.value !== card.docText;
    if (card.savedUrl !== item.url && !editing) loadTableDoc(card);
  }
  if (item.kind === "pdf" && (!previous || previous.page !== item.page || previous.w !== item.w)) scheduleTablePdfRender(card);
}

function placeTableCard(card) {
  if (card.item.kind === "arrow") {
    placeTableArrow(card);
    return;
  }
  const { x, y, w, h, z } = card.item;
  card.el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${z || 0}`;
  if (card.text) renderTableNote(card);
  if (state.table) placeTableArrows(state.table, card.item.id);
}

// itemId 를 주면 그 카드에 붙은 화살표만 다시 그린다.
function placeTableArrows(t, itemId) {
  for (const card of t.cards.values()) {
    const { kind, from, to } = card.item;
    if (kind === "arrow" && (!itemId || from?.id === itemId || to?.id === itemId)) placeTableArrow(card);
  }
}

// 카드의 연결점 a(TABLE_ANCHORS 번호)를 월드 좌표로. gap 만큼 카드 바깥으로 띄운다.
function tableAnchorPoint(item, a, gap = 0) {
  const [fx, fy] = TABLE_ANCHORS[a];
  return { x: item.x + item.w * fx + Math.sign(fx - 0.5) * gap, y: item.y + item.h * fy + Math.sign(fy - 0.5) * gap };
}

// 끝점 둘을 월드 좌표로. 연결점에 붙은 쪽은 그 점, 연결점 없이 카드에 붙은 쪽(예전 화살표)은
// 카드 가운데에서 상대 쪽으로 그은 선이 테두리와 만나는 점.
function tableArrowPoints(t, arrow) {
  const resolve = (end) => {
    if (!end) return null;
    if (!end.id) return { x: end.x, y: end.y, rect: null };
    const target = t.cards.get(end.id)?.item;
    if (!target || target.kind === "arrow") return null;
    if (Number.isInteger(end.a)) return { ...tableAnchorPoint(target, end.a, TABLE_ARROW_GAP), rect: null };
    return { x: target.x + target.w / 2, y: target.y + target.h / 2, rect: target };
  };
  const a = resolve(arrow.from);
  const b = resolve(arrow.to);
  if (!a || !b) return null;
  const clip = (p, toward) => {
    if (!p.rect) return p;
    const dx = toward.x - p.x;
    const dy = toward.y - p.y;
    const s = Math.min((p.rect.w / 2 + TABLE_ARROW_GAP) / Math.abs(dx), (p.rect.h / 2 + TABLE_ARROW_GAP) / Math.abs(dy));
    return s < 1 ? { x: p.x + dx * s, y: p.y + dy * s } : p;
  };
  return [clip(a, b), clip(b, a)];
}

function placeTableArrow(card) {
  const points = state.table && tableArrowPoints(state.table, card.item);
  if (!points) {
    card.el.style.display = "none";
    return;
  }
  const [p, q] = points;
  // 휜 화살표는 2차 곡선 — 조절점 c 를 가운데에서 bend 의 두 배만큼 옮기면 곡선 가운데가 정확히 bend 만큼 비켜 지나간다.
  const { bend } = card.item;
  const c = { x: (p.x + q.x) / 2 + 2 * (bend?.x || 0), y: (p.y + q.y) / 2 + 2 * (bend?.y || 0) };
  const pad = 16;
  const left = Math.min(p.x, q.x, c.x) - pad;
  const top = Math.min(p.y, q.y, c.y) - pad;
  card.el.style.cssText = `left:${left}px;top:${top}px;width:${Math.max(p.x, q.x, c.x) - left + pad}px;height:${Math.max(p.y, q.y, c.y) - top + pad}px;z-index:${card.item.z || 0}`;
  const x1 = p.x - left, y1 = p.y - top, x2 = q.x - left, y2 = q.y - top, cx = c.x - left, cy = c.y - top;
  const angle = Math.atan2(y2 - cy, x2 - cx); // 화살촉은 끝에서의 곡선 방향
  const wing = (a) => `${x2 - 13 * Math.cos(angle + a)} ${y2 - 13 * Math.sin(angle + a)}`;
  const line = bend ? `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}` : `M${x1} ${y1}L${x2} ${y2}`;
  card.hit.setAttribute("d", line);
  card.line.setAttribute("d", `${line}M${wing(0.5)}L${x2} ${y2}L${wing(-0.5)}`);
  card.ends.from.setAttribute("cx", x1);
  card.ends.from.setAttribute("cy", y1);
  card.ends.to.setAttribute("cx", x2);
  card.ends.to.setAttribute("cy", y2);
}

function buildTableArrow(item) {
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.classList.add("table-arrow");
  svg.dataset.tableItem = item.id;
  const hit = document.createElementNS(svgNs, "path");
  hit.classList.add("table-arrow-hit");
  const line = document.createElementNS(svgNs, "path");
  line.classList.add("table-arrow-line");
  // 고른 화살표의 두 끝 손잡이 — 끌어서 다른 곳에 다시 붙인다.
  const ends = {};
  for (const end of ["from", "to"]) {
    ends[end] = document.createElementNS(svgNs, "circle");
    ends[end].classList.add("table-arrow-end");
    ends[end].dataset.arrowEnd = end;
    ends[end].setAttribute("r", "6");
  }
  svg.append(hit, line, ends.from, ends.to);
  return { el: svg, item, hit, line, ends };
}

function buildTableNote(item) {
  const cardEl = el("div", "table-card table-note");
  cardEl.dataset.tableItem = item.id;
  const tools = el("div", "table-note-tools");
  TABLE_NOTE_COLORS.forEach((label, index) => {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "table-note-swatch";
    swatch.dataset.noteColor = String(index);
    swatch.title = label;
    swatch.setAttribute("aria-label", `${label}색`);
    tools.append(swatch);
  });
  const size = document.createElement("select");
  size.className = "table-note-size";
  size.title = "글자 크기";
  size.setAttribute("aria-label", "글자 크기");
  for (const n of TABLE_NOTE_SIZES) size.append(new Option(String(n), String(n)));
  const remove = document.createElement("button");
  remove.type = "button";
  remove.dataset.tableRemove = item.id;
  remove.title = "메모지 지우기";
  remove.setAttribute("aria-label", "메모지 지우기");
  remove.textContent = "×";
  tools.append(el("span", "table-note-sep"), size, remove);
  const text = document.createElement("textarea");
  text.className = "table-note-text";
  text.readOnly = true;
  text.spellcheck = false;
  text.maxLength = 4000; // 서버 TABLE_NOTE_TEXT_MAX 와 같게
  text.value = item.text || "";
  // 쓰지 않을 때 보이는 마크다운 화면(쓰는 동안은 textarea 원문). 링크가 앱 창을 옮기지 않게 눌리지 않는다.
  const view = el("div", "table-note-view markdown-body");
  // base = 서버가 확인한 글, rev = 그 글의 OT 번호, inflight = 보내고 확인을 기다리는 op(한 번에 하나)
  const card = { el: cardEl, item, tools, text, view, size, remove, resize: el("div", "table-card-resize"), renderTimer: 0, base: text.value, rev: item.rev || 0, inflight: null, composing: false, queue: [] };
  cardEl.append(tools, text, view, card.resize);
  renderTableCardControls(card);
  renderTableNoteView(card);
  return card;
}

function renderTableNoteView(card) {
  card.view.innerHTML = card.text.value ? renderMarkdown(card.text.value) : ""; // 이스케이프 후 변환하는 안전한 렌더러
}

function renderTableNote(card) {
  const { item, text, size } = card;
  card.el.dataset.color = String(item.color || 0);
  text.style.fontSize = `${item.size || 16}px`;
  card.view.style.fontSize = text.style.fontSize;
  size.value = String(item.size || 16);
  fitTableNoteText(card);
}

function editTableNote(card) {
  if (!state.table?.writable || !card.text.readOnly) return;
  card.text.readOnly = false;
  fitTableNoteText(card);
  card.text.focus({ preventScroll: true }); // 보드(overflow:hidden)가 저절로 스크롤되지 않게
  card.text.setSelectionRange(card.text.value.length, card.text.value.length);
  if (isTableTouch()) revealTableNoteAfterKeyboard(card);
}

// 터치: 화면 키보드가 올라오면 보드가 줄어 아래쪽 메모지가 가려진다(보드는 overflow:hidden 이라 따라가지 않는다).
// 키보드가 다 올라온 뒤 한 번, 쓰는 칸 아래 끝(커서 자리)이 보이게 보드를 옮긴다. 이미 열려 있으면 resize 가 없어 시간으로.
function revealTableNoteAfterKeyboard(card) {
  const t = state.table;
  const reveal = () => {
    if (state.table !== t || document.activeElement !== card.text) return;
    const box = dom.tableScroll.getBoundingClientRect();
    const r = card.text.getBoundingClientRect();
    let dy = 0;
    if (r.bottom > box.bottom - 12) dy = box.bottom - 12 - r.bottom;
    else if (r.top < box.top + 12) dy = box.top + 12 - r.top;
    if (!dy) return;
    t.panY += dy / tableViewRatio();
    applyTableView(t);
  };
  let timer = setTimeout(reveal, 400);
  window.visualViewport?.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(reveal, 100); }, { once: true });
}

// 쓰는 칸을 글 높이만큼만 — 그 아래 빈 곳은 눌러서 바로 끌 수 있게 남긴다(메모지보다 길면 칸 안에서 스크롤).
function fitTableNoteText(card) {
  if (card.text.readOnly) return;
  card.text.style.height = "auto";
  card.text.style.height = `${card.text.scrollHeight}px`;
}

// 메모지 동시 입력 — 메모장과 같은 OT. 확인을 기다리는 동안 더 친 글은 따로 쌓지 않고,
// 확인(ack)이 오면 textarea 값과 base 를 비교해 한 번에 보낸다(ot-text.js 에 compose 가 없어서).
function flushTableNoteText(card) {
  const t = state.table;
  card.item.text = card.text.value;
  if (card.inflight || !t?.writable) return;
  const op = window.OTText.fromDiff(card.base, card.text.value);
  if (!op.length) return;
  card.inflight = op;
  sendSocket({ type: "table:text", roomId: t.roomId, itemId: card.item.id, rev: card.rev, ops: op });
}

// 남의 op r 을 내 미확정 op(inflight)와 아직 안 보낸 글 뒤로 옮긴다. 옆 쪽 규칙은 메모장 handleMemoOp 과 같다.
// 돌려주는 op 는 지금 textarea 값(value)에 적용할 것.
function rebaseTableNoteText(OT, base, inflight, value, r) {
  const pending = OT.fromDiff(inflight ? OT.apply(base, inflight) : base, value);
  const next = { base: OT.apply(base, r), inflight };
  if (inflight) {
    next.inflight = OT.transform(inflight, r, "right");
    r = OT.transform(r, inflight, "left");
  }
  next.op = OT.transform(r, pending, "left");
  next.value = OT.apply(value, next.op);
  return next;
}

function applyTableNoteText(card, message) {
  // 한글 조합 중에 값을 바꾸면 조합이 깨지므로 끝날 때까지 미뤄 둔다(compositionend 에서 처리).
  if (card.composing) {
    card.queue.push(message);
    return;
  }
  const OT = window.OTText;
  card.rev = message.rev;
  if (message.by === state.clientId) {
    card.base = OT.apply(card.base, message.ops);
    card.inflight = null;
    flushTableNoteText(card); // 기다리는 동안 더 친 글
    return;
  }
  const { text } = card;
  const { selectionStart, selectionEnd } = text;
  const next = rebaseTableNoteText(OT, card.base, card.inflight, text.value, message.ops);
  card.base = next.base;
  card.inflight = next.inflight;
  // ponytail: 값을 통째로 바꿔서 남이 쓴 뒤에는 내 실행 취소(Ctrl+Z) 기록이 끊긴다.
  text.value = next.value;
  card.item.text = next.value;
  renderTableNoteView(card);
  fitTableNoteText(card);
  if (document.activeElement === text) {
    text.setSelectionRange(OT.transformCursor(selectionStart, next.op, "left"), OT.transformCursor(selectionEnd, next.op, "left"));
  }
}

// 다른 사람 마우스 — 보드 좌표에 두어 화면을 옮기거나 확대해도 제자리에 있다. 색은 접속(clientId)마다 고정.
function showTableCursor(t, message) {
  let cur = t.cursors.get(message.clientId);
  if (message.leave) {
    cur?.remove();
    t.cursors.delete(message.clientId);
    return;
  }
  if (!cur) {
    cur = el("div", "table-cursor");
    let hash = 0;
    for (const ch of message.clientId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    cur.style.setProperty("--cursor-color", `hsl(${hash % 360} 75% 50%)`);
    cur.append(el("span", "table-cursor-name"));
    t.cursors.set(message.clientId, cur);
    dom.tableStage.append(cur);
  }
  cur.lastChild.textContent = message.name || "게스트";
  cur.style.left = `${message.x}px`;
  cur.style.top = `${message.y}px`;
}

function addTableNote(t, at, fields) {
  sendSocket({ ...fields, type: "table:add", roomId: t.roomId, kind: "note", x: Math.round(at.x - 100), y: Math.round(at.y - 100) });
}

function buildTableCard(item) {
  if (item.kind === "arrow") return buildTableArrow(item);
  if (item.kind === "note") return buildTableNote(item);
  const cardEl = el("div", "table-card");
  cardEl.dataset.tableItem = item.id;
  const head = el("div", "table-card-head");
  head.append(el("span", "table-card-name", item.name));
  const card = { el: cardEl, item, pageLabel: null, pageCount: 0, renderTimer: 0, renderId: 0, task: null };
  if (item.kind === "pdf") {
    const pager = el("div", "table-card-pager");
    const button = (text, label, step) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.setAttribute("aria-label", label);
      b.dataset.tablePage = String(step);
      return b;
    };
    card.pageLabel = el("span", "", "");
    pager.append(button("‹", "이전 쪽", -1), card.pageLabel, button("›", "다음 쪽", 1));
    head.append(pager);
  }
  const open = document.createElement("a");
  open.href = `${serverUrl}${item.url}`;
  open.target = "_blank";
  open.rel = "noopener";
  open.download = item.name;
  open.title = "내려받기";
  open.textContent = "↓";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.dataset.tableRemove = item.id;
  remove.title = "화이트보드에서 내리기";
  remove.setAttribute("aria-label", "화이트보드에서 내리기");
  remove.textContent = "×";
  // md·html 은 보기 ↔ 원문(고치기)을 오간다. md 원문에서는 바로 메모방으로 만들 수 있다.
  const headButton = (text, title, key) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "table-card-text-button";
    b.textContent = text;
    b.title = title;
    b.dataset[key] = item.id;
    return b;
  };
  if (item.kind === "file" && /\.(md|markdown|html?)$/i.test(item.url)) {
    if (/\.(md|markdown)$/i.test(item.url)) card.memoButton = headButton("메모방으로", "이 내용으로 메모방 만들기", "tableMemo");
    card.rawButton = headButton("원문", "원문 ↔ 보기", "tableRaw");
  }
  head.append(...[card.memoButton, card.rawButton].filter(Boolean), open, remove);
  card.open = open;
  // 일반 파일도 영상·소리는 바로 재생하고, 글 파일은 내용을 보여 준다. 나머지는 이름만.
  const media = item.kind === "file" && (TABLE_VIDEO_RE.test(item.url) ? "video" : TABLE_AUDIO_RE.test(item.url) ? "audio" : "");
  const doc = item.kind === "file" && !media && TABLE_TEXT_RE.test(item.url);
  const plain = item.kind === "file" && !media && !doc;
  const body = el("div", `table-card-body${plain ? " file" : ""}${media ? ` ${media}` : ""}`, item.kind === "image" || media ? "" : item.kind === "pdf" || doc ? "불러오는 중…" : item.name);
  if (item.kind === "image" || media) {
    const view = document.createElement(media || "img");
    view.src = `${serverUrl}${item.url}`;
    if (media) {
      view.controls = true;
      view.preload = "metadata";
    } else {
      view.alt = item.name;
      view.draggable = false;
    }
    body.append(view);
  }
  card.body = body;
  if (doc) loadTableDoc(card);
  card.remove = remove;
  card.resize = el("div", "table-card-resize");
  cardEl.append(head, body, card.resize);
  renderTableCardControls(card);
  return card;
}

// 글 파일 미리보기 — 앞부분만 받아 md 는 메모장과 같은 렌더러로, 나머지는 글 그대로 보여 준다.
// 앞부분만 받았으면(docCut) 원문을 고치거나 메모방으로 옮기지 못하게 한다 — 저장하면 뒤가 잘려 나간다.
async function loadTableDoc(card) {
  const { url } = card.item;
  try {
    const res = await fetch(`${serverUrl}${url}`, { headers: { range: `bytes=0-${TABLE_TEXT_PREVIEW - 1}` } });
    if (!res.ok) throw new Error(String(res.status));
    const text = await res.text();
    if (card.item.url !== url) return; // 그사이 새 판으로 바뀜
    // 전체 크기를 못 읽으면(NaN) 잘린 것으로 본다 — 고쳐 저장하면 뒤가 날아가므로 모르면 읽기만.
    card.docCut = res.status === 206 ? !(Number(res.headers.get("content-range")?.split("/")[1]) <= TABLE_TEXT_PREVIEW) : text.length > TABLE_TEXT_PREVIEW;
    card.docText = text.slice(0, TABLE_TEXT_PREVIEW);
    renderTableDoc(card);
  } catch {
    card.body.textContent = "미리보기를 불러오지 못했습니다.";
  }
}

// 원문을 고칠 수 있나: 쓰기 + 파일 올리기 권한(고친 글은 새 파일로 올라간다) + 파일 전체를 받았을 때.
function tableDocEditable(card) {
  return Boolean(state.table?.writable) && !dom.tableAddButton.hidden && !card.docCut;
}

function renderTableDoc(card) {
  const { body, item } = card;
  const text = card.docText;
  card.rawEl = null;
  if (card.rawButton) card.rawButton.textContent = card.raw ? "보기" : "원문";
  if (card.memoButton) {
    const channel = state.channels.find((c) => c.id === state.table?.channelId);
    card.memoButton.hidden = !card.raw || !canManageRooms(channel);
    card.memoButton.disabled = Boolean(card.docCut);
    card.memoButton.title = card.docCut ? "파일이 너무 커서 메모방으로 만들 수 없습니다" : "이 내용으로 메모방 만들기";
  }
  if (card.raw) {
    // 원문 — 고치고 칸을 벗어나면(change) 새 파일로 저장한다.
    const area = document.createElement("textarea");
    area.className = "table-doc-raw";
    area.spellcheck = false;
    area.value = text;
    area.readOnly = !tableDocEditable(card);
    if (card.docCut) area.title = "파일이 커서 앞부분만 보여 줍니다(고칠 수 없음)";
    body.className = "table-card-body doc raw";
    body.replaceChildren(area);
    card.rawEl = area;
  } else if (/\.html?$/i.test(item.url)) {
    // 올린 HTML 은 격리된 iframe 에 그린다. sandbox 는 srcdoc·append 전에 걸어야 적용된다.
    // 스크립트·폼·팝업이 다 막히고 출처도 분리된다 — allow-same-origin 은 절대 넣지 않는다(로그인 토큰 노출).
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "");
    frame.title = item.name;
    frame.srcdoc = text;
    body.className = "table-card-body html";
    body.replaceChildren(frame);
  } else if (/\.(md|markdown)$/i.test(item.url)) {
    body.className = "table-card-body doc markdown-body";
    body.innerHTML = renderMarkdown(text); // 이스케이프 후 변환하는 안전한 렌더러
  } else {
    body.className = "table-card-body doc";
    body.replaceChildren(el("pre", "", text));
  }
}

// 고친 원문을 같은 이름의 새 파일로 올리고 카드가 그 파일을 가리키게 한다(table:file).
async function saveTableDoc(card) {
  const t = state.table;
  const { item } = card;
  try {
    setTableStatus(`${item.name} 저장 중…`, "muted");
    const file = new File([card.docText], item.name, { type: /\.html?$/i.test(item.url) ? "text/html" : "text/markdown" });
    const result = await uploadChatFile(file);
    card.savedUrl = result.url; // 내 저장의 메아리로 다시 받아 오지 않게
    sendSocket({ type: "table:file", roomId: t.roomId, itemId: item.id, url: result.url });
    if (state.table === t) setTableStatus(`${item.name} 저장했습니다.`, "ok");
  } catch (error) {
    if (state.table === t) setTableStatus(error.message || "저장하지 못했습니다.", "bad");
  }
}

function tableDocToMemo(t, card) {
  const channel = state.channels.find((c) => c.id === t.channelId);
  const room = channel?.rooms.find((r) => r.id === t.roomId);
  const name = card.item.name.replace(/\.[^.]+$/, "") || "메모";
  sendSocket({ type: "channel:add-room", channelId: t.channelId, name, roomType: "memo", parentGroupId: room?.groupId || "", text: card.docText });
  setTableStatus(`'${name}' 메모방을 만들었습니다. 방 목록에서 열 수 있습니다.`, "ok");
}

// 읽기 전용이면 보기만 한다(페이지는 쓸 수 있는 사람을 따라간다).
function renderTableCardControls(card) {
  if (card.item.kind === "arrow") return;
  const { writable } = state.table;
  card.remove.hidden = !writable;
  card.resize.hidden = !writable;
  if (card.text) {
    card.tools.hidden = !writable;
    card.text.placeholder = writable ? "눌러서 쓰기 (마크다운)" : "";
    card.view.dataset.placeholder = writable ? "눌러서 쓰기" : "";
    if (!writable) card.text.readOnly = true;
  }
  card.el.querySelectorAll("[data-table-page]").forEach((button) => { button.disabled = !writable; });
  if (card.rawEl) card.rawEl.readOnly = !tableDocEditable(card);
}

// patch 에 담은 값만 보낸다 — 남이 동시에 바꾼 다른 값(위치·글 등)을 내 옛 값으로 덮지 않게.
// 보낸 수(unacked)를 세어 두고, 내 메아리가 다 돌아올 때까지는 내 화면의 위치·크기를 그대로 둔다(upsertTableCard).
function sendTableUpdate(itemId, patch) {
  const card = state.table.cards.get(itemId);
  if (card) {
    card.unacked = (card.unacked || 0) + 1;
    card.sentAt = Date.now();
  }
  sendSocket({ ...patch, type: "table:update", roomId: state.table.roomId, itemId });
}

function removeTableItem(t, itemId) {
  const card = t.cards.get(itemId);
  if (!card) return;
  if (card.item.url && !window.confirm("이 파일을 화이트보드에서 내릴까요?")) return;
  sendSocket({ type: "table:remove", roomId: t.roomId, itemId });
}

// 화살표 끝점: 포인터가 카드(둘레 TABLE_SNAP 화면 px 포함) 위면 맨 위 카드의 가장 가까운 연결점에, 아니면 허공 좌표.
// except = 반대쪽 끝이 붙은 카드(같은 카드 양끝에 붙지 않게).
function tableArrowEndAt(t, event, except) {
  const p = tableWorldPoint(t, event.clientX, event.clientY);
  const reach = TABLE_SNAP / tableScreenScale(t) + TABLE_ARROW_GAP * 2; // 카드 밖에 찍히는 연결점까지 닿게
  let top = null;
  for (const { item } of t.cards.values()) {
    if (item.kind === "arrow" || item.id === except) continue;
    const near = p.x >= item.x - reach && p.x <= item.x + item.w + reach && p.y >= item.y - reach && p.y <= item.y + item.h + reach;
    if (near && (!top || item.z > top.z)) top = item;
  }
  if (!top) return { x: Math.round(p.x), y: Math.round(p.y) };
  const dist = (a) => { const q = tableAnchorPoint(top, a); return Math.hypot(q.x - p.x, q.y - p.y); };
  let a = 0;
  for (let i = 1; i < TABLE_ANCHORS.length; i++) if (dist(i) < dist(a)) a = i;
  return { id: top.id, a };
}

// 포인터 밑의 화살표 끝. 안 고른 화살표는 끝 손잡이가 숨어 있고, 카드에 붙은 끝은 연결점 점에 덮여서
// 손잡이만으로는 바로 끌 수 없다 — 그래서 위치로 찾는다.
function tableArrowEndNear(t, event) {
  const p = tableWorldPoint(t, event.clientX, event.clientY);
  const reach = (event.pointerType === "touch" ? 22 : 10) / tableScreenScale(t); // 손가락은 넓게(펜·마우스는 그대로)
  for (const card of t.cards.values()) {
    if (card.item.kind !== "arrow") continue;
    const i = tableArrowPoints(t, card.item)?.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) <= reach) ?? -1;
    if (i >= 0) return { card, end: i ? "to" : "from" };
  }
  return null;
}

// 카드의 연결점(화살표 끝이 닿는 자리)을 보여 준다. 붙을 점(end.a)은 채워서. end 가 허공이면 숨긴다.
// hover = 마우스만 올린 상태 — 점을 눌러 끌면 그 점에서 화살표를 그린다.
function showTableSnap(t, end, hover = false) {
  const target = end?.id && t.cards.get(end.id)?.item;
  t.snapEl ||= el("div", "table-snap");
  if (!target) {
    t.snapEl.remove();
    return;
  }
  const key = [target.id, target.x, target.y, target.w, target.h, end.a, hover].join();
  if (t.snapEl.isConnected && t.snapEl.dataset.key === key) return; // 마우스 움직일 때마다 다시 만들지 않게
  t.snapEl.dataset.key = key;
  t.snapEl.dataset.target = target.id;
  t.snapEl.classList.toggle("hover", hover);
  // 고르기 도구(hover)에서는 변 가운데 점에서만 화살표를 시작한다 — 꼭짓점은 크기 조절 손잡이·카드 모서리와 겹친다.
  // 꼭짓점에서 시작하려면 화살표 도구를 고른다. 끝을 붙일 때는 꼭짓점도 된다(hover 가 아닐 때).
  t.snapEl.replaceChildren(...TABLE_ANCHORS.flatMap((_, a) => {
    if (hover && a % 2 === 0) return [];
    const p = tableAnchorPoint(target, a, TABLE_ARROW_GAP);
    const dot = el("i", a === end.a ? "on" : "");
    dot.dataset.anchor = String(a);
    dot.style.cssText = `left:${p.x}px;top:${p.y}px`;
    return [dot];
  }));
  dom.tableStage.append(t.snapEl);
}

function finishTableArrow(t, cancelled) {
  const draft = t.arrowDraft;
  t.arrowDraft = null;
  draft.el.remove();
  setTableTool(t, "select");
  if (cancelled) return;
  const { from, to } = draft.item;
  if (from.id && from.id === to.id) return;
  if (!from.id && !to.id && Math.hypot(from.x - to.x, from.y - to.y) < 10) return;
  sendSocket({ type: "table:add", roomId: t.roomId, kind: "arrow", from, to });
}

// pdf.js 는 수 MB 라서 화이트보드에서 PDF를 볼 때만 불러온다.
function loadTablePdfLib() {
  tablePdfLibPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "table-pdf.bundle.js";
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${serverUrl}/table-pdf.worker.js`;
      resolve(window.pdfjsLib);
    };
    script.onerror = () => { tablePdfLibPromise = null; reject(new Error("PDF 뷰어를 불러오지 못했습니다.")); };
    document.head.append(script);
  });
  return tablePdfLibPromise;
}

function loadTablePdf(t, url) {
  if (!t.pdfs.has(url)) {
    // ponytail: cMap·표준 글꼴 데이터를 싣지 않아 글꼴을 포함하지 않은 옛 한글 PDF는 글자가 빠질 수 있다.
    //           실제로 나오면 pdfjs-dist/cmaps 를 public 에 복사하고 cMapUrl 을 넘길 것.
    const loading = loadTablePdfLib().then((lib) => lib.getDocument({
      url: `${serverUrl}${url}`,
      isEvalSupported: false, // CSP(script-src 'self') 가 eval 을 막는다
      disableRange: true,
      disableStream: true,
    }).promise);
    loading.catch(() => t.pdfs.delete(url));
    t.pdfs.set(url, loading);
  }
  return t.pdfs.get(url);
}

function scheduleTablePdfRender(card) {
  clearTimeout(card.renderTimer);
  card.renderTimer = setTimeout(() => renderTablePdf(card), TABLE_PDF_RENDER_DELAY);
}

async function renderTablePdf(card) {
  const t = state.table;
  if (!t) return;
  const renderId = ++card.renderId;
  const stale = () => state.table !== t || renderId !== card.renderId;
  try {
    const doc = await loadTablePdf(t, card.item.url);
    if (stale()) return;
    card.pageCount = doc.numPages;
    const pageNumber = Math.min(card.item.page, doc.numPages);
    card.pageLabel.textContent = `${pageNumber} / ${doc.numPages}`;
    const page = await doc.getPage(pageNumber);
    if (stale()) return;
    const width = page.getViewport({ scale: 1 }).width;
    const sharp = card.item.w * tableScreenScale(t) * (window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: Math.min(TABLE_PDF_MAX_SCALE, sharp / width) });
    // 그리는 동안 옛 쪽을 지우지 않도록 새 캔버스에 그린 뒤 바꿔 끼운다.
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    card.task?.cancel();
    card.task = page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport });
    await card.task.promise;
    if (!stale()) card.body.replaceChildren(canvas);
  } catch (error) {
    if (error?.name === "RenderingCancelledException" || stale()) return;
    card.body.textContent = "PDF를 열지 못했습니다.";
  }
}

// 이미지·영상은 원본 비율대로 카드를 잡는다. 글·소리는 정해 둔 크기, PDF·그 밖의 파일은 서버 기본 크기.
async function tableCardSize(file) {
  if (/\.html?$/i.test(file.name)) return { w: 640, h: 480 };
  if (TABLE_TEXT_RE.test(file.name)) return { w: 420, h: 360 };
  if (TABLE_AUDIO_RE.test(file.name)) return { w: 360, h: 100 };
  const video = TABLE_VIDEO_RE.test(file.name);
  if (!video && !file.type.startsWith("image/")) return {};
  const fallback = video ? { w: TABLE_CARD_WIDTH, h: 300 } : {}; // 브라우저가 못 읽는 형식이면 기본 크기
  try {
    let width = 0;
    let height = 0;
    if (video) {
      const probe = document.createElement("video");
      probe.preload = "metadata";
      probe.src = URL.createObjectURL(file);
      await new Promise((resolve, reject) => {
        probe.onloadedmetadata = resolve;
        probe.onerror = reject;
      }).finally(() => URL.revokeObjectURL(probe.src));
      ({ videoWidth: width, videoHeight: height } = probe);
    } else {
      const bitmap = await createImageBitmap(file);
      ({ width, height } = bitmap);
      bitmap.close();
    }
    if (!width || !height) return fallback;
    const ratio = Math.min(1, TABLE_CARD_WIDTH / width);
    return { w: Math.round(width * ratio), h: Math.round(height * ratio) + TABLE_HEAD_HEIGHT };
  } catch {
    return fallback;
  }
}

// at(월드 좌표, 기본은 화면 가운데)에 카드 가운데가 오도록 올린다. 여러 개면 조금씩 비껴 쌓는다.
async function addTableFiles(files, at) {
  const t = state.table;
  if (!t?.writable || !files.length) return;
  if (dom.tableAddButton.hidden) {
    setTableStatus("파일을 올릴 권한이 없습니다.", "bad");
    return;
  }
  let { x, y } = at || tableViewCenter(t);
  for (const file of files) {
    if (file.size > CHAT_UPLOAD_MAX) {
      setTableStatus(`${file.name}: 50MB 이하만 올릴 수 있습니다.`, "bad");
      continue;
    }
    try {
      setTableStatus(`${file.name} 올리는 중…`, "muted");
      const size = await tableCardSize(file);
      const result = await uploadChatFile(file, (done) => setTableStatus(`${file.name} ${Math.round(done * 100)}%`, "muted"));
      if (state.table !== t) return;
      sendSocket({ type: "table:add", roomId: t.roomId, url: result.url, name: file.name, x: Math.round(x - (size.w || 420) / 2), y: Math.round(y - (size.h || 200) / 2), ...size });
      x += 30;
      y += 30;
    } catch (error) {
      setTableStatus(error.message || "업로드에 실패했습니다.", "bad");
    }
  }
}

function bindTableEvents() {
  const scroll = dom.tableScroll;
  if (!scroll) return;
  const current = () => (document.body.classList.contains("table-open") ? state.table : null);
  const editable = (target) => target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable]"));
  // 모달 등 보드 밖에 포커스가 있으면 붙여넣기·지우기 단축키를 가로채지 않는다.
  const outside = (target) => target !== document.body && !dom.tablePanel.contains(target);
  // 여기서 TABLE_* 상수를 바로 쓰면 안 된다 — init() 이 파일 위쪽에서 먼저 돌아 아직 초기화 전(TDZ)이다. 테마는 openTableRoom 에서 적용한다.
  dom.tableThemeButton?.addEventListener("click", () => {
    localStorage.setItem(TABLE_THEME_KEY, localStorage.getItem(TABLE_THEME_KEY) === "1" ? "0" : "1");
    applyTableTheme();
  });
  dom.tableZoomIn?.addEventListener("click", () => state.table && zoomTable(state.table, state.table.zoom * 1.25));
  dom.tableZoomOut?.addEventListener("click", () => state.table && zoomTable(state.table, state.table.zoom / 1.25));
  dom.tableZoomLabel?.addEventListener("click", () => state.table && centerTableView(state.table));
  dom.tableAddButton?.addEventListener("click", () => dom.tableFileInput.click());
  dom.tableFileInput?.addEventListener("change", () => {
    addTableFiles([...dom.tableFileInput.files]);
    dom.tableFileInput.value = "";
  });
  dom.tableNoteButton?.addEventListener("click", () => {
    const t = state.table;
    if (!t?.writable) return;
    const center = tableViewCenter(t);
    t.noteOffset = (t.noteOffset + 24) % 144; // 연달아 누르면 조금씩 비껴 붙인다
    addTableNote(t, { x: center.x + t.noteOffset, y: center.y + t.noteOffset });
  });
  dom.tableArrowButton?.addEventListener("click", () => {
    const t = state.table;
    if (t?.writable) setTableTool(t, t.tool === "arrow" ? "select" : "arrow");
  });
  document.getElementById("tableDeleteButton")?.addEventListener("click", () => {
    const t = state.table;
    if (t?.writable && t.selected) removeTableItem(t, t.selected);
  });
  dom.tableRoomName?.addEventListener("click", () => {
    const t = state.table;
    const channel = t && state.channels.find((c) => c.id === t.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(t.roomId);
  });
  scroll.addEventListener("dragover", (event) => {
    if (state.table?.writable) event.preventDefault();
  });
  scroll.addEventListener("drop", (event) => {
    event.preventDefault();
    const t = state.table;
    if (t) addTableFiles([...event.dataTransfer.files], tableWorldPoint(t, event.clientX, event.clientY));
  });
  // 휠 = 마우스 위치 기준 확대·축소. 트랙패드 핀치는 ctrl+wheel 로 작은 값이 연달아 와서 더 민감하게 받는다.
  scroll.addEventListener("wheel", (event) => {
    const t = state.table;
    if (!t) return;
    const doc = event.target.closest?.(".table-doc-raw, .table-card-body.doc");
    if (doc && !event.ctrlKey && doc.scrollHeight > doc.clientHeight) return; // 글 미리보기는 휠로 스크롤
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    const p = tableLocalPoint(event.clientX, event.clientY);
    zoomTable(t, t.zoom * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
  }, { passive: false });
  // 이미지 붙여넣기 → 카드, 글자 붙여넣기 → 메모지. 입력칸(메모지 쓰는 중 포함)에서는 원래대로 붙여넣는다.
  document.addEventListener("paste", (event) => {
    const t = current();
    if (!t?.writable || editable(event.target) || outside(event.target)) return;
    const files = [...(event.clipboardData?.files || [])];
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!files.length && !text.trim()) return;
    event.preventDefault();
    if (files.length) addTableFiles(files);
    else addTableNote(t, tableViewCenter(t), { text: text.slice(0, 4000) });
  });
  document.addEventListener("keydown", (event) => {
    const t = current();
    if (!t) return;
    if (event.key === "Escape" && event.target.classList?.contains("table-note-text")) {
      event.target.blur();
      return;
    }
    if (editable(event.target) || outside(event.target)) return;
    if (event.key === "Escape") {
      if (t.arrowDraft) finishTableArrow(t, true);
      setTableTool(t, "select");
      selectTableItem(t, "");
    } else if ((event.key === "Delete" || event.key === "Backspace") && t.selected && t.writable) {
      event.preventDefault();
      removeTableItem(t, t.selected);
    }
  });
  scroll.addEventListener("click", (event) => {
    const t = state.table;
    if (!t) return;
    const pageButton = event.target.closest("[data-table-page]");
    if (pageButton) {
      const card = t.cards.get(pageButton.closest(".table-card").dataset.tableItem);
      const page = Math.max(1, Math.min(card.pageCount || 1, card.item.page + Number(pageButton.dataset.tablePage)));
      if (page !== card.item.page) sendTableUpdate(card.item.id, { page });
      return;
    }
    const swatch = event.target.closest("[data-note-color]");
    if (swatch) {
      sendTableUpdate(swatch.closest(".table-card").dataset.tableItem, { color: Number(swatch.dataset.noteColor) });
      return;
    }
    const raw = event.target.closest("[data-table-raw]");
    const rawCard = raw && t.cards.get(raw.dataset.tableRaw);
    if (rawCard) {
      if (rawCard.docText === undefined) return; // 아직 불러오는 중
      rawCard.raw = !rawCard.raw;
      renderTableDoc(rawCard);
      return;
    }
    const memo = event.target.closest("[data-table-memo]");
    if (memo) {
      const card = t.cards.get(memo.dataset.tableMemo);
      if (card) tableDocToMemo(t, card);
      return;
    }
    const remove = event.target.closest("[data-table-remove]");
    if (remove) removeTableItem(t, remove.dataset.tableRemove);
  });
  scroll.addEventListener("change", (event) => {
    // 원문을 고치고 칸을 벗어나면 저장(보기 버튼을 눌러도 먼저 칸을 벗어나므로 여기로 온다)
    if (state.table && event.target.classList.contains("table-doc-raw")) {
      const card = state.table.cards.get(event.target.closest(".table-card").dataset.tableItem);
      if (card && !event.target.readOnly && event.target.value !== card.docText) {
        card.docText = event.target.value;
        saveTableDoc(card);
      }
      return;
    }
    if (!state.table || !event.target.classList.contains("table-note-size")) return;
    sendTableUpdate(event.target.closest(".table-card").dataset.tableItem, { size: Number(event.target.value) });
  });
  const noteOf = (target) => target.classList?.contains("table-note-text") && state.table?.cards.get(target.closest(".table-card").dataset.tableItem);
  scroll.addEventListener("input", (event) => {
    const card = noteOf(event.target);
    if (!card) return;
    flushTableNoteText(card);
    fitTableNoteText(card);
  });
  scroll.addEventListener("compositionstart", (event) => {
    const card = noteOf(event.target);
    if (card) card.composing = true;
  });
  scroll.addEventListener("compositionend", (event) => {
    const card = noteOf(event.target);
    if (!card) return;
    card.composing = false;
    for (const message of card.queue.splice(0)) applyTableNoteText(card, message);
    flushTableNoteText(card);
  });
  scroll.addEventListener("focusout", (event) => {
    const card = noteOf(event.target);
    if (!card) return;
    card.text.readOnly = true;
    renderTableNoteView(card);
  });
  // 빈 곳 더블클릭 = 새 메모지(메모지는 한 번 누르면 바로 쓴다).
  scroll.addEventListener("dblclick", (event) => {
    const t = state.table;
    // 휜 화살표 더블클릭 = 곧게 펴기
    const arrowId = event.target.closest(".table-arrow")?.dataset.tableItem;
    if (t?.writable && arrowId && t.cards.get(arrowId)?.item.bend) {
      sendTableUpdate(arrowId, { bend: null });
      return;
    }
    if (!t?.writable || t.tool !== "select" || event.target.closest(".table-card, .table-arrow, .table-snap")) return;
    addTableNote(t, tableWorldPoint(t, event.clientX, event.clientY));
  });
  // 두 손가락 = 핀치 확대·화면 이동(터치만 — 마우스·펜은 그대로). pinch 는 시작할 때 배율·손가락 거리·가운데 아래 월드 점.
  const touches = new Map(); // pointerId -> { x, y } (화면 좌표)
  let pinch = null;
  const touchPair = () => {
    const [a, b] = [...touches.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: tableLocalPoint((a.x + b.x) / 2, (a.y + b.y) / 2) };
  };
  const untouch = (event) => {
    if (!touches.delete(event.pointerId) || touches.size >= 2 || !pinch) return;
    pinch = null;
    if (state.table) rerenderTablePdfs(state.table);
  };
  scroll.addEventListener("pointerdown", (event) => {
    const t = state.table;
    if (!t) return;
    if (event.pointerType === "touch") {
      if (event.isPrimary) { touches.clear(); pinch = null; } // 놓친 pointerup 이 남긴 손가락 정리
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size >= 2) {
        if (!pinch && touches.size === 2) {
          finish({ type: "pointercancel" }); // 첫 손가락의 화면 이동·끌기·화살표 그리기는 여기서 끝낸다
          showTableSnap(t, null);
          const { d, mid } = touchPair();
          pinch = { d, zoom: t.zoom, x: (mid.x - t.panX) / t.zoom, y: (mid.y - t.panY) / t.zoom };
        }
        event.preventDefault();
        return;
      }
    }
    // 보드를 누르면 포커스를 보드로 가져온다 — 쓰던 메모지는 끝나고, 붙여넣기·Delete 키가 보드로 온다.
    if (!editable(event.target)) scroll.focus({ preventScroll: true });
    // 화살표 끝을 누르면 (고르지 않았어도) 그 끝을 다시 붙이기 — 같은 자리의 연결점 점보다 먼저
    const near = event.button === 0 && t.writable && t.tool === "select" ? tableArrowEndNear(t, event) : null;
    const onItem = near?.card.el || event.target.closest(".table-card, .table-arrow");
    const dot = !near && event.target.closest(".table-snap.hover i");
    if (event.button === 0 && t.writable && (t.tool === "arrow" || dot)) {
      // 화살표 그리기: 화살표 도구로 아무 데서나, 또는 카드에 마우스를 올리면 나오는 연결점을 눌러 끌어서
      const from = dot ? { id: t.snapEl.dataset.target, a: Number(dot.dataset.anchor) } : tableArrowEndAt(t, event);
      const draft = buildTableArrow({ id: "", kind: "arrow", from, to: from, z: 1e9 });
      draft.el.classList.add("draft");
      dom.tableStage.append(draft.el);
      t.arrowDraft = draft;
      placeTableArrow(draft);
      showTableSnap(t, from);
      scroll.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    showTableSnap(t, null); // 끌거나 화면을 옮기는 동안은 연결점을 숨긴다
    if (event.button === 1 || (event.button === 0 && t.tool === "select" && !onItem)) {
      // 빈 곳(또는 휠 버튼) 끌기 = 화면 이동
      if (event.button === 0) selectTableItem(t, "");
      t.pan = { x: event.clientX, y: event.clientY, panX: t.panX, panY: t.panY, k: tableViewRatio() };
      scroll.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || !onItem) return;
    selectTableItem(t, onItem.dataset.tableItem);
    const card = t.cards.get(onItem.dataset.tableItem);
    if (!card || !t.writable) return;
    if (card.item.kind === "arrow") {
      // 끝 손잡이 = 그 끝을 다른 곳에 다시 붙이기. 선 = 화살표 옮기기(카드에 붙은 끝은 그대로),
      // 양끝이 다 카드에 붙어 있으면 붙은 채로 휘기.
      const { from, to, bend } = card.item;
      t.drag = { card, end: near?.end || event.target.closest("[data-arrow-end]")?.dataset.arrowEnd || "", startX: event.clientX, startY: event.clientY, from, to, bend, moved: false };
      card.el.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.target.closest("button, a, select") || (event.target === card.text && !card.text.readOnly)) return;
    const resize = event.target.closest(".table-card-resize");
    if (card.item.kind !== "note" && !resize && !event.target.closest(".table-card-head")) return;
    const { x, y, w, h } = card.item;
    // 메모지는 글자 부분을 눌렀을 때만 쓰기로 들어간다(보기 화면은 글 높이만큼이라 그 아래 빈 곳은 끌기·고르기만).
    const onText = Boolean(card.text) && card.text.readOnly && event.clientY <= card.view.getBoundingClientRect().bottom;
    t.drag = { card, resize: Boolean(resize), onText, startX: event.clientX, startY: event.clientY, x, y, w, h, sentAt: 0, moved: false };
    card.el.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  scroll.addEventListener("pointermove", (event) => {
    const t = state.table;
    if (!t) return;
    // 내 마우스 위치를 같은 보드를 보는 사람에게(초당 20번까지)
    if (t.loaded && event.timeStamp - t.cursorSentAt > 50) {
      t.cursorSentAt = event.timeStamp;
      const p = tableWorldPoint(t, event.clientX, event.clientY);
      sendSocket({ type: "table:cursor", roomId: t.roomId, x: Math.round(p.x), y: Math.round(p.y) });
    }
    if (touches.has(event.pointerId)) touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch) {
      if (touches.size < 2) return;
      const { d, mid } = touchPair();
      t.zoom = Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, pinch.zoom * d / pinch.d));
      t.panX = mid.x - pinch.x * t.zoom;
      t.panY = mid.y - pinch.y * t.zoom;
      applyTableView(t); // PDF 선명도는 손을 뗄 때 한 번
      return;
    }
    if (t.pan) {
      t.panX = t.pan.panX + (event.clientX - t.pan.x) / t.pan.k;
      t.panY = t.pan.panY + (event.clientY - t.pan.y) / t.pan.k;
      applyTableView(t);
      return;
    }
    if (t.arrowDraft) {
      const { item } = t.arrowDraft;
      item.to = tableArrowEndAt(t, event, item.from.id);
      showTableSnap(t, item.to);
      placeTableArrow(t.arrowDraft);
      return;
    }
    const drag = t.drag;
    if (!drag) {
      // 그리기 전에도 연결점을 보여 준다. 고르기 도구에서는 그 점을 눌러 끌면 바로 화살표가 된다.
      const end = t.writable ? tableArrowEndAt(t, event) : null;
      if (t.tool === "arrow") showTableSnap(t, end);
      else showTableSnap(t, end?.id ? { id: end.id } : null, true);
      return;
    }
    // 누를 때 손이 조금 떨린 건 끌기가 아니다(메모지 누르면 쓰기·화살표 고르기가 그대로 되게).
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    const scale = tableScreenScale(t);
    const dx = (event.clientX - drag.startX) / scale;
    const dy = (event.clientY - drag.startY) / scale;
    const { item } = drag.card;
    if (item.kind === "arrow") {
      if (drag.end) {
        item[drag.end] = tableArrowEndAt(t, event, item[drag.end === "from" ? "to" : "from"].id);
        showTableSnap(t, item[drag.end]);
      } else if (drag.from.id && drag.to.id) {
        item.bend = { x: Math.round((drag.bend?.x || 0) + dx), y: Math.round((drag.bend?.y || 0) + dy) };
      } else {
        const move = (end) => (end.id ? end : { x: Math.round(end.x + dx), y: Math.round(end.y + dy) });
        item.from = move(drag.from);
        item.to = move(drag.to);
      }
      drag.moved = true;
      placeTableArrow(drag.card); // 화살표는 손을 뗄 때 한 번만 보낸다
      return;
    }
    // Shift 를 누르고 있을 때만 배경 격자 점에 맞춘다(크기 조절은 오른쪽·아래 모서리를). 점은 칸 가운데라 반 칸 비켜 있다.
    const half = TABLE_GRID / 2;
    const snap = (v) => (event.shiftKey ? Math.round((v - half) / TABLE_GRID) * TABLE_GRID + half : Math.round(v));
    if (drag.resize) {
      item.w = Math.max(TABLE_CARD_MIN, snap(drag.x + drag.w + dx) - drag.x);
      item.h = Math.max(TABLE_CARD_MIN, snap(drag.y + drag.h + dy) - drag.y);
    } else {
      item.x = snap(drag.x + dx);
      item.y = snap(drag.y + dy);
    }
    drag.moved = true;
    placeTableCard(drag.card);
    const now = Date.now();
    if (now - drag.sentAt < TABLE_SEND_THROTTLE) return;
    drag.sentAt = now;
    sendTableUpdate(item.id, { x: item.x, y: item.y, w: item.w, h: item.h });
  });
  const finish = (event) => {
    const t = state.table;
    if (!t) return;
    t.pan = null;
    if (t.arrowDraft) {
      finishTableArrow(t, event.type === "pointercancel");
      return;
    }
    if (!t.drag) return;
    const { card, moved, resize, onText } = t.drag;
    t.drag = null;
    showTableSnap(t, null);
    const { item } = card;
    if (!moved) {
      if (onText && !resize && event.type === "pointerup") editTableNote(card); // 글자를 누르면 쓰기(끌면 옮기기)
      return;
    }
    // 마지막 위치 확정(서버 메아리로 맨 앞으로 올라온다)
    sendTableUpdate(item.id, item.kind === "arrow" ? { from: item.from, to: item.to, bend: item.bend || null } : { x: item.x, y: item.y, w: item.w, h: item.h });
  };
  scroll.addEventListener("pointerleave", () => {
    const t = state.table;
    if (t?.loaded) sendSocket({ type: "table:cursor", roomId: t.roomId, leave: true });
    if (t && !t.arrowDraft && !t.drag) showTableSnap(t, null);
  });
  scroll.addEventListener("pointerup", finish);
  scroll.addEventListener("pointercancel", finish);
  scroll.addEventListener("pointerup", untouch);
  scroll.addEventListener("pointercancel", untouch);
}
