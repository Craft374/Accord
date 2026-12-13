// ===== 채널 · 방 · 멤버 렌더링 =====
function reconcileCurrentChannel(preferId) {
  if (preferId && state.channels.some((c) => c.id === preferId)) {
    state.currentChannelId = preferId;
    return;
  }
  if (!state.channels.length) {
    state.currentChannelId = "";
    return;
  }
  if (!state.channels.some((c) => c.id === state.currentChannelId)) {
    // 앱을 켜면 맨 위 채널이 아니라 마지막으로 보던 채널을 연다.
    const last = localStorage.getItem("accordLastChannel");
    state.currentChannelId = state.channels.some((c) => c.id === last) ? last : state.channels[0].id;
  }
}

function channelInitials(name) {
  const trimmed = String(name || "채").trim();
  return trimmed.slice(0, 2) || "채";
}

function renderChannels() {
  renderChannelRail();
  renderChannelHeader();
  renderRooms();
  renderMemberList();
}

function renderChannelRail() {
  if (!dom.channelRail) return;
  dom.channelRail.innerHTML = "";
  // 최상단 DM(홈) 버튼
  const home = document.createElement("button");
  home.className = "channel-icon channel-home" + (state.dm.open ? " active" : "");
  home.dataset.dmHome = "1";
  home.title = "다이렉트 메시지";
  home.innerHTML = `<svg class="dm-home-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.2"/><path d="m3.5 7.5 8.5 6 8.5-6"/></svg>`;
  const unreadTotal = dmUnreadTotal();
  if (unreadTotal > 0) {
    const badge = document.createElement("span");
    badge.className = "channel-unread";
    badge.textContent = unreadTotal > 99 ? "99+" : String(unreadTotal);
    home.append(badge);
  }
  dom.channelRail.append(home);
  const divider = document.createElement("div");
  divider.className = "channel-rail-divider";
  dom.channelRail.append(divider);
  for (const channel of state.channels) {
    const btn = document.createElement("button");
    btn.className = "channel-icon" + (channel.id === state.currentChannelId ? " active" : "");
    btn.dataset.channelId = channel.id;
    btn.title = `${channel.name} (우클릭: 채널 설정)`;
    if (channel.icon) {
      btn.classList.add("has-icon");
      btn.style.backgroundImage = `url("${channel.icon}")`;
    } else {
      btn.textContent = channelInitials(channel.name);
    }
    dom.channelRail.append(btn);
  }
  const add = document.createElement("button");
  add.className = "channel-icon channel-add";
  add.dataset.channelAdd = "1";
  add.title = "채널 만들기 / 코드로 참가";
  add.textContent = "+";
  dom.channelRail.append(add);
}

function renderChannelHeader() {
  const channel = currentChannel();
  if (dom.channelName) dom.channelName.textContent = channel ? channel.name : "채널 없음";
  if (dom.channelMenuButton) dom.channelMenuButton.hidden = !channel;
  if (dom.channelEmpty) dom.channelEmpty.hidden = Boolean(channel);
  if (channel) localStorage.setItem("accordLastChannel", channel.id);
}

// 지금 가운데에 보이는 방(없으면 홈). 통화방은 다른 방도 홈도 안 열었을 때만 보인다.
function viewedRoomId() {
  const b = document.body.classList;
  if (b.contains("chat-open") && !b.contains("chat-side")) return state.activeChat?.roomId || "";
  if (b.contains("memo-open")) return state.memo?.roomId || "";
  if (b.contains("draw-open")) return state.draw?.roomId || "";
  if (b.contains("table-open")) return state.table?.roomId || "";
  if (b.contains("log-open")) return state.activeLog?.roomId || "";
  if (b.contains("ai-open")) return state.ai?.roomId || "";
  if (b.contains("in-call") && !b.contains("home-open")) return state.currentRoom?.id || "";
  return "";
}
// 위 막대: "채널 / 방" (방을 안 열었으면 채널 이름만)
function renderTopCrumb() {
  if (!dom.topCrumb) return;
  const channel = currentChannel();
  const roomId = viewedRoomId();
  const room = roomId ? findRoomInChannels(roomId)?.room : null;
  dom.topCrumb.innerHTML = "";
  dom.topCrumb.append(el("b", "", channel?.name || "Accord"));
  if (room) dom.topCrumb.append(el("span", "top-crumb-sep", "/"), el("span", "", room.name));
}
// 홈으로: 열어 둔 방을 닫는다. 통화 중이면 통화는 그대로 두고 캡슐로 넘긴다.
function goHome() {
  closeChatView();
  closeMemoView();
  closeDrawView();
  closeTableView();
  closeLogView();
  closeAiView();
  document.body.classList.toggle("home-open", Boolean(state.currentRoom));
  renderRooms();
  renderCallCapsule();
}

