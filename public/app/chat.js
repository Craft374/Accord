// ===== 채팅방 =====
const CHAT_UPLOAD_MAX = 50 * 1024 * 1024; // 50MB
const CHAT_GROUP_GAP = 5 * 60 * 1000; // 5분 이내 같은 사람 메시지는 묶어서 표시
const CHAT_TYPING_TTL = 5000;
const CHAT_MAX_FILES = 10;

function findRoomInChannels(roomId) {
  for (const channel of state.channels) {
    const room = (channel.rooms || []).find((r) => r.id === roomId);
    if (room) return { channel, room };
  }
  return null;
}

function openChatRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.activeChat?.roomId === roomId) {
    document.body.classList.add("chat-open");
    if (!isMobileWeb()) dom.chatInput?.focus(); // 모바일은 방을 열 때마다 키보드가 메시지를 가린다
    return;
  }
  state.activeChat = { roomId, channelId: found.channel.id, name: found.room.name };
  state.chatMessages = [];
  state.chatPendingFiles = [];
  clearChatTypers();
  delete state.chatUnread[roomId];
  delete state.chatMentions[roomId];
  document.body.classList.add("chat-open");
  if (dom.chatRoomName) dom.chatRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.chatRoomName, found.channel);
  if (dom.chatSubtitle) dom.chatSubtitle.textContent = found.channel.name;
  if (dom.chatMessages) dom.chatMessages.innerHTML = '<p class="chat-loading">불러오는 중…</p>';
  renderChatAttachments();
  setChatHint("");
  if (dom.chatInput) { dom.chatInput.value = ""; autoResizeChatInput(); }
  clearChatInputPreview();
  closeChatMentionMenu();
  closeEmojiPicker();
  applyChatReadOnly(found);
  sendSocket({ type: "chat:open", roomId });
  renderRooms();
  if (!isMobileWeb()) dom.chatInput?.focus();
}

// 읽기 전용 방에서는 대표자가 아닌 사람의 입력창을 잠근다.
function applyChatReadOnly(found) {
  const writable = canWriteRoom(found.channel, found.room);
  if (state.activeChat) state.activeChat.writable = writable;
  if (dom.chatInput) {
    dom.chatInput.disabled = !writable;
    dom.chatInput.placeholder = writable ? "메시지를 입력하세요" : "읽기 전용 방입니다 (대표자만 작성)";
  }
  const canAttach = writable && canAttachCh(found.channel);
  if (dom.chatSendButton) dom.chatSendButton.disabled = !writable;
  if (dom.chatAttachButton) {
    dom.chatAttachButton.disabled = !canAttach;
    dom.chatAttachButton.title = canAttach ? "파일 첨부" : "파일 첨부 권한이 없어요";
  }
  if (dom.chatEmojiButton) dom.chatEmojiButton.disabled = !writable;
  if (!writable) closeEmojiPicker();
}

function closeChatView() {
  if (!state.activeChat) return;
  sendSocket({ type: "chat:close" });
  state.activeChat = null;
  state.chatPendingFiles = [];
  clearChatTypers();
  closeChatMentionMenu();
  closeEmojiPicker();
  clearChatInputPreview();
  document.body.classList.remove("chat-open", "chat-side");
  exitFocusMode();
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 채팅방이 사라졌거나 이름이 바뀌었는지 확인한다.
function verifyActiveChat() {
  if (!state.activeChat) return;
  const found = findRoomInChannels(state.activeChat.roomId);
  if (!found || found.room.type !== "chat") { closeChatView(); return; }
  state.activeChat.name = found.room.name;
  state.activeChat.channelId = found.channel.id;
  if (dom.chatRoomName) dom.chatRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.chatRoomName, found.channel);
  if (dom.chatSubtitle) dom.chatSubtitle.textContent = found.channel.name;
  applyChatReadOnly(found); // 읽기 전용 설정이 바뀌었을 수 있어 재적용
  renderChatMessages(); // 멤버 정보가 새로 도착했을 수 있어 아바타 갱신
}

function handleIncomingChat(msg) {
  if (!msg || !msg.roomId) return;
  if (state.activeChat?.roomId === msg.roomId) {
    const nearBottom = isChatNearBottom();
    state.chatMessages.push(msg);
    if (state.chatMessages.length > 1000) state.chatMessages.shift();
    removeChatTyper(msg.userId);
    renderChatMessages();
    if (nearBottom || msg.userId === state.auth.user?.id) scrollChatToBottomSettled();
  } else if (msg.userId !== state.auth.user?.id) {
    state.chatUnread[msg.roomId] = (state.chatUnread[msg.roomId] || 0) + 1;
    if (Array.isArray(msg.mentions) && msg.mentions.includes(state.auth.user?.id)) {
      state.chatMentions[msg.roomId] = (state.chatMentions[msg.roomId] || 0) + 1;
      setMessage(`${msg.name || "누군가"}님이 회원님을 맨션했습니다.`);
      playUiSound("dm", msg.roomId);
    } else {
      playUiSound("chat", msg.roomId);
    }
    renderRooms();
  }
}

function resolveChatUser(msg) {
  const channel = state.channels.find((c) => c.id === state.activeChat?.channelId);
  const member = channel?.members?.find((m) => m.id === msg.userId);
  return member || { displayName: msg.name, avatar: "" };
}

function renderChatMessages() {
  const container = dom.chatMessages;
  if (!container) return;
  container.innerHTML = "";
  if (!state.chatMessages.length) {
    const empty = document.createElement("p");
    empty.className = "chat-empty";
    empty.textContent = "아직 메시지가 없습니다. 첫 메시지를 남겨보세요.";
    container.append(empty);
    return;
  }
  let prev = null;
  let currentBody = null;
  for (const msg of state.chatMessages) {
    const grouped = prev && prev.userId === msg.userId && prev.by === msg.by && (msg.at - prev.at) < CHAT_GROUP_GAP; // by = AI 글을 시킨 사람
    if (!grouped) {
      const group = document.createElement("div");
      group.className = "chat-group";
      const avatar = document.createElement("span");
      avatar.className = "chat-avatar account-avatar small profile-link";
      avatar.dataset.profileUser = msg.userId || "";
      setAvatar(avatar, resolveChatUser(msg));
      currentBody = document.createElement("div");
      currentBody.className = "chat-group-body";
      const head = document.createElement("div");
      head.className = "chat-msg-head";
      const name = document.createElement("b");
      name.className = "chat-msg-name profile-link";
      name.dataset.profileUser = msg.userId || "";
      name.textContent = msg.name || "이름없음";
      const time = document.createElement("span");
      time.className = "chat-msg-time";
      time.textContent = formatChatTime(msg.at);
      head.append(name, time);
      // AI방이 보낸 글 — 사람이 아니라 "AI" 멤버. 프로필이 없으니 눌리지 않고, 누가 시켰는지 옆에 적는다.
      if (msg.ai) {
        for (const node of [avatar, name]) {
          node.classList.remove("profile-link");
          delete node.dataset.profileUser;
        }
        avatar.classList.add("chat-ai-avatar");
        avatar.textContent = "🤖";
        name.after(el("span", "chat-ai-badge", "AI"));
        if (msg.by) time.append(` · ${msg.by} 요청`);
      }
      currentBody.append(head);
      group.append(avatar, currentBody);
      container.append(group);
    }
    currentBody.append(renderChatMessageBody(msg));
    prev = msg;
  }
}

function renderChatMessageBody(msg) {
  const wrap = document.createElement("div");
  wrap.className = "chat-msg";
  wrap.dataset.msgId = msg.id || "";
  if (Array.isArray(msg.mentions) && msg.mentions.includes(state.auth.user?.id)) wrap.classList.add("mentioned");
  // 편집 중이면 텍스트 대신 인라인 편집기를 보여준다.
  if (chatEditingId === msg.id) {
    wrap.append(buildChatEditor(msg));
    return wrap;
  }
  if (msg.text) {
    const text = document.createElement("div");
    text.className = "chat-msg-text markdown-inline";
    // 이모지만 보낸 메시지는 크게(점보) 표시한다.
    if (chatEmojiOnly(msg.text)) text.classList.add("jumbo");
    // 사용자가 입력한 텍스트를 이스케이프한 뒤 일부 마크다운(코드블록/인라인코드/굵게 등)만 허용
    text.innerHTML = renderChatText(msg.text, undefined, msg.mentions);
    hydrateLinkImagePreviews(text);
    if (msg.editedAt) {
      const edited = document.createElement("span");
      edited.className = "chat-msg-edited";
      edited.textContent = " (수정됨)";
      edited.title = "수정됨: " + formatChatTime(msg.editedAt);
      text.append(edited);
    }
    wrap.append(text);
  }
  if (Array.isArray(msg.files) && msg.files.length) {
    const files = document.createElement("div");
    files.className = "chat-files";
    for (const file of msg.files) files.append(renderChatFile(file));
    wrap.append(files);
  }
  // 모든 메시지에 ⋯ 메뉴(복사)를 붙인다. 삭제 권한이 있으면 즉시삭제(🗑)도 추가.
  const canDelete = canDeleteChatMessage(msg);
  const actions = document.createElement("div");
  actions.className = "chat-msg-actions";
  const more = document.createElement("button");
  more.type = "button";
  more.className = "chat-act more";
  more.textContent = "⋯";
  more.title = "더보기";
  more.addEventListener("click", (e) => { e.stopPropagation(); openChatMsgMenu(msg, more); });
  actions.append(more);
  if (canDelete) {
    const trash = document.createElement("button");
    trash.type = "button";
    trash.className = "chat-act trash";
    trash.textContent = "🗑";
    trash.title = "바로 삭제 (Shift)";
    trash.addEventListener("click", (e) => { e.stopPropagation(); deleteChatMessage(msg.id, true); });
    actions.append(trash);
  }
  wrap.append(actions);
  // 우클릭도 ⋯ 메뉴와 동일하게 동작(이미지 위 우클릭은 이미지 메뉴가 stopPropagation 으로 가로챈다).
  wrap.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openChatMsgMenu(msg, null, { x: e.clientX, y: e.clientY });
  });
  return wrap;
}

