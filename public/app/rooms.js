// ===== 방 목록 · 방 트리 · 방 모달 =====
// 방 이름 거르기: 그려 둔 목록에서 안 맞는 방을 숨기고, 맞는 방이 든 그룹은 펼쳐 보인다(접힘 상태는 안 바꾼다).
function applyRoomFilter() {
  const q = (dom.roomFilter?.value || "").trim().toLowerCase();
  dom.roomList.classList.toggle("filtering", Boolean(q));
  if (dom.roomFilterCount) dom.roomFilterCount.textContent = "";
  if (!q) return;
  let hits = 0;
  for (const item of dom.roomList.querySelectorAll(".room-item")) {
    const match = (item.querySelector(".room-name")?.textContent || "").toLowerCase().includes(q);
    item.hidden = !match;
    if (match) hits += 1;
  }
  for (const group of [...dom.roomList.querySelectorAll(".room-group")].reverse()) {
    const any = group.querySelector(".room-item:not([hidden])");
    group.hidden = !any;
    const kids = group.querySelector(".room-group-rooms");
    if (kids && any) kids.hidden = false;
  }
  if (dom.roomFilterCount) dom.roomFilterCount.textContent = String(hits);
}

function legacyRoomLayout(channel) {
  const groups = Array.isArray(channel.roomGroups) ? channel.roomGroups : [];
  const groupIds = new Set(groups.map((group) => group.id));
  const groupedRooms = new Map(groups.map((group) => [group.id, []]));
  const root = [];
  for (const room of channel.rooms || []) {
    if (groupIds.has(room.groupId)) groupedRooms.get(room.groupId).push({ kind: "room", id: room.id });
    else root.push({ kind: "room", id: room.id });
  }
  for (const group of groups) {
    root.push({ kind: "group", id: group.id, children: groupedRooms.get(group.id) || [] });
  }
  return root;
}

// roomLayout 이 없는 기존 채널은 예전 groupId 배열 순서를 그대로 트리로 바꿔 보여 준다.
// 잘못되거나 일부만 들어온 layout 때문에 방/그룹이 사라지지 않도록 누락 항목은 루트에 보충한다.
function normalizedRoomLayout(channel) {
  const rooms = Array.isArray(channel.rooms) ? channel.rooms : [];
  const groups = Array.isArray(channel.roomGroups) ? channel.roomGroups : [];
  const raw = channel.roomLayout;
  if (!Array.isArray(raw) || (!raw.length && (rooms.length || groups.length))) return legacyRoomLayout(channel);

  const roomIds = new Set(rooms.map((room) => room.id));
  const groupIds = new Set(groups.map((group) => group.id));
  const seenRooms = new Set();
  const seenGroups = new Set();
  const groupNodes = new Map();
  const normalize = (nodes, ancestors = new Set()) => {
    const result = [];
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (node?.kind === "room" && roomIds.has(node.id) && !seenRooms.has(node.id)) {
        seenRooms.add(node.id);
        result.push({ kind: "room", id: node.id });
      } else if (node?.kind === "group" && groupIds.has(node.id) && !seenGroups.has(node.id) && !ancestors.has(node.id)) {
        seenGroups.add(node.id);
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(node.id);
        const normalized = { kind: "group", id: node.id, children: normalize(node.children, nextAncestors) };
        groupNodes.set(node.id, normalized);
        result.push(normalized);
      }
    }
    return result;
  };
  const layout = normalize(raw);

  // 서버 갱신 중 생긴 부분 layout도 안전하게 표시한다. 기존 그룹 관계는 가능한 한 유지한다.
  for (const group of groups) {
    if (seenGroups.has(group.id)) continue;
    const node = { kind: "group", id: group.id, children: [] };
    seenGroups.add(group.id);
    groupNodes.set(group.id, node);
    layout.push(node);
  }
  for (const room of rooms) {
    if (seenRooms.has(room.id)) continue;
    const node = { kind: "room", id: room.id };
    const parent = groupNodes.get(room.groupId);
    if (parent) parent.children.push(node);
    else layout.push(node);
    seenRooms.add(room.id);
  }
  return layout;
}

function visibleRoomLayout(channel, layout, owner) {
  const roomsById = new Map((channel.rooms || []).map((room) => [room.id, room]));
  const filter = (nodes) => {
    const result = [];
    for (const node of nodes || []) {
      if (node.kind === "room") {
        const room = roomsById.get(node.id);
        if (room && canSeeRoom(channel, room)) result.push(node);
      } else if (node.kind === "group") {
        const children = filter(node.children);
        // 일반 멤버에게는 보이는 자손 방이 없는 그룹 전체를 숨긴다.
        if (owner || children.length) result.push({ kind: "group", id: node.id, children });
      }
    }
    return result;
  };
  return filter(layout);
}

function countLayoutRooms(nodes) {
  let count = 0;
  for (const node of nodes || []) count += node.kind === "room" ? 1 : countLayoutRooms(node.children);
  return count;
}

function fillRoomParentSelect(select, channel, selectedId = "") {
  if (!select || !channel) return;
  select.innerHTML = "";
  const root = document.createElement("option");
  root.value = "";
  root.textContent = "최상위";
  select.append(root);
  const groupsById = new Map((channel.roomGroups || []).map((group) => [group.id, group]));
  const appendGroups = (nodes, depth = 0) => {
    for (const node of nodes || []) {
      if (node.kind !== "group") continue;
      const group = groupsById.get(node.id);
      if (!group) continue;
      const option = document.createElement("option");
      option.value = group.id;
      option.textContent = `${"\u00a0\u00a0".repeat(depth)}${depth ? "↳ " : ""}${group.name}`;
      select.append(option);
      appendGroups(node.children, depth + 1);
    }
  };
  appendGroups(normalizedRoomLayout(channel));
  select.value = [...select.options].some((option) => option.value === selectedId) ? selectedId : "";
}