function renderRooms() {
  if (!dom.roomList) return;
  renderHome();
  renderTopCrumb();
  // 드래그 중에 접속자·안읽음 갱신으로 목록을 새로 그리면 잡고 있던 요소가 바뀌어
  // 드롭이 사라지거나 같은 방이 두 번 직렬화된다. 드래그가 끝난 뒤 한 번 그린다.
  if (state.roomDragHeld) { state.roomRenderPending = true; return; }
  dom.roomList.innerHTML = "";
  const channel = currentChannel();
  // 미리보기 중에는 방 관리 버튼(추가/삭제)도 숨겨 실제 유저 화면처럼 보여준다.
  const owner = Boolean(channel) && canManageRooms(channel) && !rolePreview.active;
  // '+ 방 / + 그룹' 은 스크롤러 밖(.channel-panel 바닥)에 고정된 정적 요소라 보이기만 토글한다.
  if (dom.roomListActions) dom.roomListActions.hidden = !owner;
  if (!channel) return;

  // 미리보기 배너(대표가 특정 역할/유저 관점을 확인 중)
  if (rolePreview.active) dom.roomList.append(buildPreviewBanner(channel));

  const home = el("button", `room-home-row${viewedRoomId() ? "" : " active"}`);
  home.type = "button";
  home.dataset.goHome = "1";
  home.innerHTML = `${uiIcon("home")}<span>홈</span>`;
  dom.roomList.append(home);

  const layout = visibleRoomLayout(channel, normalizedRoomLayout(channel), owner);
  dom.roomList.append(buildRoomTree(channel, layout, owner, "", true));
  if (dom.roomFilterWrap) dom.roomFilterWrap.hidden = channel.rooms.length < 6 && !dom.roomFilter?.value;
  applyRoomFilter();
}