function canDeleteChatMessage(msg) {
  const myId = state.auth.user?.id;
  if (msg.userId === myId) return true; // 본인 메시지
  const channel = state.channels.find((c) => c.id === state.activeChat?.channelId);
  return isChannelOwner(channel); // 대표자(또는 관리자)는 전체 삭제
}

function deleteChatMessage(msgId, immediate) {
  if (!state.activeChat) return;
  if (!immediate && !window.confirm("이 메시지를 삭제할까요?")) return;
  sendSocket({ type: "chat:delete", roomId: state.activeChat.roomId, msgId });
}

// ── 채팅 검색 (일반/정규식, 유저별·방별·날짜별) ──
let chatSearchModalEl = null;
let chatSearchDebounceTimer = null;
let chatSearchReqCounter = 0;
let chatSearchLatestReqId = 0;
let chatSearchLatestQuery = { q: "", regex: false };

function escapeRegExpClient(s) { return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function ensureChatSearchModal() {
  if (chatSearchModalEl) return;
  chatSearchModalEl = document.createElement("div");
  chatSearchModalEl.className = "modal-backdrop";
  chatSearchModalEl.id = "chatSearchModal";
  chatSearchModalEl.hidden = true;
  chatSearchModalEl.innerHTML = `
    <div class="modal chat-search-modal" role="dialog" aria-modal="true">
      <header class="modal-head">
        <h2>채팅 검색</h2>
        <button class="ghost small" data-chat-search-close="1">닫기</button>
      </header>
      <div class="modal-body chat-search-body">
        <div class="chat-search-box">
          <input type="text" id="chatSearchInput" placeholder="검색어 입력 (정규식 지원)" autocomplete="off" />
        </div>
        <div class="chat-search-filter-row">
          <label class="chat-search-regex-label"><input type="checkbox" id="chatSearchRegex" /> 정규식</label>
          <select id="chatSearchRoomSelect" class="log-filter-select"></select>
          <select id="chatSearchUserSelect" class="log-filter-select"></select>
          <input type="date" id="chatSearchFrom" class="log-filter-date" title="시작 날짜" />
          <input type="date" id="chatSearchTo" class="log-filter-date" title="끝 날짜" />
        </div>
        <p class="chat-search-hint" id="chatSearchHint">검색어를 입력하거나 필터를 선택하세요.</p>
        <ul class="chat-search-results" id="chatSearchResults"></ul>
      </div>
    </div>`;
  document.body.append(chatSearchModalEl);
  chatSearchModalEl.addEventListener("click", (e) => {
    if (e.target === chatSearchModalEl || e.target.closest("[data-chat-search-close]")) { closeChatSearchModal(); return; }
    const item = e.target.closest("[data-chat-search-jump]");
    if (item) jumpToChatMessage(item.dataset.roomId, item.dataset.chatSearchJump);
  });
  chatSearchModalEl.querySelector("#chatSearchInput").addEventListener("input", () => {
    clearTimeout(chatSearchDebounceTimer);
    chatSearchDebounceTimer = setTimeout(runChatSearch, 250);
  });
  for (const id of ["chatSearchRegex", "chatSearchRoomSelect", "chatSearchUserSelect", "chatSearchFrom", "chatSearchTo"]) {
    chatSearchModalEl.querySelector(`#${id}`).addEventListener("change", runChatSearch);
  }
}

function onChatSearchModalKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeChatSearchModal(); } }

function openChatSearchModal() {
  if (!state.activeChat) return;
  const channel = state.channels.find((c) => c.id === state.activeChat.channelId);
  if (!channel) return;
  ensureChatSearchModal();
  const roomSelect = chatSearchModalEl.querySelector("#chatSearchRoomSelect");
  roomSelect.innerHTML = '<option value="">전체 채팅방</option>' +
    (channel.rooms || []).filter((r) => r.type === "chat")
      .map((r) => `<option value="${r.id}">${escapeHtmlText(r.name)}</option>`).join("");
  roomSelect.value = state.activeChat.roomId;
  const userSelect = chatSearchModalEl.querySelector("#chatSearchUserSelect");
  const members = (channel.members || []).slice().sort((a, b) => String(a.displayName || "").localeCompare(String(b.displayName || "")));
  userSelect.innerHTML = '<option value="">전체 유저</option>' +
    members.map((m) => `<option value="${m.id}">${escapeHtmlText(m.displayName || "이름없음")}</option>`).join("");
  chatSearchModalEl.querySelector("#chatSearchInput").value = "";
  chatSearchModalEl.querySelector("#chatSearchRegex").checked = false;
  chatSearchModalEl.querySelector("#chatSearchFrom").value = "";
  chatSearchModalEl.querySelector("#chatSearchTo").value = "";
  chatSearchModalEl.querySelector("#chatSearchResults").innerHTML = "";
  chatSearchModalEl.querySelector("#chatSearchHint").textContent = "검색어를 입력하거나 필터를 선택하세요.";
  chatSearchModalEl.hidden = false;
  document.addEventListener("keydown", onChatSearchModalKey, true);
  chatSearchModalEl.querySelector("#chatSearchInput").focus();
}

function closeChatSearchModal() {
  if (!chatSearchModalEl || chatSearchModalEl.hidden) return;
  chatSearchModalEl.hidden = true;
  document.removeEventListener("keydown", onChatSearchModalKey, true);
}

function runChatSearch() {
  if (!chatSearchModalEl || !state.activeChat) return;
  const q = chatSearchModalEl.querySelector("#chatSearchInput").value.trim();
  const regex = chatSearchModalEl.querySelector("#chatSearchRegex").checked;
  const targetRoomId = chatSearchModalEl.querySelector("#chatSearchRoomSelect").value;
  const userId = chatSearchModalEl.querySelector("#chatSearchUserSelect").value;
  const fromVal = chatSearchModalEl.querySelector("#chatSearchFrom").value;
  const toVal = chatSearchModalEl.querySelector("#chatSearchTo").value;
  const from = fromVal ? new Date(`${fromVal}T00:00:00`).getTime() : 0;
  const to = toVal ? new Date(`${toVal}T23:59:59.999`).getTime() : 0;
  const hint = chatSearchModalEl.querySelector("#chatSearchHint");
  if (!q && !userId && !from && !to) {
    chatSearchModalEl.querySelector("#chatSearchResults").innerHTML = "";
    hint.textContent = "검색어를 입력하거나 필터를 선택하세요.";
    return;
  }
  if (regex) {
    try { new RegExp(q, "iu"); } catch { hint.textContent = "정규식이 올바르지 않습니다."; return; }
  }
  hint.textContent = "검색 중…";
  const reqId = ++chatSearchReqCounter;
  chatSearchLatestReqId = reqId;
  chatSearchLatestQuery = { q, regex };
  sendSocket({ type: "chat:search", roomId: state.activeChat.roomId, targetRoomId, q, regex, userId, from, to, reqId });
}

function handleChatSearchResult(message) {
  if (!chatSearchModalEl || chatSearchModalEl.hidden || message.reqId !== chatSearchLatestReqId) return;
  const results = Array.isArray(message.results) ? message.results : [];
  const { q, regex } = chatSearchLatestQuery;
  const hint = chatSearchModalEl.querySelector("#chatSearchHint");
  hint.textContent = results.length
    ? `${results.length}개 결과${message.truncated ? " (최근 순 상위 200개만 표시)" : ""}`
    : "결과가 없습니다.";
  const list = chatSearchModalEl.querySelector("#chatSearchResults");
  list.innerHTML = results.map((r) => renderChatSearchResultItem(r, q, regex)).join("");
}

