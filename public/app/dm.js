// ===== 다이렉트 메시지(DM) =====
// 채널과 별개인 1:1 대화. 유저 코드(#XXXX)로 상대를 찾고, 메인 영역을 DM 패널로 전환한다.

function bindDmEvents() {
  dom.dmNewButton?.addEventListener("click", () => {
    if (!dom.dmNewRow) return;
    dom.dmNewRow.hidden = !dom.dmNewRow.hidden;
    setDmFindMsg("");
    if (!dom.dmNewRow.hidden) dom.dmCodeInput?.focus();
  });
  dom.dmFindButton?.addEventListener("click", dmFindByCode);
  dom.dmCodeInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); dmFindByCode(); }
  });
  dom.dmThreadList?.addEventListener("click", (event) => {
    const item = event.target?.closest?.("[data-dm-user]");
    if (item) openDmConversation(item.dataset.dmUser);
  });
  dom.dmBackButton?.addEventListener("click", () => {
    dom.dmPanel?.classList.remove("mobile-conv-open");
  });
  dom.dmMessages?.addEventListener("click", (event) => {
    const del = event.target?.closest?.("[data-dm-delete]");
    if (del) {
      if (!confirm("이 메시지를 삭제할까요?")) return;
      sendSocket({ type: "dm:delete", userId: state.dm.activeUserId, msgId: del.dataset.dmDelete });
      return;
    }
    const profile = event.target?.closest?.("[data-profile-user]");
    if (profile) openProfileCard(profile.dataset.profileUser, profile);
  });
  // DM 대화 헤더(아바타 · 이름)를 누르면 상대 프로필 카드가 뜬다.
  dom.dmConvHead?.addEventListener("click", () => {
    const partner = state.dm.partner;
    if (partner?.id) openProfileCard(partner.id, dom.dmConvHead, partner);
  });
  dom.dmSendButton?.addEventListener("click", sendDmText);
  dom.dmInput?.addEventListener("input", autoResizeDmInput);
  dom.dmInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !isAndroidApp()) {
      event.preventDefault();
      sendDmText();
    }
  });
}