// ===== 채널 홈 =====
// 방을 하나도 안 열었을 때 가운데에 보이는 화면. 서버에 따로 묻지 않고 이미 가진 것(최근 연 메모 · 접속 현황 · 안 읽음)만 쓴다.
function readRecentMemos() {
  try { return JSON.parse(localStorage.getItem("accordRecentMemos") || "[]").filter((r) => r && r.id); } catch { return []; }
}
function rememberRecentMemo(roomId) {
  const list = readRecentMemos().filter((r) => r.id !== roomId);
  list.unshift({ id: roomId, at: Date.now() });
  localStorage.setItem("accordRecentMemos", JSON.stringify(list.slice(0, 30)));
}
function agoText(at) {
  const min = Math.floor((Date.now() - at) / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  if (min < 1440) return `${Math.floor(min / 60)}시간 전`;
  return `${Math.floor(min / 1440)}일 전`;
}
function renderHome() {
  const home = dom.mainHome;
  if (!home) return;
  const channel = currentChannel();
  home.classList.toggle("has-home", Boolean(channel));
  if (!channel) {
    home.innerHTML = '<div class="main-empty-mark">A</div><p>왼쪽에서 채널을 고르거나 만드세요.</p>';
    return;
  }
  const rooms = new Map(channel.rooms.filter((r) => canSeeRoom(channel, r)).map((r) => [r.id, r]));
  const me = state.auth.user?.id || "";
  const member = (userId, name) => channel.members?.find((m) => m.id === userId) || { displayName: name };
  const faces = (people) => `<span class="home-faces">${people.slice(0, 5).map((p) => `<span class="home-face" data-face-user="${escapeHtml(p.userId || "")}" data-face-name="${escapeHtml(p.name || "")}"></span>`).join("")}</span>`;
  const row = (room, text, meta, attr = `data-home-open="${room.id}"`) => `<button type="button" class="home-row t-${room.type}" ${attr}><span class="home-row-ico">${uiIcon(room.type)}</span><span class="home-row-tx">${text}</span><span class="home-row-m">${meta}</span></button>`;

  // 왼쪽 큰 칸: 최근 연 메모 탭 + 고른 메모 앞부분 미리보기. 내용은 서버에 앞부분만 물어 잠깐 기억한다.
  const recent = readRecentMemos().filter((r) => rooms.has(r.id)).slice(0, 4);
  state.homeSel ||= {};
  state.homePreview ||= {};
  const selId = recent.some((r) => r.id === state.homeSel[channel.id]) ? state.homeSel[channel.id] : recent[0]?.id;
  let desk;
  if (!selId) {
    desk = '<div class="home-card home-desk"><p class="home-empty">아직 연 메모가 없습니다. 메모를 열면 여기서 이어서 쓸 수 있습니다.</p></div>';
  } else {
    const sel = rooms.get(selId);
    const cached = state.homePreview[selId];
    // 서버가 횟수 제한으로 버릴 수 있으니 3초가 지나면 다시 묻는다.
    // 옛 미리보기는 새 내용이 올 때까지 그대로 보여 준다(깜빡임 없이 바뀜).
    const stale = !cached || cached.at < (state.homeStaleAt || 0) || Date.now() - cached.at > 60000;
    if (stale && (state.homePeekWant !== selId || Date.now() - state.homePeekAt > 3000)) {
      state.homePeekWant = selId;
      state.homePeekAt = Date.now();
      requestMemoSearch("", selId);
    }
    const text = cached?.text ?? "";
    const todo = (text.match(/^\s*[-*] \[[ xX]\]/gm) || []).length;
    const done = (text.match(/^\s*[-*] \[[xX]\]/gm) || []).length;
    const at = recent.find((r) => r.id === selId)?.at;
    desk = `<div class="home-card home-desk">
      <div class="home-dtabs">${recent.map((r) => `<button type="button" class="home-dtab t-memo${r.id === selId ? " on" : ""}" data-home-tab="${r.id}">${uiIcon("memo")}<span>${escapeHtml(rooms.get(r.id).name)}</span></button>`).join("")}</div>
      <div class="home-pv" data-home-open="${selId}"><h3>${escapeHtml(sel.name)}</h3><div class="home-pv-meta">${at ? `${agoText(at)} 열어 봄` : ""}</div><div class="home-pv-md markdown-body">${cached ? (text.trim() ? renderMarkdown(text) : '<p class="home-empty">빈 메모입니다.</p>') : '<p class="home-empty">불러오는 중…</p>'}</div></div>
      <div class="home-dk-foot">${todo && text.length < 600 ? `<span class="home-prog"><i style="--w:${Math.round((done / todo) * 100)}%"></i>할 일 ${todo}개 중 ${done}개 완료</span>` : "<span></span>"}<button type="button" class="home-go" data-home-open="${selId}">이어서 쓰기</button></div>
    </div>`;
  }

  // 통화 칸: 내가 통화 중 / 남이 통화 중 / 아무도 없음
  const voices = [...rooms.values()].filter((r) => r.type === "voice");
  const live = voices.filter((r) => (state.presence[r.id] || []).length && r.id !== state.currentRoom?.id);
  let callCard;
  if (state.currentRoom?.channelId === channel.id) {
    const r = state.currentRoom;
    const people = state.presence[r.id] || [];
    callCard = `<div class="home-card live"><div class="home-card-k live-k">통화 중 — 나도 들어가 있음</div><div class="home-callrow"><div><h4>${escapeHtml(r.name)}</h4><small>${escapeHtml(callCapsuleTime())} · ${people.length}명</small></div>${faces(people)}<button type="button" class="home-join" data-home-call="1">통화 화면</button></div></div>`;
  } else if (live.length) {
    const r = live[0];
    const people = state.presence[r.id];
    callCard = `<div class="home-card live"><div class="home-card-k live-k">지금 통화 중</div><div class="home-callrow"><div><h4>${escapeHtml(r.name)}</h4><small>${escapeHtml(people.map((p) => p.name).join(", "))}</small></div>${faces(people)}<button type="button" class="home-join solid" data-home-open="${r.id}">참가</button></div>${live.slice(1).map((x) => row(x, `<b>${escapeHtml(x.name)}</b> ${escapeHtml(state.presence[x.id].map((p) => p.name).join(", "))}`, "참가")).join("")}</div>`;
  } else {
    callCard = `<div class="home-card"><div class="home-card-k t-voice">${uiIcon("voice")}통화</div><div class="home-callrow"><span class="home-empty">지금 통화 중인 방이 없습니다.</span>${voices[0] ? `<button type="button" class="home-join" data-home-open="${voices[0].id}">${escapeHtml(voices[0].name)}에서 시작</button>` : ""}</div></div>`;
  }

  const unread = [...rooms.values()].filter((r) => state.chatUnread[r.id]);
  const unreadBody = unread.map((r) => row(r, `<b>${escapeHtml(r.name)}</b>`, `<span class="home-n2">${state.chatMentions[r.id] ? "@" : state.chatUnread[r.id]}</span>`)).join("")
    || '<p class="home-empty">다 읽었습니다.</p>';

  const viewing = [];
  for (const r of rooms.values()) {
    if (r.type === "voice") continue;
    for (const p of state.presence[r.id] || []) if (p.userId !== me) viewing.push(`<button type="button" class="home-row" data-home-open="${r.id}">${faces([p])}<span class="home-row-tx"><b>${escapeHtml(p.name)}</b> · ${escapeHtml(r.name)} 보는 중</span><span class="home-row-m">같이 보기</span></button>`);
  }

  const online = new Set(state.online || []);
  const onlineCount = (channel.members || []).filter((m) => online.has(m.id)).length;
  home.innerHTML = `<div class="home">
    <div class="home-top"><h2>${escapeHtml(channel.name)}</h2><span>온라인 ${onlineCount}명 · 방 ${rooms.size}개</span></div>
    <div class="home-grid">
      ${desk}
      <div class="home-side">
        ${callCard}
        <div class="home-card"><div class="home-card-k t-chat">${uiIcon("chat")}안 읽은 메시지${unread.length ? `<em>${unread.reduce((n, r) => n + state.chatUnread[r.id], 0)}개</em>` : ""}</div>${unreadBody}</div>
        ${viewing.length ? `<div class="home-card"><div class="home-card-k">다른 사람이 보는 곳</div>${viewing.slice(0, 6).join("")}</div>` : ""}
      </div>
    </div>
  </div>`;
  home.querySelectorAll(".home-face").forEach((f) => { f.title = f.dataset.faceName; setAvatar(f, member(f.dataset.faceUser, f.dataset.faceName)); });
}

function renderMemberList() {
  if (!dom.memberList) return;
  const channel = currentChannel();
  if (!channel) {
    dom.memberList.hidden = true;
    dom.memberList.innerHTML = "";
    return;
  }
  dom.memberList.hidden = false;
  dom.memberList.innerHTML = "";
  const online = new Set(state.online || []);
  const members = (channel.members || []).slice().sort((a, b) => {
    const ao = online.has(a.id) ? 0 : 1;
    const bo = online.has(b.id) ? 0 : 1;
    if (ao !== bo) return ao - bo;
    return String(a.displayName || "").localeCompare(String(b.displayName || ""));
  });
  const onlineCount = members.filter((m) => online.has(m.id)).length;

  const head = document.createElement("div");
  head.className = "member-head";
  head.textContent = `멤버 · ${onlineCount}/${members.length} 접속`;
  dom.memberList.append(head);

  const owner = isChannelOwner(channel);
  const creator = isChannelCreator(channel);
  const myId = state.auth.user?.id;
  for (const member of members) {
    const isOnline = online.has(member.id);
    const row = document.createElement("div");
    row.className = "member-row" + (isOnline ? "" : " offline");
    row.dataset.profileUser = member.id;

    const avatar = document.createElement("span");
    avatar.className = "account-avatar small";
    setAvatar(avatar, member);
    const dot = document.createElement("span");
    dot.className = "member-dot" + (isOnline ? " online" : "");
    avatar.append(dot);

    const info = document.createElement("div");
    info.className = "member-info";
    const name = document.createElement("b");
    name.textContent = member.displayName || `유저#${member.code}`;
    if (member.isCreator) {
      name.append(" ", makeBadge("창설자"));
    } else if (member.isManager) {
      name.append(" ", makeBadge("대표"));
    }
    const code = document.createElement("em");
    code.textContent = `#${member.code}`;
    info.append(name, code);

    row.append(avatar, info);

    const actions = document.createElement("div");
    actions.className = "member-actions";
    // 통화 중이면 같은 채널에서 접속해 있는(통화엔 없는) 사람을 통화로 부를 수 있다.
    const call = state.currentRoom;
    if (call && call.channelId === channel.id && isOnline && member.id !== myId
      && !(state.presence[call.id] || []).some((p) => p.userId === member.id)) {
      const rang = Date.now() - (state.rang?.[member.id] || 0) < 20000;
      const ring = el("button", "member-action-btn ring", rang ? "부름 보냄" : "부르기");
      ring.type = "button";
      ring.disabled = rang;
      ring.dataset.ringUser = member.id;
      ring.title = `${call.name} 통화로 부르기`;
      actions.append(ring);
    }
    // 창설자(또는 관리자)만 공동대표 지정/해제
    if (creator && !member.isCreator) {
      const mgr = document.createElement("button");
      mgr.className = "member-action-btn";
      mgr.dataset.managerUserId = member.id;
      mgr.dataset.managerValue = member.isManager ? "0" : "1";
      mgr.textContent = member.isManager ? "대표 해제" : "대표 지정";
      actions.append(mgr);
    }
    if (owner && !member.isCreator && member.id !== myId) {
      const kick = document.createElement("button");
      kick.className = "member-action-btn kick";
      kick.dataset.kickUserId = member.id;
      kick.title = "채널에서 내보내기";
      kick.textContent = "내보내기";
      actions.append(kick);
    }
    if (actions.childElementCount) row.append(actions);
    dom.memberList.append(row);
  }
  renderMemoSide();
}

function makeBadge(text) {
  const badge = document.createElement("span");
  badge.className = "owner-badge";
  badge.textContent = text;
  return badge;
}

// ===== 채널 이벤트 · 모달 =====
function bindChannelEvents() {
  bindCropEvents();
  bindRoomDragEvents();
  dom.channelIconInput?.addEventListener("change", () => {
    const file = dom.channelIconInput.files?.[0];
    const channel = currentChannel();
    if (!file || !channel) return;
    openCropModal(file, (dataUrl) => {
      sendSocket({ type: "channel:set-icon", channelId: channel.id, icon: dataUrl });
      setChannelMenuMessage("아이콘을 저장했습니다.", true);
    });
    dom.channelIconInput.value = "";
  });
  dom.channelRail?.addEventListener("click", (event) => {
    const home = event.target?.closest?.("[data-dm-home]");
    if (home) { openDmMode(); return; }
    const add = event.target?.closest?.("[data-channel-add]");
    if (add) { closeDmMode(); openChannelModal(); return; }
    const icon = event.target?.closest?.("[data-channel-id]");
    if (icon) { closeDmMode(); selectChannel(icon.dataset.channelId); }
  });
  // 우클릭으로 채널 설정 열기(#6)
  dom.channelRail?.addEventListener("contextmenu", (event) => {
    const icon = event.target?.closest?.("[data-channel-id]");
    if (!icon) return;
    event.preventDefault();
    selectChannel(icon.dataset.channelId);
    openChannelMenu();
  });

  dom.roomList?.addEventListener("click", (event) => {
    if (Date.now() < suppressRoomClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const del = event.target?.closest?.("[data-room-delete]");
    if (del) {
      event.stopPropagation();
      if (window.confirm("이 방을 삭제할까요? 저장된 내용도 사라집니다.")) {
        sendSocket({ type: "channel:remove-room", channelId: del.dataset.channelId, roomId: del.dataset.roomDelete });
      }
      return;
    }
    const previewStop = event.target?.closest?.("[data-preview-stop]");
    if (previewStop) { stopRolePreview(); return; }
    const groupToggle = event.target?.closest?.("[data-room-group-toggle]");
    if (groupToggle) {
      toggleRoomGroup(groupToggle.dataset.channelId, groupToggle.dataset.roomGroupToggle);
      return;
    }
    const groupAddRoom = event.target?.closest?.("[data-room-group-add-room]");
    if (groupAddRoom) { openRoomModal(groupAddRoom.dataset.roomGroupAddRoom); return; }
    const groupRename = event.target?.closest?.("[data-room-group-rename]");
    if (groupRename) { openRoomGroupModal(groupRename.dataset.roomGroupRename); return; }
    const groupDelete = event.target?.closest?.("[data-room-group-delete]");
    if (groupDelete) { confirmRemoveRoomGroup(groupDelete.dataset.roomGroupDelete); return; }
    const head = event.target?.closest?.(".room-item-head");
    if (head) openRoom(head.dataset.roomId, head.dataset.roomType);
  });

  // '+ 방 / + 그룹' 은 이제 목록 스크롤러 밖의 고정 버튼이라 직접 바인딩한다.
  dom.roomListActions?.addEventListener("click", (event) => {
    if (event.target?.closest?.("[data-room-group-add]")) { openRoomGroupModal(); return; }
    if (event.target?.closest?.("[data-room-add]")) openRoomModal();
  });

  // 메모방 휠클릭(가운데 버튼) = 브라우저처럼 전환 없이 배경 탭으로만 열기.
  dom.roomList?.addEventListener("mousedown", (event) => {
    if (event.button === 1 && event.target?.closest?.(".room-item-head")) event.preventDefault(); // 자동 스크롤 방지
  });
  dom.roomList?.addEventListener("auxclick", (event) => {
    if (event.button !== 1 || Date.now() < suppressRoomClickUntil) return;
    const head = event.target?.closest?.(".room-item-head");
    if (!head || head.dataset.roomType !== "memo") return;
    event.preventDefault();
    openMemoRoom(head.dataset.roomId, { background: true });
  });

  // 방 우클릭 → 이름 변경(대표자 또는 방 이름 변경 권한 보유자)
  dom.roomList?.addEventListener("contextmenu", (event) => {
    // 그룹 머리줄 우클릭 → 그룹 관리 메뉴(방 관리 권한자만)
    const groupHead = event.target?.closest?.(".room-group-head");
    if (groupHead) {
      const channel = currentChannel();
      const groupId = groupHead.parentElement?.dataset.roomGroupId;
      if (!channel || !groupId || !canManageRooms(channel) || rolePreview.active) return;
      event.preventDefault();
      openChatContextMenu([
        { label: "이 그룹에 방 만들기", action: () => openRoomModal(groupId) },
        { label: "하위 그룹 만들기", action: () => openRoomGroupModal("", groupId) },
        { label: "그룹 이름 변경", action: () => openRoomGroupModal(groupId) },
        ...(isRoomMoveMenuWanted() ? roomMoveMenuItems("group", groupId, { x: event.clientX, y: event.clientY }) : []),
        { label: "그룹 삭제", danger: true, action: () => confirmRemoveRoomGroup(groupId) },
      ], { x: event.clientX, y: event.clientY });
      return;
    }
    const head = event.target?.closest?.(".room-item-head");
    if (!head) return;
    event.preventDefault();
    const roomId = head.dataset.roomId;
    const channel = currentChannel();
    const items = [];
    // 알림 켜고끄기는 권한과 무관하게 누구나 가능
    items.push({ label: isRoomMuted(roomId) ? "알림 켜기" : "알림 끄기", action: () => toggleRoomMute(roomId) });
    if (channel && (isChannelOwner(channel) || canRenameRoom(channel))) {
      items.push({ label: "방 설정", action: () => openRoomRenameModal(roomId) });
    }
    if (channel && canManageRooms(channel) && !rolePreview.active && isRoomMoveMenuWanted()) {
      items.push(...roomMoveMenuItems("room", roomId, { x: event.clientX, y: event.clientY }));
    }
    openChatContextMenu(items, { x: event.clientX, y: event.clientY });
  });

  // 방 이름 변경 모달
  dom.roomRenameClose?.addEventListener("click", closeRoomRenameModal);
  dom.roomRenameModal?.addEventListener("click", (e) => { if (e.target === dom.roomRenameModal) closeRoomRenameModal(); });
  dom.roomRenameConfirm?.addEventListener("click", confirmRoomRename);
  dom.roomPermsButton?.addEventListener("click", () => {
    const id = roomRenameTargetId;
    closeRoomRenameModal();
    openPermsModal(id);
  });
  dom.roomStatsButton?.addEventListener("click", () => {
    const id = roomRenameTargetId;
    closeRoomRenameModal();
    openRoomStatsModal(id);
  });
  dom.roomRenameInput?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirmRoomRename(); } });

  // 방 상단 헤더(제목) 클릭 → 바로 "방 설정" 열기(권한 있을 때만)
  dom.currentRoomName?.addEventListener("click", () => {
    const room = state.currentRoom;
    if (!room) return;
    const channel = state.channels.find((c) => c.id === room.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(room.id);
  });
  dom.chatRoomName?.addEventListener("click", () => {
    const active = state.activeChat;
    if (!active) return;
    const channel = state.channels.find((c) => c.id === active.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(active.roomId);
  });
  dom.memoRoomName?.addEventListener("click", () => {
    const memo = state.memo;
    if (!memo) return;
    const channel = state.channels.find((c) => c.id === memo.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(memo.roomId);
  });
  dom.drawRoomName?.addEventListener("click", () => {
    const draw = state.draw;
    if (!draw) return;
    const channel = state.channels.find((c) => c.id === draw.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(draw.roomId);
  });

  // 방 통계 모달
  dom.roomStatsClose?.addEventListener("click", closeRoomStatsModal);
  dom.roomStatsModal?.addEventListener("click", (e) => { if (e.target === dom.roomStatsModal) closeRoomStatsModal(); });

  dom.memberList?.addEventListener("click", (event) => {
    const channel = currentChannel();
    if (!channel) return;
    const ring = event.target?.closest?.("[data-ring-user]");
    if (ring) {
      sendSocket({ type: "call:ring", userId: ring.dataset.ringUser });
      state.rang = { ...state.rang, [ring.dataset.ringUser]: Date.now() };
      renderMemberList();
      setTimeout(renderMemberList, 20500);
      return;
    }
    const mgr = event.target?.closest?.("[data-manager-user-id]");
    if (mgr) {
      sendSocket({ type: "channel:set-manager", channelId: channel.id, userId: mgr.dataset.managerUserId, value: mgr.dataset.managerValue === "1" });
      return;
    }
    const kick = event.target?.closest?.("[data-kick-user-id]");
    if (kick) {
      if (window.confirm("이 멤버를 채널에서 내보낼까요?")) {
        sendSocket({ type: "channel:kick", channelId: channel.id, userId: kick.dataset.kickUserId });
      }
      return;
    }
    // 관리 버튼이 아닌 곳을 누르면 프로필 카드를 띄운다.
    const row = event.target?.closest?.("[data-profile-user]");
    if (row) openProfileCard(row.dataset.profileUser, row);
  });

  dom.channelMenuButton?.addEventListener("click", openChannelMenu);

  // 채널 만들기/참가 모달
  dom.channelModalClose?.addEventListener("click", closeChannelModal);
  dom.channelModal?.addEventListener("click", (e) => { if (e.target === dom.channelModal) closeChannelModal(); });
  dom.channelTabCreate?.addEventListener("click", () => setChannelModalTab("create"));
  dom.channelTabJoin?.addEventListener("click", () => setChannelModalTab("join"));
  dom.channelWho?.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-template]");
    if (!pick) return;
    dom.channelWho.querySelectorAll("[data-template]").forEach((b) => b.classList.toggle("active", b === pick));
    renderChannelMade();
  });
  dom.channelCreateForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    // 이름은 비워도 된다: "닉네임의 채널"
    const name = dom.channelCreateName.value.trim() || dom.channelCreateName.placeholder;
    const template = dom.channelWho?.querySelector(".active")?.dataset.template || "solo";
    setChannelModalMessage("만드는 중...", true);
    state.openFirstMemo = true;
    sendSocket({ type: "channel:create", name, template });
  });
  dom.channelJoinForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = dom.channelJoinCode.value.trim().toUpperCase();
    if (!code) { setChannelModalMessage("초대 코드를 입력해 주세요."); return; }
    setChannelModalMessage("참가 중...", true);
    sendSocket({ type: "channel:join", code });
  });

  // 방 추가 모달
  dom.roomModalClose?.addEventListener("click", closeRoomModal);
  dom.roomModal?.addEventListener("click", (e) => { if (e.target === dom.roomModal) closeRoomModal(); });
  dom.roomModalConfirm?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel || state.pendingRoomAdd) return;
    // 이름은 비워도 된다: 서버가 종류별 기본 이름(메모장 · 통화방 …)을 붙인다.
    const name = dom.roomModalName.value.trim();
    const type = document.querySelector('input[name="roomType"]:checked')?.value || "memo";
    localStorage.setItem("accordLastRoomType", type);
    setRoomModalMessage("추가 중...", true);
    dom.roomModalConfirm.disabled = true;
    // 창은 서버가 답할 때까지 열어 둔다: 실패하면 이유를 여기 보여 주고, 성공하면 새 방을 바로 연다(channels 처리부).
    state.pendingRoomAdd = { channelId: channel.id, type, known: new Set(channel.rooms.map((room) => room.id)) };
    clearTimeout(state.pendingRoomAddTimer);
    state.pendingRoomAddTimer = setTimeout(() => finishRoomAdd("응답이 없습니다. 연결을 확인하고 다시 눌러 주세요."), 8000);
    sendSocket({
      type: "channel:add-room",
      channelId: channel.id,
      name,
      roomType: type,
      parentGroupId: dom.roomModalParent?.value || "",
    });
  });
  dom.roomModalName?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    dom.roomModalConfirm?.click();
  });
  dom.roomTypeGrid?.addEventListener("change", updateRoomModalPlaceholder);

  // 채널 관리 모달
  dom.channelMenuClose?.addEventListener("click", closeChannelMenu);
  dom.channelMenuModal?.addEventListener("click", (e) => { if (e.target === dom.channelMenuModal) closeChannelMenu(); });
  dom.copyInviteButton?.addEventListener("click", async () => {
    const code = dom.channelInviteCode.textContent || "";
    try {
      await writeTextToClipboard(code);
      setChannelMenuMessage("초대 코드를 복사했습니다.", true);
    } catch {
      setChannelMenuMessage("복사에 실패했습니다.");
    }
  });
  dom.channelRenameButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel) return;
    const name = dom.channelRenameInput.value.trim();
    if (!name) { setChannelMenuMessage("이름을 입력해 주세요."); return; }
    sendSocket({ type: "channel:rename", channelId: channel.id, name });
    setChannelMenuMessage("저장했습니다.", true);
  });
  dom.channelRolesButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel || !isChannelOwner(channel)) return;
    closeChannelMenu();
    openPermsModal();
  });
  dom.channelLeaveButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel) return;
    if (window.confirm(`'${channel.name}' 채널에서 나갈까요?`)) {
      sendSocket({ type: "channel:leave", channelId: channel.id });
      closeChannelMenu();
    }
  });
  dom.channelDeleteButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel) return;
    if (window.confirm(`'${channel.name}' 채널을 삭제할까요? 되돌릴 수 없습니다.`)) {
      sendSocket({ type: "channel:delete", channelId: channel.id });
      closeChannelMenu();
    }
  });
}