function renderChatSearchResultItem(msg, q, regex) {
  const snippet = highlightChatSearchText(msg.text || "", q, regex);
  const files = Array.isArray(msg.files) && msg.files.length ? `<span class="chat-search-files">📎 ${msg.files.length}</span>` : "";
  return `<li class="chat-search-result" data-chat-search-jump="${msg.id}" data-room-id="${msg.roomId}">
    <div class="chat-search-result-head">
      <b>${escapeHtmlText(msg.name || "이름없음")}</b>
      <span class="chat-search-result-room">#${escapeHtmlText(msg.roomName || "")}</span>
      <span class="chat-search-result-time">${escapeHtmlText(formatChatTime(msg.at))}</span>
    </div>
    <div class="chat-search-result-text">${snippet}${files}</div>
  </li>`;
}

function highlightChatSearchText(text, q, regex) {
  const escaped = escapeHtmlText(text);
  if (!q) return escaped;
  try {
    const re = new RegExp(regex ? q : escapeRegExpClient(q), "giu");
    return escaped.replace(re, (m) => `<mark>${m}</mark>`);
  } catch {
    return escaped;
  }
}

// ── 채팅 서랍(사진·영상·파일·링크 모아보기) — 현재 방에 이미 로드된 state.chatMessages 기준(서버 왕복 불필요) ──
let chatDrawerModalEl = null;
let chatDrawerTab = "image";
let chatDrawerItems = []; // 지금 탭에 보이는 항목(받기 때 이름을 찾는다)
const chatDrawerPicked = new Set(); // 고른 파일 url

function ensureChatDrawerModal() {
  if (chatDrawerModalEl) return;
  chatDrawerModalEl = document.createElement("div");
  chatDrawerModalEl.className = "modal-backdrop";
  chatDrawerModalEl.id = "chatDrawerModal";
  chatDrawerModalEl.hidden = true;
  chatDrawerModalEl.innerHTML = `
    <div class="modal chat-drawer-modal" role="dialog" aria-modal="true">
      <header class="modal-head">
        <h2>서랍</h2>
        <button class="ghost small" data-chat-drawer-close="1">닫기</button>
      </header>
      <div class="chat-drawer-tabs">
        <button class="chat-drawer-tab" data-chat-drawer-tab="image" type="button">사진</button>
        <button class="chat-drawer-tab" data-chat-drawer-tab="video" type="button">영상</button>
        <button class="chat-drawer-tab" data-chat-drawer-tab="file" type="button">파일</button>
        <button class="chat-drawer-tab" data-chat-drawer-tab="link" type="button">링크</button>
      </div>
      <div class="modal-body chat-drawer-body" id="chatDrawerBody"></div>
      <div class="chat-drawer-foot" hidden>
        <span class="chat-drawer-count"></span>
        <button type="button" class="ghost small" data-chat-drawer-all="1">모두 선택</button>
        <button type="button" class="ghost small" data-chat-drawer-clear="1">선택 해제</button>
        <button type="button" class="primary small" data-chat-drawer-save="1">받기</button>
      </div>
    </div>`;
  document.body.append(chatDrawerModalEl);
  chatDrawerModalEl.addEventListener("click", (e) => {
    if (e.target === chatDrawerModalEl || e.target.closest("[data-chat-drawer-close]")) { closeChatDrawerModal(); return; }
    const tab = e.target.closest("[data-chat-drawer-tab]");
    if (tab) { chatDrawerTab = tab.dataset.chatDrawerTab; chatDrawerPicked.clear(); renderChatDrawer(); return; }
    // 고르기(사진·영상 모서리 동그라미, 파일 줄 앞 칸) — 사진 크게 보기보다 먼저 본다
    const pick = e.target.closest("[data-chat-drawer-pick]");
    if (pick) {
      e.preventDefault();
      const url = pick.dataset.chatDrawerPick;
      if (!chatDrawerPicked.delete(url)) chatDrawerPicked.add(url);
      paintChatDrawerPicks();
      return;
    }
    if (e.target.closest("[data-chat-drawer-all]")) { chatDrawerItems.forEach((it) => chatDrawerPicked.add(it.file.url)); paintChatDrawerPicks(); return; }
    if (e.target.closest("[data-chat-drawer-clear]")) { chatDrawerPicked.clear(); paintChatDrawerPicks(); return; }
    if (e.target.closest("[data-chat-drawer-save]")) { saveChatDrawerPicked(); return; }
    const jump = e.target.closest("[data-chat-drawer-jump]");
    if (jump) { jumpToChatMessage(jump.dataset.roomId, jump.dataset.chatDrawerJump); closeChatDrawerModal(); return; }
    const img = e.target.closest("[data-chat-drawer-image]");
    if (img) openImageViewer({ src: img.dataset.chatDrawerImage, title: img.dataset.chatDrawerName || "이미지" });
  });
}

function onChatDrawerModalKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeChatDrawerModal(); } }

function openChatDrawerModal() {
  if (!state.activeChat) return;
  ensureChatDrawerModal();
  chatDrawerTab = "image";
  chatDrawerPicked.clear();
  chatDrawerModalEl.hidden = false;
  renderChatDrawer();
  document.addEventListener("keydown", onChatDrawerModalKey, true);
}

function closeChatDrawerModal() {
  if (!chatDrawerModalEl || chatDrawerModalEl.hidden) return;
  chatDrawerModalEl.hidden = true;
  document.removeEventListener("keydown", onChatDrawerModalKey, true);
}

function collectChatDrawerItems() {
  const groups = { image: [], video: [], file: [], link: [] };
  const linkRe = /(https?:\/\/[^\s<]+)/g;
  for (const msg of state.chatMessages) {
    for (const f of (msg.files || [])) {
      const isImage = f.kind === "image" || /^image\//.test(f.mime || "");
      const isVideo = /^video\//.test(f.mime || "");
      groups[isImage ? "image" : isVideo ? "video" : "file"].push({ file: f, msg });
    }
    if (msg.text) {
      let m;
      while ((m = linkRe.exec(msg.text))) groups.link.push({ url: m[1], msg });
      linkRe.lastIndex = 0;
    }
  }
  return groups;
}

function renderChatDrawer() {
  if (!chatDrawerModalEl) return;
  chatDrawerModalEl.querySelectorAll("[data-chat-drawer-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.chatDrawerTab === chatDrawerTab);
  });
  const items = collectChatDrawerItems()[chatDrawerTab] || [];
  chatDrawerItems = chatDrawerTab === "link" ? [] : items;
  const body = chatDrawerModalEl.querySelector("#chatDrawerBody");
  paintChatDrawerPicks();
  if (!items.length) {
    body.innerHTML = '<p class="chat-drawer-empty">아직 없습니다.</p>';
    return;
  }
  const pick = (it) => `<span class="chat-drawer-pick" data-chat-drawer-pick="${it.file.url}" role="checkbox" aria-checked="false" aria-label="고르기" title="고르기"></span>`;
  if (chatDrawerTab === "image") {
    body.innerHTML = `<div class="chat-drawer-grid">${items.map((it) => `
      <button type="button" class="chat-drawer-thumb" data-chat-drawer-image="${it.file.url}" data-chat-drawer-name="${escapeHtmlText(it.file.name || "")}" title="${escapeHtmlText(it.file.name || "")}">
        <img src="${it.file.url}" loading="lazy" alt="${escapeHtmlText(it.file.name || "이미지")}" />${pick(it)}
      </button>`).join("")}</div>`;
  } else if (chatDrawerTab === "video") {
    body.innerHTML = `<div class="chat-drawer-grid">${items.map((it) => `
      <div class="chat-drawer-thumb chat-drawer-video">
        <video src="${it.file.url}" controls preload="metadata"></video>${pick(it)}
      </div>`).join("")}</div>`;
  } else if (chatDrawerTab === "file") {
    body.innerHTML = `<ul class="chat-drawer-list">${items.map((it) => chatDrawerRow(
      `${pick(it)}<a href="${it.file.url}" target="_blank" rel="noopener" download="${escapeHtmlText(it.file.name || "file")}" class="chat-drawer-file-link">📄 ${escapeHtmlText(it.file.name || "파일")}</a>
       <span class="chat-drawer-meta">${formatBytes(it.file.size || 0)} · ${escapeHtmlText(it.msg.name || "")} · ${escapeHtmlText(formatChatTime(it.msg.at))}</span>`,
      it.msg
    )).join("")}</ul>`;
  } else {
    body.innerHTML = `<ul class="chat-drawer-list">${items.map((it) => chatDrawerRow(
      `<a href="${escapeHtmlText(it.url)}" target="_blank" rel="noopener" class="chat-drawer-link">${escapeHtmlText(it.url)}</a>
       <span class="chat-drawer-meta">${escapeHtmlText(it.msg.name || "")} · ${escapeHtmlText(formatChatTime(it.msg.at))}</span>`,
      it.msg
    )).join("")}</ul>`;
  }
}

