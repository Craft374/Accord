// ===== 빠른 이동 (⌘K) · 메모 찾기 =====
// 방 이름은 바로 거르고, 메모 본문은 서버(memo:search)에 묻는다. 같은 메시지로 방 미리보기 · 이 메모를 가리키는 메모도 받는다.
// 이 섹션의 상태는 init 이후에만 쓰이도록 state 에 둔다(top-level const 는 init 에서 TDZ).
function bindQuickSwitchEvents() {
  document.addEventListener("keydown", (event) => {
    // 맥은 ⌘K 만 쓴다(Ctrl+K 는 편집기에서 줄 끝까지 지우기).
    const mod = /Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (mod && !event.shiftKey && !event.altKey && event.code === "KeyK" && state.auth?.authed) {
      event.preventDefault();
      event.stopPropagation();
      if (dom.quickSwitch.hidden) openQuickSwitch(); else closeQuickSwitch();
    }
  }, true);
  dom.quickSwitchButton?.addEventListener("click", openQuickSwitch);
  dom.quickSwitch?.addEventListener("mousedown", (event) => { if (event.target === dom.quickSwitch) closeQuickSwitch(); });
  dom.quickSwitchInput?.addEventListener("input", () => {
    state.qs.sel = 0;
    renderQuickSwitch();
    clearTimeout(state.qs.timer);
    const q = dom.quickSwitchInput.value.trim();
    if (q.length < 2) { state.qs.results = []; renderQuickSwitch(); }
    if (q.length >= 2) state.qs.timer = setTimeout(() => requestMemoSearch(q), 220);
  });
  dom.quickSwitchInput?.addEventListener("keydown", (event) => {
    const rows = dom.quickSwitchList.querySelectorAll(".qs-row");
    if (event.key === "Escape") { event.preventDefault(); closeQuickSwitch(); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!rows.length) return;
      state.qs.sel = (state.qs.sel + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((row, i) => row.classList.toggle("sel", i === state.qs.sel));
      rows[state.qs.sel]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      rows[state.qs.sel]?.click();
    }
  });
  dom.quickSwitchList?.addEventListener("click", (event) => {
    const row = event.target?.closest?.(".qs-row");
    if (!row) return;
    const channel = currentChannel();
    closeQuickSwitch();
    if (!channel) return;
    if (row.dataset.qsCreate !== undefined) { createMemoNamed(channel, row.dataset.qsCreate); return; }
    const room = channel.rooms.find((r) => r.id === row.dataset.qsRoom);
    if (room) openRoom(room.id, room.type);
  });
  // 방 목록에서 메모 위에 잠깐 머물면 앞부분을 미리 보여 준다.
  dom.roomList?.addEventListener("pointerover", (event) => {
    const head = event.target?.closest?.('.room-item-head[data-room-type="memo"]');
    if (!head || event.pointerType !== "mouse" || head === state.peekHead) return;
    hideRoomPeek();
    state.peekHead = head;
    state.peekTimer = setTimeout(() => {
      if (state.peekHead === head) requestMemoSearch("", head.dataset.roomId);
    }, 550);
  });
  dom.roomList?.addEventListener("pointerleave", hideRoomPeek);
  dom.roomList?.addEventListener("click", (event) => { if (event.target?.closest?.("[data-go-home]")) goHome(); });
  // 메모 편집기에서 [[이름]] 을 누르면(memo-editor 가 accord-wikilink 를 보낸다) 같은 이름의 메모를 연다. 없으면 만든다.
  document.addEventListener("accord-wikilink", (event) => {
    // 방 이름은 32자까지라, 찾을 때도 같은 길이로 잘라야 긴 링크가 누를 때마다 새 메모를 만들지 않는다.
    const name = String(event.detail?.name || "").trim().slice(0, 32);
    const channel = currentChannel();
    if (!name || !channel) return;
    const lower = name.toLowerCase();
    const visible = channel.rooms.filter((r) => canSeeRoom(channel, r));
    const room = visible.find((r) => r.type === "memo" && r.name === name)
      || visible.find((r) => r.type === "memo" && r.name.toLowerCase() === lower)
      || visible.find((r) => r.name.toLowerCase() === lower);
    if (room) openRoom(room.id, room.type);
    else if (canManageRooms(channel)) createMemoNamed(channel, name);
    else setMessage(`“${name}” 메모가 없습니다.`);
  });
  dom.roomList?.addEventListener("pointerdown", hideRoomPeek);
  dom.roomList?.addEventListener("pointerout", (event) => {
    if (state.peekHead && !state.peekHead.contains(event.relatedTarget)) hideRoomPeek();
  });
}
function openQuickSwitch() {
  if (!currentChannel() || !dom.quickSwitch) return;
  state.qs.results = [];
  state.qs.sel = 0;
  dom.quickSwitchInput.value = "";
  dom.quickSwitch.hidden = false;
  renderQuickSwitch();
  dom.quickSwitchInput.focus();
}
function closeQuickSwitch() {
  if (!dom.quickSwitch) return;
  clearTimeout(state.qs.timer);
  dom.quickSwitch.hidden = true;
}
function requestMemoSearch(q, roomId = "") {
  const channel = currentChannel();
  if (!channel) return;
  state.qs.reqId = (state.qs.reqId || 0) + 1;
  sendSocket({ type: "memo:search", reqId: state.qs.reqId, channelId: channel.id, q, roomId });
}
function handleMemoSearchResult(message) {
  if (message.roomId) {
    if (message.roomId === state.homePeekWant) {
      state.homePeekWant = "";
      state.homePreview[message.roomId] = { text: message.results?.[0]?.snippet || "", at: Date.now() };
      renderHome();
    }
    showRoomPeek(message.roomId, message.results?.[0]?.snippet || "");
    return;
  }
  if (message.reqId === state.memoSide?.reqId) { state.memoSide.links = message.results || []; renderMemoSide(); return; }
  if (dom.quickSwitch.hidden || message.q !== dom.quickSwitchInput.value.trim()) return;
  state.qs.results = message.results || [];
  renderQuickSwitch();
}
function renderQuickSwitch() {
  const channel = currentChannel();
  const list = dom.quickSwitchList;
  if (!channel || !list) return;
  const q = dom.quickSwitchInput.value.trim();
  const lower = q.toLowerCase();
  const visible = channel.rooms.filter((r) => canSeeRoom(channel, r));
  const recent = readRecentMemos().map((r) => r.id);
  const byName = q
    ? visible.filter((r) => r.name.toLowerCase().includes(lower))
    : visible.slice().sort((a, b) => (recent.indexOf(a.id) + 1 || 999) - (recent.indexOf(b.id) + 1 || 999));
  const nameIds = new Set(byName.map((r) => r.id));
  const icon = (room) => `<span class="qs-ico t-${room.type}">${uiIcon(room.type)}</span>`;
  const mark = (text) => {
    const at = q ? text.toLowerCase().indexOf(lower) : -1;
    if (at < 0) return escapeHtml(text);
    return `${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(text.slice(at, at + q.length))}</mark>${escapeHtml(text.slice(at + q.length))}`;
  };
  let html = byName.slice(0, 12).map((r) => `<button type="button" class="qs-row" data-qs-room="${r.id}">${icon(r)}<span class="qs-name">${mark(r.name)}</span></button>`).join("");
  const content = state.qs.results.filter((hit) => !nameIds.has(hit.roomId) || q.length >= 2).map((hit) => {
    const room = visible.find((r) => r.id === hit.roomId);
    return room ? `<button type="button" class="qs-row" data-qs-room="${room.id}">${icon(room)}<span class="qs-name">${escapeHtml(room.name)}</span><span class="qs-snip">${mark(hit.snippet.trim())}</span></button>` : "";
  }).join("");
  if (content) html += `<div class="qs-k">메모 내용</div>${content}`;
  if (q && canManageRooms(channel) && !byName.some((r) => r.name === q)) {
    html += `<button type="button" class="qs-row qs-create" data-qs-create="${escapeHtml(q)}"><span class="qs-ico">＋</span><span class="qs-name">새 메모 “${escapeHtml(q)}” 만들기</span></button>`;
  }
  list.innerHTML = html || '<p class="qs-empty">찾는 방이 없습니다.</p>';
  const rows = list.querySelectorAll(".qs-row");
  state.qs.sel = Math.min(state.qs.sel, Math.max(0, rows.length - 1));
  rows[state.qs.sel]?.classList.add("sel");
}
// 이름을 정해 메모를 만들고 바로 연다(방 추가 창과 같은 대기 처리를 쓴다).
function createMemoNamed(channel, name) {
  if (state.pendingRoomAdd) return;
  state.pendingRoomAdd = { channelId: channel.id, type: "memo", known: new Set(channel.rooms.map((room) => room.id)) };
  clearTimeout(state.pendingRoomAddTimer);
  state.pendingRoomAddTimer = setTimeout(() => finishRoomAdd(), 8000);
  sendSocket({ type: "channel:add-room", channelId: channel.id, name: name.slice(0, 32), roomType: "memo", parentGroupId: currentRoomGroupId(channel) });
}
function showRoomPeek(roomId, text) {
  const head = state.peekHead;
  const peek = dom.roomPeek;
  if (!peek || !head || head.dataset.roomId !== roomId) return;
  const lines = text.split("\n").filter((l) => l.trim()).slice(0, 9);
  peek.innerHTML = `<b></b><div class="room-peek-body"></div>`;
  peek.querySelector("b").textContent = head.querySelector(".room-name")?.textContent || "";
  peek.querySelector(".room-peek-body").textContent = lines.join("\n") || "(비어 있음)";
  const zoom = document.body.offsetWidth / document.body.getBoundingClientRect().width || 1;
  const rect = head.getBoundingClientRect();
  peek.style.left = `${(rect.right + 10) * zoom}px`;
  peek.style.top = `${Math.max(8, rect.top * zoom - 6)}px`;
  peek.hidden = false;
}
function hideRoomPeek() {
  clearTimeout(state.peekTimer);
  state.peekHead = null;
  if (dom.roomPeek) dom.roomPeek.hidden = true;
}