function selectChannel(channelId) {
  if (!channelId || channelId === state.currentChannelId) return;
  // 다른 채널의 방을 보고 있었다면 닫는다(방 목록이 새 채널로 바뀌므로).
  if (state.activeChat && state.activeChat.channelId !== channelId) closeChatView();
  if (memoSessions().some((m) => m.channelId !== channelId)) closeMemoView();
  if (state.draw && state.draw.channelId !== channelId) closeDrawView();
  if (state.table && state.table.channelId !== channelId) closeTableView();
  if (state.activeLog && state.activeLog.channelId !== channelId) closeLogView();
  state.currentChannelId = channelId;
  renderChannels();
}

function openRoom(roomId, roomType) {
  // 다른 방을 보는 중에 새 통화방에 들어가면 화면은 두고 캡슐만 띄운다. 이미 들어간 통화방을 누르면 통화 화면.
  const viewing = viewedRoomId();
  if (roomType === "voice" && viewing && viewing !== state.currentRoom?.id && state.currentRoom?.id !== roomId) {
    joinRoom(roomId);
    return;
  }
  document.body.classList.remove("home-open");
  dom.layout?.classList.remove("mobile-rooms-open");
  dom.toggleRoomsButton?.setAttribute("aria-pressed", "false");
  if (roomType === "voice") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    joinRoom(roomId);
  } else if (roomType === "chat") {
    // 메모를 보고 있으면 메모(탭 포함)는 두고 채팅을 옆에 연다. 좁은 화면은 예전처럼 하나만.
    // 옆에 떠 있는 그 채팅방을 한 번 더 누르면 메모를 닫고 채팅만 넓게 본다.
    const again = document.body.classList.contains("chat-side") && state.activeChat?.roomId === roomId;
    const side = !again && memoSessions().length > 0 && !window.matchMedia("(max-width: 920px)").matches;
    if (!side) closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    openChatRoom(roomId);
    document.body.classList.toggle("chat-side", side && Boolean(state.activeChat));
    autoResizeChatInput(); // 옆 채팅으로 보이게 된 뒤 입력창 높이를 다시 잰다
  } else if (roomType === "memo") {
    if (!document.body.classList.contains("chat-side")) closeChatView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    openMemoRoom(roomId);
  } else if (roomType === "draw") {
    closeChatView();
    closeMemoView();
    closeTableView();
    closeLogView();
    closeAiView();
    openDrawRoom(roomId);
  } else if (roomType === "table") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeLogView();
    closeAiView();
    openTableRoom(roomId);
  } else if (roomType === "log") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeAiView();
    openLogRoom(roomId);
  } else if (roomType === "ai") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    openAiRoom(roomId);
  } else {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    const meta = ROOM_TYPE_META[roomType] || {};
    setMessage(`${meta.label || "이 방"}은 다음 단계에서 열립니다. (준비 중)`);
  }
}