// 고른 표시(동그라미 체크)와 아래 받기 줄을 고른 것에 맞춘다. 다시 그리지 않아 보던 영상이 끊기지 않는다.
function paintChatDrawerPicks() {
  if (!chatDrawerModalEl) return;
  chatDrawerModalEl.querySelectorAll("[data-chat-drawer-pick]").forEach((el) => {
    const on = chatDrawerPicked.has(el.dataset.chatDrawerPick);
    el.setAttribute("aria-checked", String(on));
    el.parentElement.classList.toggle("picked", on);
  });
  const foot = chatDrawerModalEl.querySelector(".chat-drawer-foot");
  foot.hidden = !chatDrawerItems.length;
  foot.classList.remove("busy");
  foot.querySelector(".chat-drawer-count").textContent = chatDrawerPicked.size ? `${chatDrawerPicked.size}개 고름` : "동그라미를 눌러 여러 개 고르세요";
  foot.querySelector("[data-chat-drawer-save]").disabled = !chatDrawerPicked.size;
  foot.querySelector("[data-chat-drawer-clear]").hidden = !chatDrawerPicked.size;
}

// 고른 파일 받기: 하나면 그대로, 여럿이면 zip 하나로 묶는다(일렉트론은 파일마다 저장 창이 뜨므로).
async function saveChatDrawerPicked() {
  const files = chatDrawerItems.filter((it) => chatDrawerPicked.has(it.file.url)).map((it) => it.file);
  if (!files.length) return;
  const foot = chatDrawerModalEl.querySelector(".chat-drawer-foot");
  const count = foot.querySelector(".chat-drawer-count");
  foot.classList.add("busy");
  count.textContent = files.length > 1 ? `${files.length}개 묶는 중…` : "받는 중…";
  try {
    const blobs = await Promise.all(files.map(async (f) => {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(String(res.status));
      return res.blob();
    }));
    if (files.length === 1) downloadBlob(blobs[0], files[0].name || files[0].url.split("/").pop() || "file");
    else {
      // 바이트 사본은 CRC 셀 때 한 파일씩만 잡는다(50MB 영상 여럿을 통째로 복사하면 렌더러 메모리가 터진다).
      const entries = [];
      for (const [i, blob] of blobs.entries()) {
        entries.push({ name: files[i].name || files[i].url.split("/").pop() || "file", blob, crc: crc32(new Uint8Array(await blob.arrayBuffer())) });
      }
      downloadBlob(zipStore(entries), `${state.activeChat?.name || "채팅"} 서랍.zip`);
    }
    paintChatDrawerPicks();
  } catch {
    foot.classList.remove("busy");
    count.textContent = "받지 못했습니다. 다시 눌러 보세요.";
  }
}

function downloadBlob(blob, name) {
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
}

// 압축 없이(STORE) 담는 zip. entries: { name, blob, crc }. 이름은 UTF-8(한글 그대로), 같은 이름은 "이름 (2).확장자".
// shortcut: zip64 를 안 써서 4GB·파일 65535개가 한도, 서랍 파일이 그보다 커지면 zip64 를 넣는다.
let crc32Table = null;
function crc32(bytes) {
  crc32Table ||= Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let c = 0xffffffff;
  for (const b of bytes) c = crc32Table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zipStore(entries) {
  const enc = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const used = new Set();
  const parts = [], central = [];
  let offset = 0;
  for (const { name, blob, crc } of entries) {
    let unique = String(name).replace(/[\\/]/g, "_");
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = String(name).replace(/[\\/]/g, "_").replace(/(\.[^.]*)?$/, ` (${n})$1`);
    used.add(unique.toLowerCase());
    const nameBytes = enc.encode(unique);
    const local = new DataView(new ArrayBuffer(30));
    const dir = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true); // 만든 버전
    // 공통 칸: 필요 버전 20 · 플래그 0x0800(UTF-8 이름) · 방식 0(STORE) · 시각 · CRC · 크기 · 이름 길이
    for (const [view, at] of [[local, 4], [dir, 6]]) {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true);
      view.setUint16(at + 6, time, true);
      view.setUint16(at + 8, date, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, blob.size, true);
      view.setUint32(at + 18, blob.size, true);
      view.setUint16(at + 22, nameBytes.length, true);
    }
    dir.setUint32(42, offset, true);
    parts.push(local, nameBytes, blob);
    central.push(dir, nameBytes);
    offset += 30 + nameBytes.length + blob.size;
  }
  const dirSize = central.reduce((sum, p) => sum + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

function chatDrawerRow(innerHtml, msg) {
  return `<li class="chat-drawer-row">
    ${innerHtml}
    <button type="button" class="chat-drawer-jump-btn" data-chat-drawer-jump="${msg.id}" data-room-id="${msg.roomId}" title="메시지로 이동">↩</button>
  </li>`;
}

// ── 자기 메시지 수정(인라인 편집) ──
let chatEditingId = "";

function startEditChatMessage(msgId) {
  chatEditingId = msgId;
  renderChatMessages();
  const ta = document.querySelector(`.chat-edit-box[data-edit-id="${CSS.escape(msgId)}"] textarea`);
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); autoResizeEl(ta); }
}

function cancelEditChatMessage() {
  if (!chatEditingId) return;
  chatEditingId = "";
  renderChatMessages();
}

function saveEditChatMessage(msgId, text) {
  const trimmed = String(text || "").replace(/\s+$/, "");
  const msg = state.chatMessages.find((m) => m.id === msgId);
  if (!trimmed) { setChatHint("빈 메시지로 수정할 수 없습니다. (지우려면 삭제를 쓰세요)"); return; }
  if (msg && trimmed === msg.text) { cancelEditChatMessage(); return; } // 변경 없음
  sendSocket({
    type: "chat:edit",
    roomId: state.activeChat.roomId,
    msgId,
    text: trimmed,
    mentions: collectChatMentionIds(trimmed),
  });
  chatEditingId = "";
  renderChatMessages();
}

function buildChatEditor(msg) {
  const box = document.createElement("div");
  box.className = "chat-edit-box";
  box.dataset.editId = msg.id;
  const ta = document.createElement("textarea");
  ta.className = "chat-edit-input";
  ta.value = msg.text || "";
  ta.rows = 1;
  ta.addEventListener("input", () => autoResizeEl(ta));
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !isAndroidApp()) { e.preventDefault(); saveEditChatMessage(msg.id, ta.value); }
    else if (e.key === "Escape") { e.preventDefault(); cancelEditChatMessage(); }
  });
  const actions = document.createElement("div");
  actions.className = "chat-edit-actions";
  const hint = document.createElement("span");
  hint.className = "chat-edit-hint";
  hint.textContent = isAndroidApp() ? "" : "Enter 저장 · Esc 취소";
  const cancel = document.createElement("button");
  cancel.type = "button"; cancel.className = "ghost small"; cancel.textContent = "취소";
  cancel.addEventListener("click", cancelEditChatMessage);
  const save = document.createElement("button");
  save.type = "button"; save.className = "primary small"; save.textContent = "저장";
  save.addEventListener("click", () => saveEditChatMessage(msg.id, ta.value));
  actions.append(hint, cancel, save);
  box.append(ta, actions);
  return box;
}

function autoResizeEl(el) {
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 200) + "px";
}

function openChatMsgMenu(msg, anchor, pos) {
  const items = [];
  if (msg.text) {
    items.push({ label: "복사", action: () => copyTextToClipboard(msg.text) });
  }
  if (msg.text && msg.userId === state.auth.user?.id && state.activeChat?.writable) {
    items.push({ label: "수정", action: () => startEditChatMessage(msg.id) });
  }
  if (canDeleteChatMessage(msg)) {
    items.push({ label: "삭제", danger: true, action: () => deleteChatMessage(msg.id, false) });
  }
  if (!items.length) return;
  let at = pos;
  if (!at && anchor) { const r = anchor.getBoundingClientRect(); at = { x: r.left, y: r.bottom + 4 }; }
  openChatContextMenu(items, at || { x: 0, y: 0 });
}