function buildRoomTree(channel, nodes, owner, parentGroupId, root = false) {
  const body = document.createElement("div");
  body.className = `room-group-rooms room-tree-children${root ? " room-tree-root" : ""}`;
  body.dataset.roomTreeParent = parentGroupId || "";
  const roomsById = new Map((channel.rooms || []).map((room) => [room.id, room]));
  const groupsById = new Map((channel.roomGroups || []).map((group) => [group.id, group]));
  for (const node of nodes || []) {
    if (node.kind === "room") {
      const room = roomsById.get(node.id);
      if (room) body.append(buildRoomItem(channel, room, owner));
    } else if (node.kind === "group") {
      const group = groupsById.get(node.id);
      if (group) body.append(buildRoomGroup(channel, group, node.children || [], owner));
    }
  }
  if (owner && !(nodes || []).length) {
    body.append(el("div", `room-group-empty room-tree-empty${root ? " room-root-empty" : ""}`,
      root ? "그룹 없이 두기" : "비어 있음 · 방을 끌어다 놓으세요"));
  }
  return body;
}

function roomGroupCollapseKey(channelId, groupId) {
  return `${channelId}:${groupId}`;
}

function isRoomGroupCollapsed(channelId, groupId) {
  return state.collapsedRoomGroups.has(roomGroupCollapseKey(channelId, groupId));
}

function toggleRoomGroup(channelId, groupId) {
  const key = roomGroupCollapseKey(channelId, groupId);
  if (state.collapsedRoomGroups.has(key)) state.collapsedRoomGroups.delete(key);
  else state.collapsedRoomGroups.add(key);
  try { localStorage.setItem("accordCollapsedRoomGroups", JSON.stringify([...state.collapsedRoomGroups])); } catch {}
  renderRooms();
}

function buildRoomGroup(channel, group, children, owner) {
  const section = document.createElement("section");
  section.className = "room-group room-tree-node";
  section.dataset.roomGroupId = group.id;
  section.dataset.roomNodeKind = "group";
  section.dataset.roomNodeId = group.id;
  if (owner) section.classList.add("room-group-draggable");
  const collapsed = isRoomGroupCollapsed(channel.id, group.id);
  if (collapsed) section.classList.add("collapsed");

  const head = document.createElement("div");
  head.className = "room-group-head";
  const toggle = document.createElement("button");
  toggle.className = "room-group-toggle";
  toggle.dataset.roomGroupToggle = group.id;
  toggle.dataset.channelId = channel.id;
  toggle.setAttribute("aria-expanded", String(!collapsed));
  if (owner) toggle.title = "드래그해 그룹 위치 변경";
  toggle.innerHTML = `<span class="room-group-caret" aria-hidden="true">▾</span><span class="room-group-name"></span><span class="room-group-count">${countLayoutRooms(children)}</span>`;
  toggle.querySelector(".room-group-name").textContent = group.name;
  head.append(toggle);
  if (owner) {
    const add = document.createElement("button");
    add.className = "room-group-action add";
    add.dataset.roomGroupAddRoom = group.id;
    add.title = "이 그룹에 방 만들기";
    add.textContent = "+";
    const rename = document.createElement("button");
    rename.className = "room-group-action";
    rename.dataset.roomGroupRename = group.id;
    rename.title = "그룹 이름 변경";
    rename.textContent = "✎";
    const del = document.createElement("button");
    del.className = "room-group-action danger";
    del.dataset.roomGroupDelete = group.id;
    del.title = "그룹 삭제 (내용은 상위 위치로 이동)";
    del.textContent = "×";
    head.append(add, rename, del);
  }
  section.append(head);

  const body = buildRoomTree(channel, children, owner, group.id);
  body.hidden = collapsed;
  section.append(body);
  return section;
}