// welcome: 채널이 하나도 없는 사람이 처음 들어왔을 때(가입 직후 등) 인사말을 붙여 연다.
function openChannelModal({ welcome = false } = {}) {
  if (!dom.channelModal) return;
  setChannelModalTab("create");
  setChannelModalMessage("");
  const nick = state.auth.user?.displayName || state.auth.user?.username || "";
  if (dom.channelModalTitle) dom.channelModalTitle.textContent = welcome && nick ? `환영합니다, ${nick}님` : "채널";
  if (dom.channelWelcome) dom.channelWelcome.hidden = !welcome;
  dom.channelCreateName.value = "";
  dom.channelCreateName.placeholder = nick ? `${nick}의 채널` : "새 채널";
  dom.channelJoinCode.value = "";
  renderChannelMade();
  dom.channelModal.hidden = false;
  dom.channelCreateName.focus();
}
// 고른 방식(혼자/같이)에 따라 처음 만들어질 방을 미리 보여 준다(data-store CHANNEL_TEMPLATES 와 같게).
function renderChannelMade() {
  if (!dom.channelMade) return;
  const team = dom.channelWho?.querySelector(".active")?.dataset.template === "team";
  const rooms = team ? [["memo", "첫 메모"], ["voice", "일반"], ["chat", "잡담"]] : [["memo", "첫 메모"], ["memo", "할 일"]];
  dom.channelMade.innerHTML = "만들어지는 방 " + rooms.map(([type, name]) => `<span data-type="${type}">${name}</span>`).join("");
}
function closeChannelModal() { if (dom.channelModal) dom.channelModal.hidden = true; }
function setChannelModalTab(tab) {
  const create = tab !== "join";
  dom.channelTabCreate?.classList.toggle("active", create);
  dom.channelTabJoin?.classList.toggle("active", !create);
  if (dom.channelCreateForm) dom.channelCreateForm.hidden = !create;
  if (dom.channelJoinForm) dom.channelJoinForm.hidden = create;
  setChannelModalMessage("");
}
function setChannelModalMessage(text, ok = false) {
  if (!dom.channelModalMessage) return;
  dom.channelModalMessage.textContent = text || "";
  dom.channelModalMessage.classList.toggle("ok", Boolean(ok));
}