// 공용 컨텍스트 메뉴(메시지 ⋯ / 이미지 우클릭·⋯ 공용)
// 이전에는 close 리스너를 { once:true } 로 걸어, 메뉴가 열린 상태에서 다시 우클릭하면
// 남아있던 contextmenu 리스너가 "새로 연" 메뉴를 곧바로 닫아 첫 1회만 보이는 버그가 있었다.
// → 열 때 등록한 리스너를 close 시 반드시 정리(chatCtxCleanup)하도록 바꿔 재우클릭도 정상 동작.
let chatCtxCleanup = null;
function openChatContextMenu(items, pos) {
  closeChatContextMenu();
  const menu = document.createElement("div");
  menu.className = "chat-msg-menu";
  menu.id = "chatContextMenu";
  for (const it of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-msg-menu-item" + (it.danger ? " danger" : "");
    btn.textContent = it.label;
    btn.addEventListener("click", (e) => { e.stopPropagation(); closeChatContextMenu(); it.action(); });
    menu.append(btn);
  }
  document.body.append(menu);
  // 화면 밖으로 나가지 않게 위치 보정
  const mw = menu.offsetWidth || 150;
  const mh = menu.offsetHeight || 80;
  const left = Math.max(8, Math.min(pos.x, window.innerWidth - mw - 8));
  const top = Math.max(8, Math.min(pos.y, window.innerHeight - mh - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const close = () => closeChatContextMenu();
  // 메뉴 안 빈 곳·슬라이더 클릭은 닫지 않는다(항목은 스스로 닫는다).
  const onClick = (e) => { if (!menu.contains(e.target)) close(); };
  // 터치: 키보드가 내려가며 생기는 resize·scroll 에 메뉴가 바로 사라지므로, 대신 메뉴 밖을 누르면 닫는다
  // (사용자 스크롤도 늘 pointerdown 으로 시작한다).
  const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
  const onOutside = (e) => { if (!menu.contains(e.target)) close(); };
  setTimeout(() => {
    document.addEventListener("click", onClick);
    document.addEventListener("contextmenu", close);
    if (touch) document.addEventListener("pointerdown", onOutside);
    else {
      window.addEventListener("scroll", close, true);
      window.addEventListener("resize", close);
    }
    chatCtxCleanup = () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("contextmenu", close);
      document.removeEventListener("pointerdown", onOutside);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, 0);
}

function closeChatContextMenu() {
  if (chatCtxCleanup) { chatCtxCleanup(); chatCtxCleanup = null; }
  document.getElementById("chatContextMenu")?.remove();
}

async function copyTextToClipboard(text) {
  // 일렉트론 앱은 비보안(http) 컨텍스트라 navigator.clipboard 가 없거나 거부됨 → execCommand 폴백.
  try {
    await writeTextToClipboard(text);
    setChatHint("복사했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  } catch {
    try {
      copyTextWithFallback(text);
      setChatHint("복사했습니다.");
      setTimeout(() => setChatHint(""), 1500);
    } catch {
      setChatHint("복사에 실패했습니다.");
    }
  }
}

// 이미지 저장: blob으로 받아 다운로드(같은 서버 origin이라 CORS 문제 없음)
async function saveChatImage(src, name) {
  try {
    const res = await fetch(src);
    downloadBlob(await res.blob(), name || src.split("/").pop() || "image");
  } catch {
    setChatHint("이미지를 저장하지 못했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  }
}

// 이미지 복사: 클립보드는 PNG만 안정적으로 지원 → 필요시 캔버스로 PNG 변환
async function copyChatImage(src) {
  try {
    const res = await fetch(src);
    let blob = await res.blob();
    if (blob.type !== "image/png") blob = await imageBlobToPng(blob);
    // 일렉트론 앱: 비보안 컨텍스트라 navigator.clipboard가 막히므로 네이티브 브리지 사용
    if (window.voiceDesktop?.copyImage) {
      const dataUrl = await blobToDataUrl(blob);
      const r = await window.voiceDesktop.copyImage(dataUrl);
      if (!r?.ok) throw new Error(r?.error || "copy failed");
    } else {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    }
    setChatHint("이미지를 복사했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  } catch {
    setChatHint("이미지 복사에 실패했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  }
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(blob);
  });
}

// 이미지 컨텍스트 메뉴(⋯ 버튼·우클릭 공용): 저장 / 복사 / 크게 보기 / 새 탭
function openChatImageMenu(url, file, pos) {
  openChatContextMenu([
    { label: "이미지 저장", action: () => saveChatImage(url, file.name) },
    { label: "이미지 복사", action: () => copyChatImage(url) },
    { label: "크게 보기", action: () => openImageViewer({ src: url, title: file.name || "이미지" }) },
    { label: "새 탭에서 열기", action: () => window.open(url, "_blank", "noopener") },
  ], pos);
}

function imageBlobToPng(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d").drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob((out) => out ? resolve(out) : reject(new Error("convert failed")), "image/png");
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("load failed")); };
    img.src = url;
  });
}

// 채팅 메시지 텍스트: 이스케이프 후 코드블록/헤딩/인용/리스트/인라인 서식만 허용(XSS 안전).
// 언어 태그(```cs 등)와 # 헤딩, > 인용, - / 1. 리스트, --- 구분선, :이모지: 를 지원한다.
function renderChatText(src, emojiMap, mentionIds) {
  const map = emojiMap || activeChatEmojiMap();
  const str = String(src || "");
  // 1) 코드펜스(``` 또는 ```lang)를 먼저 분리해 블록으로 보호한다.
  const fence = /```([a-zA-Z0-9+#._-]*)\n([\s\S]*?)```|```([\s\S]*?)```/g;
  const segments = []; // { code:bool, lang, value }
  let last = 0;
  let m;
  while ((m = fence.exec(str))) {
    if (m.index > last) segments.push({ code: false, value: str.slice(last, m.index) });
    if (m[2] !== undefined) segments.push({ code: true, lang: (m[1] || "").toLowerCase(), value: m[2].replace(/\n$/, "") });
    else segments.push({ code: true, lang: "", value: (m[3] || "").replace(/^\n/, "").replace(/\n$/, "") });
    last = fence.lastIndex;
  }
  if (last < str.length) segments.push({ code: false, value: str.slice(last) });
  if (!segments.length) return "";

  const out = [];
  for (const seg of segments) {
    if (seg.code) {
      const langTag = seg.lang ? `<span class="chat-code-lang">${escapeHtmlText(seg.lang)}</span>` : "";
      out.push(`<pre class="chat-code"${seg.lang ? ` data-lang="${escapeHtmlText(seg.lang)}"` : ""}>${langTag}<code>${highlightCode(seg.value, seg.lang)}</code></pre>`);
      continue;
    }
    out.push(renderChatBlocks(seg.value.replace(/^\n+/, "").replace(/\n+$/, ""), map, mentionIds));
  }
  return out.join("");
}

// 코드펜스 사이의 일반 텍스트를 블록(헤딩/인용/리스트/문단) 단위로 렌더한다.
function renderChatBlocks(text, map, mentionIds) {
  if (!text) return "";
  const lines = text.split("\n");
  const html = [];
  let list = null;      // "ul" | "ol" | null
  let para = [];        // 연속된 일반 줄(문단) 버퍼
  const flushList = () => { if (list) { html.push(`</${list}>`); list = null; } };
  const flushPara = () => {
    if (para.length) { html.push(`<p>${para.map((l) => inlineChat(l, map, mentionIds)).join("<br>")}</p>`); para = []; }
  };
  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    const hr = /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (heading) {
      flushPara(); flushList();
      const lv = heading[1].length;
      html.push(`<h${lv} class="chat-h">${inlineChat(heading[2], map, mentionIds)}</h${lv}>`);
    } else if (hr) {
      flushPara(); flushList(); html.push('<hr class="chat-hr" />');
    } else if (quote) {
      flushPara(); flushList();
      html.push(`<blockquote class="chat-quote">${inlineChat(quote[1], map, mentionIds)}</blockquote>`);
    } else if (ul) {
      flushPara();
      if (list !== "ul") { flushList(); html.push('<ul class="chat-list">'); list = "ul"; }
      html.push(`<li>${inlineChat(ul[1], map, mentionIds)}</li>`);
    } else if (ol) {
      flushPara();
      if (list !== "ol") { flushList(); html.push('<ol class="chat-list">'); list = "ol"; }
      html.push(`<li>${inlineChat(ol[1], map, mentionIds)}</li>`);
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara(); flushList();
  return html.join("");
}

// 채팅용 인라인 서식(굵게/기울임/취소선/인라인코드/링크/커스텀 이모지).
// inlineMarkdown 은 이미 이스케이프된 문자열을 받도록 설계돼 있어 먼저 escape 한다(XSS 안전).
function inlineChat(str, map, mentionIds) {
  const protectedMentions = protectChatMentions(String(str || "").replace(/[\u0000-\u0002]/g, ""), mentionIds); // 자리표시자 문자 위조 방지
  let out = inlineMarkdown(escapeHtmlText(protectedMentions.text));
  out = replaceCustomEmoji(out, map);
  out = out.replace(/\u0002MENTION(\d+)\u0002/g, (whole, index) => protectedMentions.html[Number(index)] || whole);
  return out;
}

function regexEscape(text) {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function activeChatMentionMembers(mentionIds) {
  const channel = activeChatChannel();
  const allowed = Array.isArray(mentionIds) ? new Set(mentionIds) : null;
  return (channel?.members || [])
    .filter((member) => member?.id && member.displayName && (!allowed || allowed.has(member.id)))
    .slice()
    .sort((a, b) => String(b.displayName).length - String(a.displayName).length);
}

// 맨션을 마크다운 파싱 전에 자리표시자로 보호해 닉네임 안의 *, _, [] 등이 문법으로 해석되지 않게 한다.
function protectChatMentions(value, mentionIds) {
  let text = String(value || "");
  const html = [];
  for (const special of ["everyone", "here"]) {
    const re = new RegExp(`(^|[\\s([{])@${special}(?=$|[\\s.,!?…:;)\\]}>])`, "giu");
    text = text.replace(re, (whole, prefix) => {
      const index = html.length;
      html.push(`<span class="chat-mention chat-mention-special">@${special}</span>`);
      return `${prefix}MENTION${index}`;
    });
  }
  for (const member of activeChatMentionMembers(mentionIds)) {
    const name = String(member.displayName || "");
    if (!name) continue;
    const re = new RegExp(`(^|[\\s([{])@${regexEscape(name)}(?=$|[\\s.,!?…:;)\\]}>])`, "gu");
    text = text.replace(re, (whole, prefix) => {
      const index = html.length;
      html.push(`<span class="chat-mention" data-profile-user="${escapeHtmlText(member.id)}">@${escapeHtmlText(name)}</span>`);
      return `${prefix}\u0002MENTION${index}\u0002`;
    });
  }
  return { text, html };
}

function collectChatMentionIds(value) {
  const found = [];
  const text = String(value || "");
  for (const member of activeChatMentionMembers()) {
    const name = String(member.displayName || "");
    if (!name) continue;
    const re = new RegExp(`(^|[\\s([{])@${regexEscape(name)}(?=$|[\\s.,!?…:;)\\]}>])`, "u");
    if (re.test(text) && !found.includes(member.id)) found.push(member.id);
  }
  return found;
}

const chatMentionState = { items: [], index: 0, start: -1, end: -1 };

function closeChatMentionMenu() {
  chatMentionState.items = [];
  chatMentionState.index = 0;
  chatMentionState.start = -1;
  chatMentionState.end = -1;
  if (dom.chatMentionMenu) {
    dom.chatMentionMenu.hidden = true;
    dom.chatMentionMenu.innerHTML = "";
  }
}

// @everyone(전체)·@here(현재 접속중) — 서버(cleanChatMentions)가 실제 대상 id 목록을 권위 있게 재계산한다.
const CHAT_MENTION_SPECIALS = [
  { id: "__everyone__", displayName: "everyone", special: "everyone", icon: "📢", label: "전체", hint: "채널의 모든 멤버" },
  { id: "__here__", displayName: "here", special: "here", icon: "🟢", label: "현재 접속중", hint: "지금 온라인인 멤버" },
];

function updateChatMentionMenu() {
  const input = dom.chatInput;
  const menu = dom.chatMentionMenu;
  if (!input || !menu || input.disabled || !state.activeChat) { closeChatMentionMenu(); return; }
  const caret = input.selectionStart ?? input.value.length;
  if (caret !== (input.selectionEnd ?? caret)) { closeChatMentionMenu(); return; }
  const before = input.value.slice(0, caret);
  const match = before.match(/(?:^|\s)@([^\s@]{0,24})$/u);
  if (!match) { closeChatMentionMenu(); return; }
  const query = (match[1] || "").toLocaleLowerCase("ko");
  const specials = CHAT_MENTION_SPECIALS.filter((s) => !query || s.displayName.startsWith(query) || s.label.includes(query));
  const members = activeChatMentionMembers()
    .filter((member) => {
      const name = String(member.displayName || "").toLocaleLowerCase("ko");
      const code = String(member.code || "").toLocaleLowerCase("ko");
      return !query || name.includes(query) || code.startsWith(query.replace(/^#/, ""));
    });
  const items = [...specials, ...members].slice(0, 8);
  if (!items.length) { closeChatMentionMenu(); return; }
  chatMentionState.items = items;
  chatMentionState.index = Math.min(chatMentionState.index, items.length - 1);
  chatMentionState.start = caret - match[1].length - 1;
  chatMentionState.end = caret;
  renderChatMentionMenu();
}

function renderChatMentionMenu() {
  const menu = dom.chatMentionMenu;
  if (!menu || !chatMentionState.items.length) { closeChatMentionMenu(); return; }
  menu.innerHTML = "";
  chatMentionState.items.forEach((member, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-mention-option" + (index === chatMentionState.index ? " active" : "");
    button.dataset.mentionIndex = String(index);
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(index === chatMentionState.index));
    const avatar = document.createElement("span");
    avatar.className = "account-avatar small";
    if (member.special) { avatar.classList.add("special"); avatar.textContent = member.icon; }
    else setAvatar(avatar, member);
    const label = document.createElement("span");
    label.className = "chat-mention-option-label";
    const name = document.createElement("b");
    name.textContent = member.special ? `@${member.label}` : (member.displayName || "이름없음");
    const code = document.createElement("em");
    code.textContent = member.special ? member.hint : `#${member.code || "----"}`;
    label.append(name, code);
    button.append(avatar, label);
    menu.append(button);
  });
  menu.hidden = false;
}

function insertChatMention(index = chatMentionState.index) {
  const input = dom.chatInput;
  const member = chatMentionState.items[index];
  if (!input || !member || chatMentionState.start < 0) return;
  const mention = `@${member.displayName} `;
  const start = chatMentionState.start;
  const end = chatMentionState.end;
  input.setRangeText(mention, start, end, "end");
  input.focus();
  closeChatMentionMenu();
  onChatInput();
}

function handleChatMentionKeydown(event) {
  if (!chatMentionState.items.length || dom.chatMentionMenu?.hidden) return false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    chatMentionState.index = (chatMentionState.index + step + chatMentionState.items.length) % chatMentionState.items.length;
    renderChatMentionMenu();
    return true;
  }
  if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
    event.preventDefault();
    insertChatMention();
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    closeChatMentionMenu();
    return true;
  }
  return false;
}

// :name: 토큰을 커스텀 이모지 이미지로 치환(코드/링크 자리표시자는 건드리지 않음).
function replaceCustomEmoji(html, map) {
  if (!map) return html;
  // 태그 바깥 글자만 바꾼다 — 링크 주소(href) 안의 :name: 을 바꾸면 속성이 끊겨 target·rel 이 빠진다.
  return html.split(/(<[^>]*>)/).map((part, i) => (i % 2 ? part : part.replace(/:([a-zA-Z0-9_+-]{1,32}):/g, (whole, name) => {
    const url = map[name];
    if (!url) return whole;
    return `<img class="chat-emoji" src="${escapeHtmlText(url)}" alt=":${escapeHtmlText(name)}:" title=":${escapeHtmlText(name)}:" draggable="false" />`;
  }))).join("");
}

// 이모지만 있는 메시지인지(디스코드식 "점보 이모지" 판정). 텍스트가 섞이면 false.
// 커스텀 이모지(:name:)와 유니코드 이모지를 모두 세고, 너무 많으면(27개 초과) 크게 키우지 않는다.
const UNICODE_EMOJI_RE = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|︎|‍|⃣|\p{Emoji_Modifier}|\p{Extended_Pictographic}|\p{Regional_Indicator})*/gu;
function chatEmojiOnly(src, emojiMap) {
  const str = String(src || "");
  if (!str.trim() || str.includes("```")) return false;
  const map = emojiMap || activeChatEmojiMap();
  let count = 0;
  let rest = str.replace(/:([a-zA-Z0-9_+-]{1,32}):/g, (whole, name) => {
    if (!map[name]) return whole;
    count += 1;
    return "";
  });
  rest = rest.replace(UNICODE_EMOJI_RE, () => { count += 1; return ""; });
  if (!count || count > 27) return false;
  return rest.trim() === "";
}

// 현재 보고 있는 채팅방이 속한 채널의 커스텀 이모지 맵 { name: url }.
function activeChatEmojiMap() {
  const ch = state.channels.find((c) => c.id === state.activeChat?.channelId);
  return emojiMapOf(ch);
}
function emojiMapOf(channel) {
  const map = Object.create(null); // :constructor: 같은 상속 속성 이름이 이모지로 잡히지 않게
  for (const e of (channel?.emojis || [])) if (e && e.name && e.url) map[e.name] = e.url;
  return map;
}

function renderChatFile(file) {
  const url = String(file.url || "");
  const isImage = file.kind === "image" || /^image\//.test(file.mime || "");
  if (isImage) {
    const box = document.createElement("div");
    box.className = "chat-image-wrap";
    const img = document.createElement("img");
    img.className = "chat-image";
    img.loading = "lazy";
    img.alt = file.name || "이미지";
    img.src = url;
    // 클릭 → 라이트박스로 크게 보기
    img.addEventListener("click", (e) => { e.preventDefault(); openImageViewer({ src: url, title: file.name || "이미지" }); });
    box.append(img);
    // ⋯ 버튼(우클릭이 막힌 환경/터치에서도 저장·복사 가능)
    const more = document.createElement("button");
    more.type = "button";
    more.className = "chat-image-more";
    more.textContent = "⋯";
    more.title = "더보기";
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = more.getBoundingClientRect();
      openChatImageMenu(url, file, { x: r.right - 4, y: r.bottom + 4 });
    });
    box.append(more);
    // 우클릭 → ⋯ 와 동일한 이미지 메뉴(메시지 우클릭보다 우선하도록 stopPropagation)
    box.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openChatImageMenu(url, file, { x: e.clientX, y: e.clientY });
    });
    return box;
  }
  const a = document.createElement("a");
  a.className = "chat-file";
  a.href = url;
  a.download = file.name || "file";
  a.target = "_blank";
  a.rel = "noopener";
  const icon = document.createElement("span");
  icon.className = "chat-file-icon";
  icon.textContent = "📄";
  const info = document.createElement("span");
  info.className = "chat-file-info";
  const name = document.createElement("b");
  name.textContent = file.name || "파일";
  const size = document.createElement("em");
  size.textContent = formatBytes(file.size || 0);
  info.append(name, size);
  a.append(icon, info);
  return a;
}