function buildRoomItem(channel, room, owner) {
  const meta = ROOM_TYPE_META[room.type] || ROOM_TYPE_META.voice;
  const item = document.createElement("div");
  item.className = `room-item room-tree-node t-${room.type}`;
  item.dataset.roomNodeKind = "room";
  item.dataset.roomNodeId = room.id;
  if (owner) item.classList.add("room-draggable");
  if (state.currentRoom?.id === room.id) item.classList.add("active");
  if (state.activeChat?.roomId === room.id) item.classList.add("active");
  if (memoPaneOf(room.id)) item.classList.add("active");
  if (state.draw?.roomId === room.id) item.classList.add("active");
  if (state.table?.roomId === room.id) item.classList.add("active");
  if (state.activeLog?.roomId === room.id) item.classList.add("active");

  const head = document.createElement("button");
  head.className = "room-item-head";
  head.dataset.roomId = room.id;
  head.dataset.roomType = room.type;
  const icon = document.createElement("span");
  icon.className = "room-icon";
  icon.innerHTML = uiIcon(room.type);
  icon.title = meta.label;
  const name = document.createElement("span");
  name.className = "room-name";
  name.textContent = room.name;
  head.append(icon, name);
  if (state.activeChat?.roomId === room.id && memoSessions().length) head.title = "한 번 더 누르면 채팅만 크게 보기";

  // 지금 내가 실제로 접속(음성)해 있는 방을 거슬리지 않게 표시한다.
  // 채팅·메모 등 다른 방을 열어 봐도 음성방 접속은 유지되므로, 파란 active(=보는 방)와
  // 구분해 초록 '여기' 칩으로 어디에 있는지 한눈에 알 수 있게 한다.
  if (state.currentRoom?.id === room.id) {
    item.classList.add("here");
    const here = document.createElement("span");
    here.className = "room-here";
    here.textContent = "여기";
    here.title = "지금 이 방에 접속해 있습니다";
    head.append(here);
  }

  // 통화방뿐 아니라 채팅·메모·그림판·로그방을 지금 보고 있는 사람도 방 옆에 표시해
  // 다른 사람이 어디에 있는지 알 수 있게 한다.
  // 들어와 있는 사람은 이름 줄 대신 작은 얼굴로 보인다(통화방 = 통화 중, 그 외 = 보는 중).
  const occupants = state.presence[room.id] || [];
  if (occupants.length) {
    const faces = el("span", "room-faces");
    faces.title = `${occupants.map((o) => o.name).join(", ")} ${room.type === "voice" ? "통화 중" : "보는 중"}`;
    for (const occ of occupants.slice(0, 4)) {
      const face = el("span", "room-face");
      setAvatar(face, channel.members?.find((m) => m.id === occ.userId) || { displayName: occ.name });
      faces.append(face);
    }
    if (occupants.length > 4) faces.append(el("span", "room-faces-more", `+${occupants.length - 4}`));
    head.append(faces);
  }
  if (isRoomMuted(room.id)) {
    const mute = document.createElement("span");
    mute.className = "room-muted";
    mute.textContent = "🔕";
    mute.title = "이 방의 알림음이 꺼져 있습니다";
    head.append(mute);
  }
  const unread = room.type === "chat" ? (state.chatUnread[room.id] || 0) : 0;
  const mentions = room.type === "chat" ? (state.chatMentions[room.id] || 0) : 0;
  if (unread > 0 && state.activeChat?.roomId !== room.id) {
    const badge = document.createElement("span");
    badge.className = "room-unread" + (mentions > 0 ? " mention" : "");
    badge.textContent = mentions > 0 ? "@" : (unread > 99 ? "99+" : String(unread));
    badge.title = mentions > 0 ? `나를 맨션한 메시지 ${mentions}개` : `읽지 않은 메시지 ${unread}개`;
    head.append(badge);
  }
  if (owner) {
    const del = document.createElement("button");
    del.className = "room-del";
    del.dataset.roomDelete = room.id;
    del.dataset.channelId = channel.id;
    del.title = "방 삭제";
    del.textContent = "×";
    head.append(del);
  }
  item.append(head);
  return item;
}

let roomGroupModalEl = null;
let roomGroupEditId = "";

function closeRoomGroupModal() {
  roomGroupModalEl?.remove();
  roomGroupModalEl = null;
  roomGroupEditId = "";
}