function openChannelMenu() {
  const channel = currentChannel();
  if (!channel || !dom.channelMenuModal) return;
  const owner = isChannelOwner(channel); // 대표자(공동대표 포함)
  const creator = isChannelCreator(channel); // 창설자만
  dom.channelInviteCode.textContent = channel.inviteCode || "------";
  dom.channelRenameInput.value = channel.name || "";
  if (dom.channelRenameInput) dom.channelRenameInput.disabled = !owner;
  if (dom.channelRenameButton) dom.channelRenameButton.hidden = !owner;
  if (dom.channelRolesButton) dom.channelRolesButton.hidden = !owner; // 역할·권한은 대표만
  if (dom.channelDeleteButton) {
    dom.channelDeleteButton.hidden = !creator; // 삭제는 창설자만
    // 다른 멤버가 남아 있으면 삭제 불가(창설자 혼자일 때만)
    const soloMember = (channel.members || []).length <= 1;
    dom.channelDeleteButton.disabled = !soloMember;
    dom.channelDeleteButton.title = soloMember ? "" : "다른 멤버가 있어 삭제할 수 없습니다. 먼저 모두 내보내세요.";
  }
  // 채널 아이콘: 대표자만 변경 가능
  if (dom.channelIconRow) dom.channelIconRow.hidden = !owner;
  setAvatar(dom.channelIconPreview, { avatar: channel.icon, displayName: channel.name });
  // AI방 설정: 대표자만, AI방이 하나라도 있을 때만 노출
  const hasAiRoom = (channel.rooms || []).some((r) => r.type === "ai");
  if (dom.aiSettingsRow) dom.aiSettingsRow.hidden = !(owner && hasAiRoom);
  if (owner && hasAiRoom) {
    const cfg = channel.aiConfig || { hasKey: false, model: "" };
    for (const provider of Object.keys(AI_PROVIDERS)) {
      dom.aiKeyInputs[provider].value = "";
      setAiKeyPlaceholder(provider, cfg.providers?.[provider]);
    }
    if (dom.aiModelInput) dom.aiModelInput.value = cfg.model || "";
    sendSocket({ type: "ai:models", channelId: channel.id });
    setAiSettingsState(cfg.hasKey ? "현재 키가 설정되어 있습니다." : "키가 없어 AI방을 쓸 수 없습니다.");
  }
  setChannelMenuMessage("");
  dom.channelMenuModal.hidden = false;
}
function closeChannelMenu() { if (dom.channelMenuModal) dom.channelMenuModal.hidden = true; }
function setChannelMenuMessage(text, ok = false) {
  if (!dom.channelMenuMessage) return;
  dom.channelMenuMessage.textContent = text || "";
  dom.channelMenuMessage.classList.toggle("ok", Boolean(ok));
}