function formatChatTime(at) {
  if (!at) return "";
  const d = new Date(at);
  const now = new Date();
  const time = d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === now.toDateString()) return `오늘 ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `어제 ${time}`;
  return `${d.toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" })} ${time}`;
}

function formatBytes(n) {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = n;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value.toFixed(i === 0 || value >= 10 ? 0 : 1)} ${units[i]}`;
}

function isChatNearBottom() {
  const el = dom.chatScroll;
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function scrollChatToBottom() {
  const el = dom.chatScroll;
  if (el) el.scrollTop = el.scrollHeight;
}

// 이미지는 비동기로 늦게 로드돼 scrollChatToBottom 시점엔 아직 스크롤 높이에 안 잡혀 아래에 못 붙는다.
// 로드 완료 후 한 번 더 붙인다.
function scrollChatToBottomSettled() {
  scrollChatToBottom();
  dom.chatMessages?.querySelectorAll(".chat-image").forEach((img) => {
    if (!img.complete) img.addEventListener("load", scrollChatToBottom, { once: true });
  });
  if (state.pendingChatScrollMsgId) {
    const id = state.pendingChatScrollMsgId;
    state.pendingChatScrollMsgId = "";
    scrollToChatMessage(id);
  }
}

// 검색 결과 클릭 등으로 특정 메시지로 이동한다. 지금 열려 있는 방이면 바로 스크롤,
// 다른 방이면 openChatRoom 뒤 chat:history 수신 시(scrollChatToBottomSettled)까지 대기시킨다.
function jumpToChatMessage(roomId, msgId) {
  closeChatSearchModal();
  if (state.activeChat?.roomId === roomId) {
    scrollToChatMessage(msgId);
    return;
  }
  state.pendingChatScrollMsgId = msgId;
  openChatRoom(roomId);
}

function scrollToChatMessage(msgId) {
  const el = dom.chatMessages?.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.add("chat-msg-flash");
  setTimeout(() => el.classList.remove("chat-msg-flash"), 1600);
}

// ── 입력 중 표시 ──
function handleChatTyping(message) {
  if (!state.activeChat || message.roomId !== state.activeChat.roomId) return;
  if (message.userId === state.auth.user?.id) return;
  const existing = state.chatTypers.get(message.userId);
  if (existing?.timer) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    state.chatTypers.delete(message.userId);
    renderChatTyping();
  }, CHAT_TYPING_TTL);
  state.chatTypers.set(message.userId, { name: message.name, timer });
  renderChatTyping();
}

function removeChatTyper(userId) {
  const entry = state.chatTypers.get(userId);
  if (entry?.timer) clearTimeout(entry.timer);
  if (state.chatTypers.delete(userId)) renderChatTyping();
}

function clearChatTypers() {
  for (const entry of state.chatTypers.values()) if (entry.timer) clearTimeout(entry.timer);
  state.chatTypers.clear();
  renderChatTyping();
}

function renderChatTyping() {
  if (!dom.chatTyping) return;
  const names = [...state.chatTypers.values()].map((e) => e.name).filter(Boolean);
  if (!names.length) {
    dom.chatTyping.textContent = "";
    dom.chatTyping.classList.remove("active");
    return;
  }
  let text;
  if (names.length === 1) text = `${names[0]}님이 입력 중…`;
  else if (names.length === 2) text = `${names[0]}, ${names[1]}님이 입력 중…`;
  else text = `${names.length}명이 입력 중…`;
  dom.chatTyping.textContent = text;
  dom.chatTyping.classList.add("active");
}

// ── 전송 ──
function sendChatMessage() {
  if (!state.activeChat) return;
  if (state.chatPendingFiles.some((f) => f.uploading)) {
    setChatHint("파일 업로드가 끝난 뒤 보낼 수 있습니다.");
    return;
  }
  const text = (dom.chatInput?.value || "").replace(/\s+$/, "");
  const files = state.chatPendingFiles
    .filter((f) => f.url)
    .map((f) => ({ url: f.url, name: f.name, size: f.size, mime: f.mime, kind: f.kind }));
  if (!text && !files.length) return;
  sendSocket({ type: "chat:send", roomId: state.activeChat.roomId, text, files, mentions: collectChatMentionIds(text) });
  if (dom.chatInput) { dom.chatInput.value = ""; autoResizeChatInput(); }
  closeChatMentionMenu();
  clearChatInputPreview();
  for (const f of state.chatPendingFiles) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
  state.chatPendingFiles = [];
  renderChatAttachments();
  setChatHint("");
  state.chatTypingSentAt = 0;
  dom.chatInput?.focus();
}

function onChatInput() {
  autoResizeChatInput();
  updateChatMentionMenu();
  updateChatInputPreview();
  const now = Date.now();
  if (state.activeChat && now - state.chatTypingSentAt > 2500) {
    state.chatTypingSentAt = now;
    sendSocket({ type: "chat:typing", roomId: state.activeChat.roomId });
  }
}

// 입력창 아래에 마크다운/이모지가 어떻게 보일지 실시간 미리보기.
// 서식 문법이나 커스텀 이모지가 들어있을 때만 표시(평범한 한 줄은 방해되지 않게 숨김).
const CHAT_MD_HINT = /(\*\*|__|~~|`|^#{1,6}\s|^>\s|^\s*[-*+]\s|^\s*\d+\.\s|\[[^\]]+\]\(https?:|:[a-zA-Z0-9_+-]{1,32}:)/m;
function updateChatInputPreview() {
  const box = dom.chatInputPreview;
  if (!box) return;
  const raw = dom.chatInput?.value || "";
  const map = activeChatEmojiMap();
  const hasEmoji = /:([a-zA-Z0-9_+-]{1,32}):/.test(raw) && Object.keys(map).length > 0;
  const mentions = collectChatMentionIds(raw);
  if (!raw.trim() || (!CHAT_MD_HINT.test(raw) && !hasEmoji && !mentions.length)) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.innerHTML = renderChatText(raw, map, mentions);
  hydrateLinkImagePreviews(box);
  box.classList.toggle("jumbo", chatEmojiOnly(raw, map));
  box.hidden = false;
}