function dmFindByCode() {
  const raw = (dom.dmCodeInput?.value || "").trim().replace(/^#/, "");
  if (!raw) { setDmFindMsg("코드를 입력하세요."); return; }
  setDmFindMsg("찾는 중…");
  sendSocket({ type: "dm:find", code: raw });
}

const DM_GROUP_GAP = 5 * 60 * 1000;

function dmUnreadTotal() {
  return Object.values(state.dm.unread).reduce((a, b) => a + (b || 0), 0);
}

function openDmMode() {
  dom.layout?.classList.remove("mobile-rooms-open");
  dom.toggleRoomsButton?.setAttribute("aria-pressed", "false");
  // 좁은 화면에서 멤버 드로어(프로필 카드 → DM 보내기)가 DM 위에 남지 않게 닫는다.
  if (dom.layout?.classList.contains("mobile-members-open")) {
    dom.layout.classList.remove("mobile-members-open");
    dom.toggleMembersButton?.setAttribute("aria-pressed", "false");
  }
  state.dm.open = true;
  // 다른 채널 패널은 닫되 통화(WebRTC)는 유지된다.
  closeChatView();
  closeMemoView();
  closeDrawView();
  closeTableView();
  closeLogView();
  document.body.classList.add("dm-open");
  renderChannelRail();
  sendSocket({ type: "dm:list" });
  renderDmThreads();
  if (state.dm.activeUserId) openDmConversation(state.dm.activeUserId);
  else showDmEmpty();
}

function closeDmMode() {
  if (!state.dm.open) return;
  state.dm.open = false;
  document.body.classList.remove("dm-open");
  sendSocket({ type: "dm:close" }); // 닫은 뒤 오는 DM 은 안 읽음으로 남는다
  if (dom.dmNewRow) dom.dmNewRow.hidden = true;
  renderChannelRail();
}

function showDmEmpty() {
  dom.dmPanel?.classList.remove("mobile-conv-open");
  if (dom.dmConvHead) dom.dmConvHead.hidden = true;
  if (dom.dmComposer) dom.dmComposer.hidden = true;
  if (dom.dmEmpty) dom.dmEmpty.hidden = false;
  if (dom.dmMessages) dom.dmMessages.innerHTML = "";
  placeCallCapsule(); // 제목 줄이 사라졌으니 캡슐 위치를 다시 잡는다
}

function renderDmThreads() {
  if (!dom.dmThreadList) return;
  dom.dmThreadList.innerHTML = "";
  if (!state.dm.threads.length) {
    const li = document.createElement("li");
    li.className = "dm-thread-empty";
    li.textContent = "아직 대화가 없습니다.";
    dom.dmThreadList.append(li);
    return;
  }
  for (const t of state.dm.threads) {
    const li = document.createElement("li");
    li.className = "dm-thread" + (t.userId === state.dm.activeUserId ? " active" : "");
    li.dataset.dmUser = t.userId;
    const av = document.createElement("span");
    av.className = "dm-thread-avatar";
    setAvatar(av, t.partner);
    const body = document.createElement("div");
    body.className = "dm-thread-body";
    const nameEl = document.createElement("div");
    nameEl.className = "dm-thread-name";
    nameEl.textContent = t.partner?.displayName || "유저";
    const preview = document.createElement("div");
    preview.className = "dm-thread-preview";
    preview.textContent = t.lastText || "";
    body.append(nameEl, preview);
    li.append(av, body);
    const unread = state.dm.unread[t.userId] || 0;
    if (unread > 0 && t.userId !== state.dm.activeUserId) {
      const badge = document.createElement("span");
      badge.className = "dm-thread-unread";
      badge.textContent = unread > 99 ? "99+" : String(unread);
      li.append(badge);
    }
    dom.dmThreadList.append(li);
  }
}

function openDmConversation(userId) {
  if (!userId) return;
  dom.dmPanel?.classList.add("mobile-conv-open"); // 920px 이하에서만 효과 — 태블릿을 돌려 좁아져도 대화창이 남게
  state.dm.activeUserId = userId;
  delete state.dm.unread[userId];
  state.dm.messages = [];
  if (dom.dmEmpty) dom.dmEmpty.hidden = true;
  if (dom.dmMessages) dom.dmMessages.innerHTML = '<p class="dm-loading">불러오는 중…</p>';
  const t = state.dm.threads.find((x) => x.userId === userId);
  if (t) setDmHeader(t.partner);
  else if (state.dm.partner?.id === userId) setDmHeader(state.dm.partner);
  if (dom.dmComposer) dom.dmComposer.hidden = false;
  sendSocket({ type: "dm:open", userId });
  renderDmThreads();
  renderChannelRail();
  if (!isMobileWeb()) dom.dmInput?.focus();
}

function setDmHeader(partner) {
  if (!partner) return;
  state.dm.partner = partner;
  rememberUserProfile(partner);
  if (dom.dmConvHead) dom.dmConvHead.hidden = false;
  placeCallCapsule();
  if (dom.dmConvName) dom.dmConvName.textContent = partner.displayName || "유저";
  if (dom.dmConvCode) dom.dmConvCode.textContent = "#" + (partner.code || "----");
  if (dom.dmConvAvatar) setAvatar(dom.dmConvAvatar, partner);
}

function handleDmThreads(message) {
  state.dm.threads = message.threads || [];
  const viewing = state.dm.open ? state.dm.activeUserId : "";
  state.dm.unread = {};
  for (const t of state.dm.threads) if (t.unread > 0 && t.userId !== viewing) state.dm.unread[t.userId] = t.unread;
  if (state.dm.open) renderDmThreads();
  renderChannelRail();
  updateDmReadMark();
}

// 내가 보낸 마지막 메시지 밑에 상대가 읽었는지 표시한다(서버가 준 상대의 마지막 읽은 시각 기준).
function updateDmReadMark() {
  if (!dom.dmMessages) return;
  dom.dmMessages.querySelector(".dm-read-mark")?.remove();
  const myId = state.auth.user?.id;
  const last = state.dm.messages[state.dm.messages.length - 1];
  if (!last || last.userId !== myId) return;
  const readAt = state.dm.threads.find((t) => t.userId === state.dm.activeUserId)?.partnerReadAt || 0;
  if (readAt < last.at) return;
  const line = dom.dmMessages.querySelector(`.dm-msg-line[data-msg-id="${CSS.escape(last.id)}"]`);
  if (!line) return;
  const mark = document.createElement("span");
  mark.className = "dm-read-mark";
  mark.textContent = "읽음";
  line.after(mark);
}

function handleDmHistory(message) {
  if (message.userId !== state.dm.activeUserId) return;
  if (message.partner) setDmHeader(message.partner);
  state.dm.messages = message.messages || [];
  renderDmMessages();
  scrollDmToBottom();
}

function handleIncomingDm(message) {
  const users = message.users || [];
  const myId = state.auth.user?.id;
  const partnerId = users.find((u) => u !== myId) || "";
  if (!partnerId) return;
  const isActive = state.dm.open && state.dm.activeUserId === partnerId;
  if (isActive) {
    state.dm.messages.push(message.message);
    renderDmMessages();
    scrollDmToBottom();
  } else if (message.message.userId !== myId) {
    state.dm.unread[partnerId] = (state.dm.unread[partnerId] || 0) + 1;
    playUiSound("dm");
    renderChannelRail();
    if (state.dm.open) renderDmThreads();
  }
}

function handleDmDeleted(message) {
  const users = message.users || [];
  const myId = state.auth.user?.id;
  const partnerId = users.find((u) => u !== myId) || "";
  if (state.dm.open && state.dm.activeUserId === partnerId) {
    state.dm.messages = state.dm.messages.filter((m) => m.id !== message.msgId);
    renderDmMessages();
  }
}

function handleDmUser(message) {
  const u = message.user;
  if (!u) return;
  state.dm.partner = u;
  if (dom.dmNewRow) dom.dmNewRow.hidden = true;
  if (dom.dmCodeInput) dom.dmCodeInput.value = "";
  setDmFindMsg("");
  openDmConversation(u.id);
}

function handleDmError(message) {
  if (message.action === "find") { setDmFindMsg(message.message || "찾을 수 없습니다."); return; }
  setMessage(message.message || "DM 오류가 발생했습니다.");
}

function setDmFindMsg(text) {
  if (dom.dmFindMsg) dom.dmFindMsg.textContent = text || "";
}

function sendDmText() {
  const userId = state.dm.activeUserId;
  if (!userId || !dom.dmInput) return;
  const text = dom.dmInput.value.trim();
  if (!text) return;
  sendSocket({ type: "dm:send", userId, text });
  dom.dmInput.value = "";
  autoResizeDmInput();
}

function renderDmMessages() {
  if (!dom.dmMessages) return;
  dom.dmMessages.innerHTML = "";
  const myId = state.auth.user?.id;
  let prev = null;
  let currentBody = null;
  for (const msg of state.dm.messages) {
    const grouped = prev && prev.userId === msg.userId && (msg.at - prev.at) < DM_GROUP_GAP;
    // 묶이지 않은 첫 메시지마다 아바타 + 이름/시간 헤더를 가진 그룹을 새로 만든다(채팅과 동일한 형태).
    if (!grouped) {
      const group = document.createElement("div");
      group.className = "dm-group" + (msg.userId === myId ? " mine" : "");
      const avatar = document.createElement("span");
      avatar.className = "dm-avatar profile-link";
      avatar.dataset.profileUser = msg.userId || "";
      setAvatar(avatar, lookupUserProfile(msg.userId, { displayName: msg.name }));
      currentBody = document.createElement("div");
      currentBody.className = "dm-group-body";
      const head = document.createElement("div");
      head.className = "dm-msg-head";
      const nameEl = document.createElement("b");
      nameEl.className = "profile-link";
      nameEl.dataset.profileUser = msg.userId || "";
      nameEl.textContent = msg.name || "유저";
      const time = document.createElement("span");
      time.textContent = formatChatTime(msg.at);
      head.append(nameEl, time);
      currentBody.append(head);
      group.append(avatar, currentBody);
      dom.dmMessages.append(group);
    }
    currentBody.append(renderDmMessageLine(msg, myId));
    prev = msg;
  }
  updateDmReadMark();
}

function renderDmMessageLine(msg, myId) {
  const line = document.createElement("div");
  line.className = "dm-msg-line";
  line.dataset.msgId = msg.id;
  const text = document.createElement("span");
  text.className = "dm-msg-text";
  text.textContent = msg.text || "";
  line.append(text);
  if (msg.userId === myId) {
    const del = document.createElement("button");
    del.className = "dm-msg-del";
    del.type = "button";
    del.dataset.dmDelete = msg.id;
    del.title = "삭제";
    del.textContent = "🗑";
    line.append(del);
  }
  return line;
}

function scrollDmToBottom() {
  if (dom.dmScroll) dom.dmScroll.scrollTop = dom.dmScroll.scrollHeight;
}

function autoResizeDmInput() {
  const el = dom.dmInput;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}