function openRoomGroupModal(groupId = "", parentGroupId = "") {
  const channel = currentChannel();
  if (!channel || !canManageRooms(channel)) return;
  closeRoomGroupModal();
  const group = (channel.roomGroups || []).find((g) => g.id === groupId) || null;
  roomGroupEditId = group?.id || "";
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal room-group-modal" role="dialog" aria-modal="true" aria-labelledby="roomGroupModalTitle">
      <header class="modal-head">
        <h2 id="roomGroupModalTitle">${group ? "그룹 이름 변경" : "방 그룹 만들기"}</h2>
        <button class="ghost small" data-room-group-close="1" type="button">닫기</button>
      </header>
      <div class="modal-body">
        <label class="field"><span>그룹 이름</span><input data-room-group-name maxlength="32" autocomplete="off" placeholder="예: 프로젝트" /></label>
        ${group ? "" : '<label class="field"><span>위치</span><select data-room-group-parent></select></label>'}
        <p class="account-message" data-room-group-message aria-live="polite"></p>
        <div class="modal-actions"><button class="primary" data-room-group-save="1" type="button">${group ? "저장" : "만들기"}</button></div>
      </div>
    </div>`;
  document.body.append(backdrop);
  roomGroupModalEl = backdrop;
  const input = backdrop.querySelector("[data-room-group-name]");
  const parentSelect = backdrop.querySelector("[data-room-group-parent]");
  input.value = group?.name || "";
  if (parentSelect) fillRoomParentSelect(parentSelect, channel, parentGroupId);
  const submit = () => {
    const activeChannel = currentChannel();
    const name = input.value.trim();
    if (!activeChannel || !name) {
      backdrop.querySelector("[data-room-group-message]").textContent = "그룹 이름을 입력해 주세요.";
      input.focus();
      return;
    }
    sendSocket({
      type: roomGroupEditId ? "channel:rename-room-group" : "channel:add-room-group",
      channelId: activeChannel.id,
      ...(roomGroupEditId ? { groupId: roomGroupEditId } : { parentGroupId: parentSelect?.value || "" }),
      name,
    });
    closeRoomGroupModal();
  };
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop || event.target.closest?.("[data-room-group-close]")) closeRoomGroupModal();
    else if (event.target.closest?.("[data-room-group-save]")) submit();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); submit(); }
    else if (event.key === "Escape") closeRoomGroupModal();
  });
  window.setTimeout(() => { input.focus(); input.select(); }, 0);
}

let roomTreeDropIndicator = null;
let roomPointerDrag = null;
let suppressRoomClickUntil = 0;

function ensureRoomTreeDropIndicator() {
  if (!roomTreeDropIndicator) roomTreeDropIndicator = el("div", "room-tree-drop-indicator");
  return roomTreeDropIndicator;
}

function clearRoomTreeDropTargets() {
  dom.roomList?.querySelectorAll(".room-group.drop-into").forEach((node) => node.classList.remove("drop-into"));
}

function directRoomGroupBody(section) {
  return section?.querySelector?.(":scope > .room-tree-children") || null;
}

function canDropRoomTreeIn(container) {
  if (!container?.matches?.(".room-tree-children") || !dom.roomList?.contains(container)) return false;
  const drag = roomPointerDrag;
  // 그룹을 자기 자신 또는 자신의 자손 그룹 안으로 넣으면 순환 구조가 된다.
  return !(drag?.kind === "group" && drag.source?.contains(container));
}

function placeRoomTreeDropIndicator(container, before = null) {
  if (!canDropRoomTreeIn(container)) return false;
  const indicator = ensureRoomTreeDropIndicator();
  const empty = [...container.children].find((child) => child.classList?.contains("room-tree-empty")) || null;
  container.insertBefore(indicator, before?.parentElement === container ? before : empty);
  // 들어갈 그룹 전체(머리줄+내용)를 칠한다. 칠해진 그룹이 없으면 그룹 밖(최상위)이다.
  if (!container.classList.contains("room-tree-root")) container.parentElement?.classList.add("drop-into");
  return true;
}

// 드롭 위치 판정은 '어느 칸 위에 있나'만 본다(칸 안의 높이 비율로 안/밖을 가르지 않는다).
//   그룹 머리줄 어디든 → 그 그룹 안(펼쳐져 있으면 맨 위, 접혀 있으면 맨 끝)
//   펼친 그룹의 내용 영역 → 그 그룹 안, 커서 높이의 방 사이
//   방 위 → 그 방의 앞/뒤(같은 그룹 안)
// 그룹 앞에 두려면 앞쪽 방의 아래 절반, 뒤에 두려면 다음 방의 위 절반에 놓는다.
function updateRoomTreePointerDrop(clientX, clientY) {
  // 히트 테스트(elementFromPoint)와 위치 계산(getBoundingClientRect)이 반드시 같은 레이아웃을
  // 보도록, 이전 프레임에서 꽂아 둔 인디케이터를 먼저 뗀다.
  clearRoomTreeDropTargets();
  roomTreeDropIndicator?.remove();
  const point = document.elementFromPoint(clientX, clientY);
  if (!point || (!dom.roomList?.contains(point) && point !== dom.roomList)) return false;

  const container = point.closest?.(".room-tree-children") || null;
  let over = point.closest?.(".room-tree-node") || null;
  // 빈 그룹 영역에서는 closest 노드가 그 영역을 소유한 그룹이므로 형제가 아니라 내부 드롭으로 본다.
  if (over?.parentElement !== container) over = null;

  if (over?.dataset.roomNodeKind === "group" && over !== roomPointerDrag?.source) {
    const head = over.querySelector(":scope > .room-group-head");
    const body = directRoomGroupBody(over);
    if (head && clientY < head.getBoundingClientRect().bottom) {
      // 접힌 그룹은 펼치지 않는다(커서 밑 레이아웃이 갑자기 바뀌지 않게). 드롭하면 그때 펼친다.
      const first = body?.hidden ? null : body?.querySelector(":scope > .room-tree-node");
      return placeRoomTreeDropIndicator(body, first);
    }
    // 그룹 카드의 옆·아래 여백: 내용 높이 안이면 그 그룹 안, 그 아래면 그룹 뒤.
    if (body && !body.hidden && clientY < body.getBoundingClientRect().bottom) {
      return placeRoomTreeDropIndicator(body, roomTreeBeforeNodeAt(body, clientY));
    }
    return placeRoomTreeDropIndicator(container, over.nextSibling);
  }

  if (over && canDropRoomTreeIn(container)) {
    const target = over.dataset.roomNodeKind === "group" ? (over.querySelector(":scope > .room-group-head") || over) : over;
    const rect = target.getBoundingClientRect();
    return placeRoomTreeDropIndicator(container, clientY > rect.top + rect.height / 2 ? over.nextSibling : over);
  }

  if (container) {
    return canDropRoomTreeIn(container) && placeRoomTreeDropIndicator(container, roomTreeBeforeNodeAt(container, clientY));
  }

  // 트리 아래의 빈 영역은 루트 마지막 위치로 취급한다.
  const root = dom.roomList.querySelector(".room-tree-root");
  return root ? placeRoomTreeDropIndicator(root, roomTreeBeforeNodeAt(root, clientY)) : false;
}

// 커서를 따라다니는 이름표: "op → 빈그룹" / "op → 최상위". 어디로 들어가는지 글로도 확정해 준다.
function updateRoomDragGhost(drag, clientX, clientY) {
  if (!drag.ghost) {
    drag.ghost = el("div", "room-drag-ghost");
    document.body.append(drag.ghost);
  }
  const host = drag.hasTarget ? roomTreeDropIndicator?.parentElement : null;
  const groupName = host && !host.classList.contains("room-tree-root")
    ? host.parentElement?.querySelector(":scope > .room-group-head .room-group-name")?.textContent
    : "";
  drag.ghost.textContent = !drag.hasTarget ? `${drag.label} · 여기에는 놓을 수 없습니다`
    : groupName ? `${drag.label} → 📁 ${groupName}` : `${drag.label} → 최상위`;
  drag.ghost.classList.toggle("invalid", !drag.hasTarget);
  drag.ghost.style.transform = `translate(${clientX + 14}px, ${clientY + 14}px)`;
}

function roomTreeBeforeNodeAt(container, clientY) {
  for (const child of container.children) {
    if (!child.matches?.(".room-tree-node") || child === roomTreeDropIndicator) continue;
    const rect = child.dataset.roomNodeKind === "group"
      ? (child.querySelector(":scope > .room-group-head") || child).getBoundingClientRect()
      : child.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return child;
  }
  return null;
}

function scrollRoomTreeForPointer(clientY) {
  const list = dom.roomList;
  if (!list) return;
  const rect = list.getBoundingClientRect();
  const edge = Math.min(56, rect.height / 4);
  let delta = 0;
  if (clientY < rect.top + edge) delta = -Math.ceil((rect.top + edge - clientY) / 4);
  else if (clientY > rect.bottom - edge) delta = Math.ceil((clientY - (rect.bottom - edge)) / 4);
  if (delta) list.scrollTop += Math.max(-18, Math.min(18, delta));
}

function serializeRoomTreeNode(element, drag) {
  const kind = element?.dataset.roomNodeKind;
  const id = element?.dataset.roomNodeId;
  if (kind === "room" && id) return { kind, id };
  if (kind === "group" && id) {
    return { kind, id, children: serializeRoomTreeContainer(directRoomGroupBody(element), drag) };
  }
  return null;
}

function serializeRoomTreeContainer(container, drag) {
  const layout = [];
  for (const child of container?.children || []) {
    if (child === roomTreeDropIndicator) {
      const moved = serializeRoomTreeNode(drag.source, drag);
      if (moved) layout.push(moved);
    } else if (child === drag.source) {
      continue;
    } else if (child.matches?.(".room-tree-node")) {
      const node = serializeRoomTreeNode(child, drag);
      if (node) layout.push(node);
    }
  }
  return layout;
}

function roomLayoutContainsEveryNode(layout, channel) {
  const expectedRooms = new Set((channel.rooms || []).map((room) => room.id));
  const expectedGroups = new Set((channel.roomGroups || []).map((group) => group.id));
  const seenRooms = new Set();
  const seenGroups = new Set();
  const visit = (nodes) => {
    for (const node of nodes || []) {
      if (node.kind === "room") {
        if (!expectedRooms.has(node.id) || seenRooms.has(node.id)) return false;
        seenRooms.add(node.id);
      } else if (node.kind === "group") {
        if (!expectedGroups.has(node.id) || seenGroups.has(node.id)) return false;
        seenGroups.add(node.id);
        if (!visit(node.children)) return false;
      } else return false;
    }
    return true;
  };
  return visit(layout) && seenRooms.size === expectedRooms.size && seenGroups.size === expectedGroups.size;
}

function clearRoomPointerDrag() {
  dom.roomList?.classList.remove("room-pointer-drag-active");
  dom.roomList?.querySelectorAll(".dragging, .dragging-group").forEach((node) => node.classList.remove("dragging", "dragging-group"));
  clearRoomTreeDropTargets();
  roomTreeDropIndicator?.remove();
  roomPointerDrag?.ghost?.remove();
  roomPointerDrag = null;
  state.roomDragHeld = false;
  if (state.roomRenderPending) {
    state.roomRenderPending = false;
    renderRooms();
  }
}

function finishRoomPointerDrag(event, commit) {
  const drag = roomPointerDrag;
  if (!drag) return;
  if (drag.active) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    suppressRoomClickUntil = Date.now() + 400;
    const channel = currentChannel();
    if (commit && drag.hasTarget && channel && canManageRooms(channel)) {
      const root = dom.roomList.querySelector(".room-tree-root");
      const layout = serializeRoomTreeContainer(root, drag);
      if (roomLayoutContainsEveryNode(layout, channel)) {
        sendSocket({ type: "channel:reorder-room-layout", channelId: channel.id, layout });
        // 서버 응답을 기다리는 동안 원래 자리로 튀었다 돌아오지 않게 바로 반영한다(서버가 곧 확정본을 다시 보낸다).
        channel.roomLayout = layout;
        // 접힌 그룹에 넣었으면 펼쳐서 들어간 결과를 바로 보여 준다.
        const host = roomTreeDropIndicator?.parentElement;
        const targetGroupId = host && !host.classList.contains("room-tree-root") ? host.parentElement?.dataset.roomGroupId : "";
        if (targetGroupId && isRoomGroupCollapsed(channel.id, targetGroupId)) {
          state.collapsedRoomGroups.delete(roomGroupCollapseKey(channel.id, targetGroupId));
          try { localStorage.setItem("accordCollapsedRoomGroups", JSON.stringify([...state.collapsedRoomGroups])); } catch {}
        }
        state.roomRenderPending = true;
      } else {
        // 내게 숨겨진 방은 목록에 없어 전체 순서를 만들 수 없다.
        setMessage("볼 수 없는 방이 있어 순서를 바꿀 수 없습니다.");
      }
    }
  }
  clearRoomPointerDrag();
}

function confirmRemoveRoomGroup(groupId) {
  const channel = currentChannel();
  if (channel && window.confirm("이 그룹을 삭제할까요? 내부 방과 하위 그룹은 상위 위치로 이동합니다.")) {
    sendSocket({ type: "channel:remove-room-group", channelId: channel.id, groupId });
  }
}

// 터치(폰·태블릿)에서는 끌어 옮기기가 스크롤에 먹혀(pointercancel) 순서를 못 바꾼다.
// 길게 눌러 여는 메뉴에서 '위로/아래로/그룹으로 이동…' 으로 같은 layout 을 만들어 보낸다.
function isRoomMoveMenuWanted() {
  return isMobileWeb() || window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

function locateRoomTreeNode(nodes, kind, id) {
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].kind === kind && nodes[i].id === id) return { list: nodes, index: i };
    const found = nodes[i].kind === "group" && locateRoomTreeNode(nodes[i].children, kind, id);
    if (found) return found;
  }
  return null;
}

// to: "up" | "down" | { parentId } ("" = 최상위)
function moveRoomTreeNode(kind, id, to) {
  const channel = currentChannel();
  if (!channel || !canManageRooms(channel)) return;
  const layout = structuredClone(normalizedRoomLayout(channel));
  const at = locateRoomTreeNode(layout, kind, id);
  if (!at) return;
  if (to === "up" || to === "down") {
    const next = at.index + (to === "up" ? -1 : 1);
    if (next < 0 || next >= at.list.length) return;
    [at.list[at.index], at.list[next]] = [at.list[next], at.list[at.index]];
  } else {
    const host = to.parentId ? locateRoomTreeNode(layout, "group", to.parentId) : null;
    const target = host ? host.list[host.index].children : layout;
    // 그룹을 자기 자신이나 자손 그룹 안으로 넣으면 순환 구조가 된다.
    if (kind === "group" && host && locateRoomTreeNode([at.list[at.index]], "group", to.parentId)) return;
    target.push(at.list.splice(at.index, 1)[0]);
  }
  if (!roomLayoutContainsEveryNode(layout, channel)) {
    setMessage("볼 수 없는 방이 있어 순서를 바꿀 수 없습니다.");
    return;
  }
  sendSocket({ type: "channel:reorder-room-layout", channelId: channel.id, layout });
  // 접힌 그룹에 넣었으면 펼쳐서 들어간 결과를 보여 준다(끌어 옮기기와 같다).
  if (to.parentId && isRoomGroupCollapsed(channel.id, to.parentId)) toggleRoomGroup(channel.id, to.parentId);
}

function roomMoveMenuItems(kind, id, pos) {
  const channel = currentChannel();
  const at = channel && locateRoomTreeNode(normalizedRoomLayout(channel), kind, id);
  if (!at) return [];
  const items = [];
  if (at.index > 0) items.push({ label: "위로 이동", action: () => moveRoomTreeNode(kind, id, "up") });
  if (at.index < at.list.length - 1) items.push({ label: "아래로 이동", action: () => moveRoomTreeNode(kind, id, "down") });
  items.push({
    label: "그룹으로 이동…",
    action: () => {
      // 대상 목록은 방 만들기 모달의 상위 그룹 선택과 같은 순서·들여쓰기로 만든다.
      const select = document.createElement("select");
      fillRoomParentSelect(select, channel);
      const targets = [...select.options].filter((option) => !(kind === "group" && option.value
        && locateRoomTreeNode([at.list[at.index]], "group", option.value)));
      openChatContextMenu(targets.map((option) => ({
        label: option.textContent,
        action: () => moveRoomTreeNode(kind, id, { parentId: option.value }),
      })), pos);
    },
  });
  return items;
}

function bindRoomDragEvents() {
  dom.memberList?.addEventListener("click", (event) => {
    const jump = event.target?.closest?.("[data-memo-jump]");
    const controller = state.memo?.pane.controller;
    if (jump && controller) { controller.setSelection(Number(jump.dataset.memoJump) || 0); controller.focus(); return; }
    const link = event.target?.closest?.("[data-memo-link]");
    if (link) openRoom(link.dataset.memoLink, "memo");
  });
  dom.chatSideClose?.addEventListener("click", closeChatView);
  dom.mainHome?.addEventListener("click", (event) => {
    const tab = event.target?.closest?.("[data-home-tab]");
    if (tab) { state.homeSel[state.currentChannelId] = tab.dataset.homeTab; renderHome(); return; }
    if (event.target?.closest?.("[data-home-call]")) { showCallView(); return; }
    const target = event.target?.closest?.("[data-home-open]");
    if (!target) return;
    const room = currentChannel()?.rooms.find((r) => r.id === target.dataset.homeOpen);
    if (room) openRoom(room.id, room.type);
  });
  dom.roomFilter?.addEventListener("input", renderRooms); // 새로 그린 뒤 거른다(지우면 숨김·펼침이 원래대로)
  dom.roomFilter?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { dom.roomFilter.value = ""; renderRooms(); dom.roomFilter.blur(); }
    // Enter: 걸러진 첫 방을 연다.
    if (event.key === "Enter" && !event.isComposing) dom.roomList.querySelector(".room-item:not([hidden]) .room-item-head")?.click();
  });
  dom.roomList?.addEventListener("pointerdown", (event) => {
    // 거르는 중엔 숨은 방이 있어 끌어 놓으면 순서가 틀어진다.
    if (event.button !== 0 || roomPointerDrag || dom.roomList.classList.contains("filtering")) return;
    const channel = currentChannel();
    if (!channel || !canManageRooms(channel) || rolePreview.active) return;
    const item = event.target?.closest?.('.room-item.room-draggable[data-room-node-kind="room"]');
    if (item && !event.target?.closest?.("[data-room-delete]")) {
      const label = item.querySelector(".room-name")?.textContent || "방";
      roomPointerDrag = { kind: "room", id: item.dataset.roomNodeId, label, source: item, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, hasTarget: false };
    } else {
      const group = event.target?.closest?.('.room-group.room-group-draggable[data-room-node-kind="group"]');
      const head = event.target?.closest?.(".room-group-head");
      if (!group || head?.parentElement !== group || event.target?.closest?.(".room-group-action")) return;
      const label = `📁 ${head.querySelector(".room-group-name")?.textContent || "그룹"}`;
      roomPointerDrag = { kind: "group", id: group.dataset.roomNodeId, label, source: group, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, hasTarget: false };
    }
  });

  window.addEventListener("pointermove", (event) => {
    const drag = roomPointerDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      drag.active = true;
      state.roomDragHeld = true;
      // 누른 뒤 움직이기 전에 목록이 다시 그려졌을 수 있으니 지금 화면의 같은 요소로 바꿔 잡는다.
      drag.source = dom.roomList.querySelector(`[data-room-node-kind="${drag.kind}"][data-room-node-id="${CSS.escape(drag.id)}"]`) || drag.source;
      roomTreeDropIndicator?.remove();
      dom.roomList.classList.add("room-pointer-drag-active");
      drag.source.classList.add(drag.kind === "room" ? "dragging" : "dragging-group");
    }
    event.preventDefault();
    scrollRoomTreeForPointer(event.clientY);
    drag.hasTarget = updateRoomTreePointerDrop(event.clientX, event.clientY);
    updateRoomDragGhost(drag, event.clientX, event.clientY);
  });

  window.addEventListener("pointerup", (event) => {
    if (roomPointerDrag?.pointerId === event.pointerId) finishRoomPointerDrag(event, true);
  });
  window.addEventListener("pointercancel", (event) => {
    if (roomPointerDrag?.pointerId === event.pointerId) finishRoomPointerDrag(event, false);
  });
  // 일부 Chromium 드래그 경로에서 pointerup 없이 mouseup만 오는 경우도 종료를 보장한다.
  window.addEventListener("mouseup", (event) => {
    if (roomPointerDrag && event.button === 0) finishRoomPointerDrag(event, true);
  });
  window.addEventListener("blur", () => finishRoomPointerDrag(null, false));
}

// parentGroupId 를 안 주면 지금 열어 둔 방이 있는 그룹에 만든다.
function openRoomModal(parentGroupId = "") {
  if (!dom.roomModal) return;
  const channel = currentChannel();
  dom.roomModalName.value = "";
  if (channel) fillRoomParentSelect(dom.roomModalParent, channel, parentGroupId || currentRoomGroupId(channel));
  setRoomModalMessage("");
  finishRoomAdd();
  const last = localStorage.getItem("accordLastRoomType") || "memo";
  const pick = document.querySelector(`input[name="roomType"][value="${CSS.escape(last)}"]`) || document.querySelector('input[name="roomType"][value="memo"]');
  if (pick) pick.checked = true;
  updateRoomModalPlaceholder();
  dom.roomModal.hidden = false;
  dom.roomModalName.focus();
}
function closeRoomModal() { finishRoomAdd(); if (dom.roomModal) dom.roomModal.hidden = true; }
// 방 추가 대기 끝내기: message 가 있으면 창에 남겨 보여 준다.
function finishRoomAdd(message = "") {
  clearTimeout(state.pendingRoomAddTimer);
  state.pendingRoomAdd = null;
  if (dom.roomModalConfirm) dom.roomModalConfirm.disabled = false;
  if (message) setRoomModalMessage(message);
}
// channels 가 새로 오면 방금 추가한 방(전에 없던 같은 종류의 방)을 찾아 창을 닫고 연다.
function resolvePendingRoomAdd() {
  const pending = state.pendingRoomAdd;
  if (!pending) return;
  const channel = state.channels.find((c) => c.id === pending.channelId);
  const room = channel?.rooms?.find((r) => !pending.known.has(r.id) && r.type === pending.type);
  if (!room) return;
  closeRoomModal();
  // 통화 중에 통화방을 만들면 지금 통화를 끊지 않게 열지 않는다.
  if (state.currentChannelId === channel.id && (room.type !== "voice" || !state.currentRoom)) openRoom(room.id, room.type);
}
function updateRoomModalPlaceholder() {
  const type = document.querySelector('input[name="roomType"]:checked')?.value || "memo";
  if (dom.roomModalName) dom.roomModalName.placeholder = `비워 두면 “${ROOM_TYPE_META[type]?.label || "새 방"}”`;
}
// 지금 열어 둔 방(메모 · 채팅 · 통화 …)이 들어 있는 그룹 id. 없으면 "" (최상위).
function currentRoomGroupId(channel) {
  const openId = activeMemoPane?.session?.roomId || state.activeChat?.roomId || state.currentRoom?.id || state.draw?.roomId || state.table?.roomId || "";
  if (!openId) return "";
  const find = (nodes, parent) => {
    for (const node of nodes || []) {
      if (node.kind === "room" && node.id === openId) return parent;
      if (node.kind === "group") { const hit = find(node.children, node.id); if (hit !== null) return hit; }
    }
    return null;
  };
  return find(normalizedRoomLayout(channel), "") || "";
}
function setRoomModalMessage(text, ok = false) {
  if (!dom.roomModalMessage) return;
  dom.roomModalMessage.textContent = text || "";
  dom.roomModalMessage.classList.toggle("ok", Boolean(ok));
}

// 방 이름 변경 모달(우클릭에서 호출)
let roomRenameTargetId = "";
function openRoomRenameModal(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found || !dom.roomRenameModal) return;
  roomRenameTargetId = roomId;
  dom.roomRenameInput.value = found.room.name || "";
  if (dom.roomRenameMessage) dom.roomRenameMessage.textContent = "";
  // 인원/읽기전용/방별권한은 대표자 전용. 방 이름 변경 권한만 있는 유저에겐 이름 필드만 보인다.
  const owner = isChannelOwner(found.channel);
  const isVoice = owner && found.room.type === "voice";
  const canReadOnly = owner && ["chat", "memo", "draw", "table"].includes(found.room.type);
  if (dom.roomLimitField) dom.roomLimitField.hidden = !isVoice;
  if (dom.roomLimitInput) dom.roomLimitInput.value = String(found.room.limit || 8);
  if (dom.roomReadOnlyField) dom.roomReadOnlyField.hidden = !canReadOnly;
  if (dom.roomReadOnlyInput) dom.roomReadOnlyInput.checked = Boolean(found.room.readOnly);
  if (dom.roomPermsButton) dom.roomPermsButton.hidden = !owner;
  if (dom.roomStatsButton) dom.roomStatsButton.hidden = !owner;
  dom.roomRenameModal.hidden = false;
  dom.roomRenameInput.focus();
  dom.roomRenameInput.select();
}
function closeRoomRenameModal() {
  if (dom.roomRenameModal) dom.roomRenameModal.hidden = true;
  roomRenameTargetId = "";
}
function confirmRoomRename() {
  const found = findRoomInChannels(roomRenameTargetId);
  if (!found) { closeRoomRenameModal(); return; }
  const name = (dom.roomRenameInput.value || "").trim();
  if (!name) { if (dom.roomRenameMessage) dom.roomRenameMessage.textContent = "이름을 입력해 주세요."; return; }
  if (name !== found.room.name) {
    sendSocket({ type: "channel:rename-room", channelId: found.channel.id, roomId: roomRenameTargetId, name });
  }
  // 인원/읽기전용은 대표자만(서버도 재확인). 이름만 바꾸는 권한 유저는 여기서 건너뛴다.
  if (!isChannelOwner(found.channel)) { closeRoomRenameModal(); return; }
  if (found.room.type === "voice") {
    const limit = Math.max(1, Math.min(99, Math.floor(Number(dom.roomLimitInput.value) || 8)));
    if (limit !== (found.room.limit || 8)) {
      sendSocket({ type: "channel:set-room-limit", channelId: found.channel.id, roomId: roomRenameTargetId, limit });
    }
  } else if (["chat", "memo", "draw", "table"].includes(found.room.type) && dom.roomReadOnlyInput) {
    const value = dom.roomReadOnlyInput.checked;
    if (value !== Boolean(found.room.readOnly)) {
      sendSocket({ type: "channel:set-room-readonly", channelId: found.channel.id, roomId: roomRenameTargetId, value });
    }
  }
  closeRoomRenameModal();
}

// 방 통계 모달(대표자 전용, "방 설정"에서 진입)
let roomStatsTargetId = "";
let roomStatsTimer = 0;
const ROOM_STATS_COLUMNS = {
  voice: [
    ["joinMs", "접속 시간", formatDuration],
    ["micOnMs", "마이크 켠 시간", formatDuration],
    ["screenOnMs", "화면공유 시간", formatDuration],
    ["soundOnMs", "소리공유 시간", formatDuration],
  ],
  memo: [
    ["viewMs", "접속 시간", formatDuration],
    ["charsTyped", "입력한 글자수", String],
    ["charsDeleted", "지운 글자수", String],
    ["linesTyped", "입력한 줄수", String],
  ],
  chat: [
    ["viewMs", "접속 시간", formatDuration],
    ["charsTyped", "입력한 글자수", String],
    ["messages", "보낸 메시지", String],
    ["emojis", "보낸 이모지", String],
    ["files", "보낸 파일", String],
    ["links", "보낸 링크", String],
  ],
  draw: [
    ["viewMs", "접속 시간", formatDuration],
  ],
  table: [
    ["viewMs", "접속 시간", formatDuration],
  ],
};

function openRoomStatsModal(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found || !dom.roomStatsModal || !isChannelOwner(found.channel)) return;
  roomStatsTargetId = roomId;
  if (dom.roomStatsTitle) dom.roomStatsTitle.textContent = `${found.room.name} 통계`;
  if (dom.roomStatsTotal) dom.roomStatsTotal.textContent = "불러오는 중…";
  if (dom.roomStatsTableWrap) dom.roomStatsTableWrap.innerHTML = "";
  dom.roomStatsModal.hidden = false;
  // 창을 열어둔 동안 1초마다 다시 받아 숫자가 실시간으로 올라가게 한다(서버가 진행 중인 구간까지 더해서 보냄).
  requestRoomStats();
  if (roomStatsTimer) clearInterval(roomStatsTimer);
  roomStatsTimer = window.setInterval(requestRoomStats, 1000);
}

function requestRoomStats() {
  const found = findRoomInChannels(roomStatsTargetId);
  if (!found) return;
  sendSocket({ type: "channel:room-stats", channelId: found.channel.id, roomId: roomStatsTargetId });
}

function closeRoomStatsModal() {
  if (roomStatsTimer) { clearInterval(roomStatsTimer); roomStatsTimer = 0; }
  if (dom.roomStatsModal) dom.roomStatsModal.hidden = true;
  roomStatsTargetId = "";
}

function renderRoomStats(message) {
  if (!dom.roomStatsModal || dom.roomStatsModal.hidden || message.roomId !== roomStatsTargetId) return;
  if (dom.roomStatsTotal) {
    dom.roomStatsTotal.textContent = message.roomType === "voice"
      ? `전체 통화 시간: ${formatDuration(message.totalMs || 0)}`
      : "";
  }
  const columns = ROOM_STATS_COLUMNS[message.roomType] || [];
  if (!dom.roomStatsTableWrap) return;
  dom.roomStatsTableWrap.innerHTML = "";
  const users = (message.users || []).slice().sort((a, b) => (b[columns[0]?.[0]] || 0) - (a[columns[0]?.[0]] || 0));
  if (!users.length) {
    const empty = document.createElement("p");
    empty.className = "account-message";
    empty.textContent = "아직 기록된 통계가 없습니다.";
    dom.roomStatsTableWrap.append(empty);
    return;
  }
  const table = document.createElement("table");
  table.className = "room-stats-table";
  const head = document.createElement("tr");
  head.append(makeStatsCell("이름", "th"), ...columns.map(([, label]) => makeStatsCell(label, "th")));
  table.append(head);
  for (const user of users) {
    const row = document.createElement("tr");
    row.append(makeStatsCell(user.name || "(알 수 없음)", "td"));
    for (const [key, , fmt] of columns) row.append(makeStatsCell(fmt(user[key] || 0), "td"));
    table.append(row);
  }
  dom.roomStatsTableWrap.append(table);
}

function makeStatsCell(text, tag) {
  const cell = document.createElement(tag);
  cell.textContent = text;
  return cell;
}