function clearChatInputPreview() {
  if (dom.chatInputPreview) { dom.chatInputPreview.hidden = true; dom.chatInputPreview.innerHTML = ""; }
}

function autoResizeChatInput() {
  const el = dom.chatInput;
  if (!el) return;
  el.style.height = "auto";
  // 채팅 칸이 아직 숨겨져 있으면(메모 옆 채팅을 여는 순간 등) scrollHeight 가 0 이라 높이가 0 으로 박혀 글씨가 잘린다.
  if (!el.scrollHeight) { el.style.height = ""; return; }
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}

function setChatHint(text) {
  if (dom.chatComposerHint) dom.chatComposerHint.textContent = text || "";
}

// ── 파일 첨부/업로드 ──
async function handleChatFiles(fileList) {
  if (!state.activeChat) return;
  const ch = activeChatChannel();
  if (!canAttachCh(ch)) { setChatHint("파일을 첨부할 권한이 없어요."); return; }
  for (const file of [...fileList]) {
    if (state.chatPendingFiles.length >= CHAT_MAX_FILES) {
      setChatHint(`한 번에 최대 ${CHAT_MAX_FILES}개까지 첨부할 수 있습니다.`);
      break;
    }
    if (file.size > CHAT_UPLOAD_MAX) {
      setChatHint(`${file.name}: 50MB를 넘어 첨부할 수 없습니다.`);
      continue;
    }
    const isImage = (file.type || "").startsWith("image/");
    const entry = {
      name: file.name,
      size: file.size,
      mime: file.type || "application/octet-stream",
      kind: isImage ? "image" : "file",
      uploading: true,
      progress: 0,
      url: "",
      // 업로드 완료 전에도 로컬 미리보기를 보여주기 위한 objectURL
      previewUrl: isImage ? URL.createObjectURL(file) : "",
    };
    state.chatPendingFiles.push(entry);
    renderChatAttachments();
    setChatHint("");
    try {
      const result = await uploadChatFile(file, (p) => { entry.progress = p; renderChatAttachments(); });
      entry.url = result.url;
      entry.size = Number.isFinite(result.size) ? result.size : entry.size;
      entry.mime = result.mime || entry.mime;
      entry.uploading = false;
      renderChatAttachments();
    } catch (error) {
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
      state.chatPendingFiles = state.chatPendingFiles.filter((f) => f !== entry);
      renderChatAttachments();
      setChatHint(error.message || "업로드에 실패했습니다.");
    }
  }
}

function uploadChatFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const token = state.auth.token;
    if (!token) { reject(new Error("로그인이 필요합니다.")); return; }
    const xhr = new XMLHttpRequest();
    // 토큰은 URL(프록시 접속 로그에 남음) 대신 헤더로 보낸다.
    xhr.open("POST", `${serverUrl}/upload`);
    xhr.setRequestHeader("x-auth-token", token);
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.url) resolve(data);
      else reject(new Error(data.error || `업로드 실패 (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("업로드 중 네트워크 오류가 발생했습니다."));
    xhr.send(file);
  });
}

function renderChatAttachments() {
  const box = dom.chatAttachments;
  if (!box) return;
  box.innerHTML = "";
  if (!state.chatPendingFiles.length) { box.hidden = true; return; }
  box.hidden = false;
  for (const f of state.chatPendingFiles) {
    const chip = document.createElement("div");
    chip.className = "chat-attach-chip" + (f.uploading ? " uploading" : "");
    // 이미지는 썸네일 미리보기를 함께 표시
    if (f.kind === "image" && (f.previewUrl || f.url)) {
      chip.classList.add("has-thumb");
      const thumb = document.createElement("img");
      thumb.className = "chat-attach-thumb";
      thumb.src = f.previewUrl || f.url;
      thumb.alt = f.name || "이미지";
      thumb.title = "클릭하면 크게 보고 자를 수 있어요";
      // 클릭 → 크게 보기 + 크롭. 크롭 시 대기 파일을 잘린 이미지로 교체.
      thumb.addEventListener("click", () => openAttachmentCropper(f));
      chip.append(thumb);
    }
    const label = document.createElement("span");
    label.className = "chat-attach-name";
    label.textContent = f.uploading
      ? `${f.name} · ${Math.round((f.progress || 0) * 100)}%`
      : `${f.name} · ${formatBytes(f.size)}`;
    chip.append(label);
    if (!f.uploading) {
      const remove = document.createElement("button");
      remove.className = "chat-attach-remove";
      remove.type = "button";
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        state.chatPendingFiles = state.chatPendingFiles.filter((x) => x !== f);
        renderChatAttachments();
      });
      chip.append(remove);
    }
    box.append(chip);
  }
}

// 첨부 미리보기 이미지 → 크게 보기 + 크롭. 업로드 중이면 크롭 없이 크게 보기만.
function openAttachmentCropper(entry) {
  const src = entry.previewUrl || entry.url;
  if (!src) return;
  if (entry.uploading) {
    openImageViewer({ src, title: entry.name || "이미지" });
    return;
  }
  const png = (entry.mime || "").includes("png");
  openImageViewer({
    src,
    title: entry.name || "이미지",
    crop: true,
    maxOut: 2560, // 너무 큰 원본은 적당히 축소
    applyLabel: "자르기 적용",
    outputType: png ? "image/png" : "image/jpeg",
    quality: 0.92,
    onApply: (blob) => applyCroppedAttachment(entry, blob),
  });
}

// 크롭 결과 blob 으로 대기 파일을 교체하고 다시 업로드한다.
async function applyCroppedAttachment(entry, blob) {
  if (!state.chatPendingFiles.includes(entry)) return;
  const base = (entry.name || "image").replace(/\.[^./\\]+$/, "");
  const ext = blob.type === "image/png" ? "png" : "jpg";
  const file = new File([blob], `${base}.${ext}`, { type: blob.type });
  if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
  entry.previewUrl = URL.createObjectURL(blob);
  entry.name = file.name;
  entry.mime = blob.type;
  entry.size = blob.size;
  entry.uploading = true;
  entry.progress = 0;
  entry.url = "";
  renderChatAttachments();
  try {
    const result = await uploadChatFile(file, (p) => { entry.progress = p; renderChatAttachments(); });
    entry.url = result.url;
    entry.size = Number.isFinite(result.size) ? result.size : entry.size;
    entry.mime = result.mime || entry.mime;
    entry.uploading = false;
    renderChatAttachments();
  } catch (error) {
    entry.uploading = false;
    renderChatAttachments();
    setChatHint(error.message || "자른 이미지 업로드에 실패했습니다.");
  }
}

function bindChatEvents() {
  dom.chatSendButton?.addEventListener("click", sendChatMessage);
  dom.chatEmojiButton?.addEventListener("click", (e) => { e.stopPropagation(); toggleEmojiPicker(); });
  dom.chatMessages?.addEventListener("click", (event) => {
    const target = event.target?.closest?.("[data-profile-user]");
    if (!target) return;
    const msgEl = target.closest(".chat-group");
    const name = msgEl?.querySelector(".chat-msg-name")?.textContent || "";
    openProfileCard(target.dataset.profileUser, target, { id: target.dataset.profileUser, displayName: name, code: "----" });
  });
  dom.chatInput?.addEventListener("input", onChatInput);
  dom.chatInput?.addEventListener("keydown", (event) => {
    if (handleChatMentionKeydown(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !isAndroidApp()) {
      event.preventDefault();
      sendChatMessage();
    }
  });
  for (const eventName of ["click", "keyup"]) {
    dom.chatInput?.addEventListener(eventName, (event) => {
      if (eventName === "keyup" && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) return;
      updateChatMentionMenu();
    });
  }
  dom.chatMentionMenu?.addEventListener("pointerdown", (event) => event.preventDefault());
  dom.chatMentionMenu?.addEventListener("click", (event) => {
    const option = event.target?.closest?.("[data-mention-index]");
    if (option) insertChatMention(Number(option.dataset.mentionIndex));
  });
  dom.chatInput?.addEventListener("paste", (event) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) {
      event.preventDefault();
      handleChatFiles(files);
    }
  });
  dom.chatAttachButton?.addEventListener("click", () => dom.chatFileInput?.click());
  dom.chatFileInput?.addEventListener("change", () => {
    if (dom.chatFileInput.files?.length) handleChatFiles(dom.chatFileInput.files);
    dom.chatFileInput.value = "";
  });
  // Shift를 누르면 메시지 hover 시 즉시삭제(🗑) 아이콘이 뜨도록 body 클래스 토글(디스코드식)
  document.addEventListener("keydown", (e) => { if (e.key === "Shift") document.body.classList.add("chat-shift"); });
  document.addEventListener("keyup", (e) => { if (e.key === "Shift") document.body.classList.remove("chat-shift"); });
  window.addEventListener("blur", () => document.body.classList.remove("chat-shift"));
  bindChatDragDrop();
}

function bindChatDragDrop() {
  const panel = dom.chatPanel;
  const overlay = dom.chatDropOverlay;
  if (!panel) return;
  let depth = 0;
  const dragHasFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");
  panel.addEventListener("dragenter", (event) => {
    if (!state.activeChat || !dragHasFiles(event)) return;
    event.preventDefault();
    depth++;
    if (overlay) overlay.hidden = false;
  });
  panel.addEventListener("dragover", (event) => {
    if (state.activeChat && dragHasFiles(event)) event.preventDefault();
  });
  panel.addEventListener("dragleave", (event) => {
    if (!dragHasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0 && overlay) overlay.hidden = true;
  });
  panel.addEventListener("drop", (event) => {
    if (!state.activeChat) return;
    event.preventDefault();
    depth = 0;
    if (overlay) overlay.hidden = true;
    if (event.dataTransfer?.files?.length) handleChatFiles(event.dataTransfer.files);
  });
}
