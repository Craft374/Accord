// ===== 권한 (채널 권한 판단 · 역할/권한 모달) =====
function currentChannel() {
  return state.channels.find((c) => c.id === state.currentChannelId) || null;
}

function isChannelOwner(channel) {
  if (!channel) return false;
  if (state.auth.user?.isAdmin) return true;
  const uid = state.auth.user?.id;
  return channel.ownerId === uid || (channel.managerIds || []).includes(uid);
}

function isChannelCreator(channel) {
  if (!channel) return false;
  return Boolean(state.auth.user?.isAdmin) || channel.ownerId === state.auth.user?.id;
}

// 역할 능력 해석(레거시 manageEmoji=추가·삭제 겸용 폴백). 서버 data-store 와 동일 규칙.
const roleCap = (r, cap) => {
  if (cap === "addEmoji") return Boolean(r.addEmoji ?? r.manageEmoji);
  if (cap === "removeEmoji") return Boolean(r.removeEmoji ?? r.manageEmoji);
  return Boolean(r[cap]);
};
function memberHasCap(channel, cap) {
  if (!channel) return false;
  if (isChannelOwner(channel)) return true;
  const uid = state.auth.user?.id;
  if (channel.userPerms?.[uid]?.[cap]) return true; // 유저 개별 허용
  return (channel.roles || []).some((r) => roleCap(r, cap) && (r.memberIds || []).includes(uid));
}
// 이모지 추가(업로드) 권한.
function canAddEmoji(channel) { return memberHasCap(channel, "addEmoji"); }
// 이모지 삭제 권한.
function canRemoveEmoji(channel) { return memberHasCap(channel, "removeEmoji"); }
// 이모지 사용 권한: 제한 안 걸렸으면 전원 허용.
function canUseEmojiCh(channel) {
  if (!channel) return false;
  if (!channel.emojiUseRestricted) return true;
  return memberHasCap(channel, "useEmoji");
}
// 파일 첨부 권한: 제한 안 걸렸으면 전원 허용.
function canAttachCh(channel) {
  if (!channel) return false;
  if (!channel.attachRestricted) return true;
  return memberHasCap(channel, "attachFile");
}
// 방 이름 변경 권한(대표·개별허용·역할).
function canRenameRoom(channel) { return memberHasCap(channel, "renameRoom"); }
// 방 상단 헤더 클릭으로 "방 설정"을 열 수 있는지(대표자 또는 방 이름 변경 권한 보유자).
function canRenameRoomChannel(channel) { return Boolean(channel) && (isChannelOwner(channel) || canRenameRoom(channel)); }
// 방 상단 헤더에 클릭 가능 어포던스(커서·툴팁)를 권한에 맞게 반영한다.
function markRoomNameClickable(el, channel) {
  if (!el) return;
  const clickable = canRenameRoomChannel(channel);
  el.classList.toggle("room-name-clickable", clickable);
  el.title = clickable ? "클릭해서 방 설정 열기" : "";
}
// 방·그룹 추가/삭제/순서 변경 권한(대표·개별허용·역할).
function canManageRooms(channel) { return memberHasCap(channel, "manageRooms"); }
// 공유 글꼴 업로드·삭제 권한(대표·개별허용·역할).
function canManageFont(channel) { return memberHasCap(channel, "manageFont"); }

// ===== 권한 시스템(클라이언트 해석) =====
// 서버 data-store 의 resolveRoomPerms 와 동일한 규칙을 클라이언트에서도 계산한다
// (방 숨김·입력 비활성화·미리보기용). 실제 강제는 서버가 담당한다.
const rolePreview = { active: false, kind: "", id: "" }; // 미리보기: kind 'role'|'user', id

function defaultRoomPerm(type, perm) {
  if (perm === "access") return type !== "log";
  return true;
}

// 명시적 역할집합/유저로 방 권한을 계산. 반환 { access, use }.
function resolveRoomPermsWith(room, roleIds, userId) {
  const perms = room.perms || {};
  const one = (perm) => {
    if (userId) {
      const uo = perms.users && perms.users[userId];
      if (uo && uo[perm] !== undefined) return Boolean(uo[perm]);
    }
    let allow = false, deny = false;
    for (const rid of roleIds || []) {
      const ro = perms.roles && perms.roles[rid];
      if (ro && ro[perm] !== undefined) { if (ro[perm]) allow = true; else deny = true; }
    }
    if (allow) return true;
    if (deny) return false;
    return defaultRoomPerm(room.type, perm);
  };
  return {
    access: one("access"),
    use: one("use"),
    voice: one("voice"),
    sound: one("sound"),
    screen: one("screen"),
  };
}

function rolesOfUser(channel, userId) {
  return (channel.roles || []).filter((r) => (r.memberIds || []).includes(userId)).map((r) => r.id);
}

function isChannelOwnerId(channel, userId) {
  if (!channel || !userId) return false;
  return channel.ownerId === userId || (channel.managerIds || []).includes(userId);
}

// 특정 유저의 방 권한(대표/관리자는 전권).
function roomPermsForUser(channel, room, userId, isAdmin) {
  if (isAdmin || isChannelOwnerId(channel, userId)) return { access: true, use: true, owner: true };
  return { ...resolveRoomPermsWith(room, rolesOfUser(channel, userId), userId), owner: false };
}

// 지금 화면에 적용할 "관점"의 방 권한. 미리보기가 켜져 있으면 그 관점으로 계산한다.
function viewRoomPerms(channel, room) {
  if (rolePreview.active && channel) {
    if (rolePreview.kind === "user") {
      return roomPermsForUser(channel, room, rolePreview.id, false);
    }
    // 역할 미리보기: 그 역할 하나만 가진 일반 멤버 관점.
    return { ...resolveRoomPermsWith(room, [rolePreview.id], null), owner: false };
  }
  if (isChannelOwner(channel)) return { access: true, use: true, owner: true };
  return { ...resolveRoomPermsWith(room, rolesOfUser(channel, state.auth.user?.id), state.auth.user?.id), owner: false };
}

// 방이 현재 관점에서 보이는지(접근 권한).
function canSeeRoom(channel, room) {
  return viewRoomPerms(channel, room).access;
}

// 읽기 전용 방이면 대표자만 쓸 수 있다. 그 외에는 권한 시스템의 사용(use) 권한을 따른다.
function canWriteRoom(channel, room) {
  if (room?.readOnly && !isChannelOwner(channel)) return false;
  return viewRoomPerms(channel, room).use;
}

// 현재 통화 중인 방이 속한 채널·방 객체를 채널 목록에서 찾는다.
function currentCallRoomContext() {
  const cur = state.currentRoom;
  if (!cur) return null;
  for (const channel of state.channels) {
    const room = (channel.rooms || []).find((r) => r.id === cur.id);
    if (room) return { channel, room };
  }
  return null;
}

// 현재 통화방에서 "나"의 실제 권한(미리보기와 무관). 발언/소리공유/화면공유 판정용.
function currentRoomPerms() {
  const ctx = currentCallRoomContext();
  if (!ctx) return null;
  if (isChannelOwner(ctx.channel)) {
    return { access: true, use: true, voice: true, sound: true, screen: true, owner: true };
  }
  const p = resolveRoomPermsWith(ctx.room, rolesOfUser(ctx.channel, state.auth.user?.id), state.auth.user?.id);
  return { ...p, owner: false };
}

// 듣기 금지(스피커 권한 없음) 시 원격 오디오를 음소거한다.
function applyListenBlock(blocked) {
  const next = Boolean(blocked);
  if (state.listenBlocked === next) return;
  state.listenBlocked = next;
  applyRemoteVolumes();
}

// 통화 중 권한이 회수되면 이미 켜져 있던 소리/화면 공유를 강제로 끈다.
function enforceCurrentRoomMediaPerms() {
  const rp = currentRoomPerms();
  if (!rp || rp.owner) return;
  if (rp.sound === false && state.systemSharing) {
    dom.systemAudioToggle.checked = false;
    stopSystemAudio().catch(() => {});
  }
  if (rp.screen === false && state.screenSharing) {
    stopScreenShare().catch(() => {});
  }
}

// ===== 권한 미리보기 · 역할/권한 관리 모달 =====
function escapeHtml(str) { return escapeHtmlText(str); }

function previewTargetName(channel) {
  if (!channel) return "";
  if (rolePreview.kind === "role") {
    const role = (channel.roles || []).find((r) => r.id === rolePreview.id);
    return role ? role.name : "(삭제된 역할)";
  }
  const m = (channel.members || []).find((u) => u.id === rolePreview.id);
  return m ? (m.displayName || `유저#${m.code}`) : "(알 수 없는 유저)";
}

function buildPreviewBanner(channel) {
  const bar = document.createElement("div");
  bar.className = "preview-banner";
  const label = document.createElement("span");
  const kindText = rolePreview.kind === "role" ? "역할" : "유저";
  label.innerHTML = `👁 미리보기 · <b>${escapeHtml(previewTargetName(channel))}</b> ${kindText} 관점`;
  const stop = document.createElement("button");
  stop.className = "preview-stop";
  stop.textContent = "미리보기 종료";
  stop.dataset.previewStop = "1";
  bar.append(label, stop);
  return bar;
}

function startRolePreview(kind, id) {
  rolePreview.active = true;
  rolePreview.kind = kind;
  rolePreview.id = id;
  closePermsModal();
  renderRooms();
}

function stopRolePreview() {
  rolePreview.active = false;
  rolePreview.kind = "";
  rolePreview.id = "";
  renderRooms();
}

let permsModalEl = null;
const permsState = { tab: "roles", roomId: "", selectedRoleId: "" };

function permsChannel() {
  return currentChannel();
}

function openPermsModal(focusRoomId) {
  const channel = permsChannel();
  if (!channel || !isChannelOwner(channel)) return;
  if (focusRoomId) { permsState.tab = "rooms"; permsState.roomId = focusRoomId; }
  if (!permsState.roomId || !channel.rooms.some((r) => r.id === permsState.roomId)) {
    permsState.roomId = channel.rooms[0]?.id || "";
  }
  ensurePermsModal();
  permsModalEl.hidden = false;
  renderPermsModal();
}
function closePermsModal() { if (permsModalEl) permsModalEl.hidden = true; }

function ensurePermsModal() {
  if (permsModalEl) return;
  permsModalEl = document.createElement("div");
  permsModalEl.className = "modal-backdrop";
  permsModalEl.id = "permsModal";
  permsModalEl.hidden = true;
  permsModalEl.innerHTML = `
    <div class="modal perms-modal" role="dialog" aria-modal="true">
      <header class="modal-head">
        <h2>역할 · 권한 관리</h2>
        <button class="ghost small" data-perms-close="1">닫기</button>
      </header>
      <div class="perms-tabs">
        <button class="perms-tab" data-perms-tab="roles">역할</button>
        <button class="perms-tab" data-perms-tab="members">멤버</button>
        <button class="perms-tab" data-perms-tab="rooms">방별 권한</button>
        <button class="perms-tab" data-perms-tab="preview">미리보기</button>
      </div>
      <div class="modal-body perms-body"></div>
    </div>`;
  document.body.append(permsModalEl);
  permsModalEl.addEventListener("click", onPermsModalClick);
  permsModalEl.addEventListener("change", onPermsModalChange);
  // 새 역할 이름에서 Enter 로 바로 생성.
  permsModalEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target?.closest?.("[data-role-new]")) return;
    e.preventDefault();
    createRoleFromInput();
  });
}

function createRoleFromInput() {
  const channel = permsChannel();
  if (!channel) return;
  const input = permsModalEl.querySelector("[data-role-new]");
  const name = (input?.value || "").trim();
  sendSocket({ type: "channel:create-role", channelId: channel.id, name: name || "새 역할" });
  if (input) input.value = "";
}

function renderPermsModal() {
  if (!permsModalEl || permsModalEl.hidden) return;
  const channel = permsChannel();
  if (!channel) { closePermsModal(); return; }
  permsModalEl.querySelectorAll(".perms-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.permsTab === permsState.tab);
  });
  const body = permsModalEl.querySelector(".perms-body");
  body.innerHTML = "";
  if (permsState.tab === "roles") body.append(buildRolesPane(channel));
  else if (permsState.tab === "members") body.append(buildMembersPane(channel));
  else if (permsState.tab === "rooms") body.append(buildRoomPermsPane(channel));
  else body.append(buildPreviewPane(channel));
}

// 권한 항목 설명(역할 탭·멤버 탭 공용).
const CAP_META = {
  addEmoji: { icon: "➕", name: "커스텀 이모지 추가", short: "이모지 추가", desc: "채널에 새 이모지를 업로드할 수 있어요." },
  removeEmoji: { icon: "🗑", name: "커스텀 이모지 삭제", short: "이모지 삭제", desc: "채널에 등록된 이모지를 지울 수 있어요." },
  useEmoji: { icon: "😀", name: "커스텀 이모지 사용", short: "이모지 사용", desc: "채팅에 커스텀 이모지를 넣을 수 있어요.", gate: "emojiUseRestricted" },
  attachFile: { icon: "📎", name: "파일·이미지 첨부", short: "파일 첨부", desc: "채팅에 파일·이미지를 올릴 수 있어요.", gate: "attachRestricted" },
  renameRoom: { icon: "✏️", name: "방 이름 변경", short: "방 이름", desc: "채널의 방 이름을 바꿀 수 있어요." },
  manageFont: { icon: "🅰", name: "공유 글꼴 관리", short: "글꼴 관리", desc: "메모장 공유 글꼴을 올리고 지울 수 있어요." },
  manageRooms: { icon: "🗄", name: "방·그룹 관리", short: "방 관리", desc: "방과 그룹을 추가·삭제하고 순서를 바꿀 수 있어요. 방을 지우면 저장된 내용도 함께 사라져요." },
};
const CAP_KEYS = ["addEmoji", "removeEmoji", "useEmoji", "attachFile", "renameRoom", "manageFont", "manageRooms"];

// 스위치형 권한 카드(제목 + 설명 + 오른쪽 토글). data 속성은 호출부에서 지정한다.
function buildPermCard({ title, desc, checked, badge, dim, dataset }) {
  const card = document.createElement("label");
  card.className = "perm-card" + (dim ? " dim" : "");
  const textBox = document.createElement("div");
  textBox.className = "perm-card-text";
  const t = document.createElement("b");
  t.textContent = title;
  textBox.append(t);
  if (badge) {
    const bd = document.createElement("span");
    bd.className = "perm-badge";
    bd.textContent = badge;
    t.append(bd);
  }
  if (desc) textBox.append(el("span", "", desc));
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "perm-switch";
  input.checked = !!checked;
  for (const [k, v] of Object.entries(dataset || {})) input.dataset[k] = v;
  card.append(textBox, input);
  return card;
}

// --- 역할 관리 탭: 왼쪽 역할 목록 + 오른쪽 상세(디스코드식 마스터·디테일) ---
function buildRolesPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";
  const roles = channel.roles || [];

  const selId = permsState.selectedRoleId && roles.some((r) => r.id === permsState.selectedRoleId)
    ? permsState.selectedRoleId : (roles[0]?.id || "");

  const grid = document.createElement("div");
  grid.className = "rolemgr";

  // 왼쪽: 역할 목록 + 만들기
  const side = document.createElement("aside");
  side.className = "rolemgr-side";
  const sideHead = document.createElement("div");
  sideHead.className = "rolemgr-side-head";
  sideHead.innerHTML = `<span>역할</span><span class="role-count">${roles.length}</span>`;
  side.append(sideHead);

  const list = document.createElement("div");
  list.className = "rolemgr-list";
  for (const role of roles) {
    const btn = document.createElement("button");
    btn.className = "rolemgr-item" + (role.id === selId ? " active" : "");
    btn.dataset.roleSelect = role.id;
    btn.innerHTML = `<span class="role-dot" style="background:${role.color || "#5865f2"}"></span>
      <span class="role-name">${escapeHtml(role.name)}</span>
      <span class="role-count">${(role.memberIds || []).length}</span>`;
    list.append(btn);
  }
  if (!roles.length) list.append(el("p", "rolemgr-empty", "아직 역할이 없어요."));
  side.append(list);

  const add = document.createElement("div");
  add.className = "rolemgr-add";
  add.innerHTML = `<input class="perms-input" data-role-new placeholder="새 역할 이름" maxlength="24" />
    <button class="primary small" data-role-create="1" title="역할 만들기">＋</button>`;
  side.append(add);
  grid.append(side);

  // 오른쪽: 선택한 역할 상세
  const detail = document.createElement("section");
  detail.className = "rolemgr-detail";
  const role = roles.find((r) => r.id === selId);
  if (role) detail.append(buildRoleDetail(channel, role));
  else {
    const empty = document.createElement("div");
    empty.className = "rolemgr-detail-empty";
    empty.innerHTML = `<span class="rme-icon">🏷️</span>
      <b>역할로 여러 명을 한 번에 관리해요</b>
      <p>왼쪽 아래에서 역할을 만들면 이름·색·권한·멤버를 여기서 편집할 수 있어요.<br />
      개인 한 명에게만 권한을 주려면 위쪽 <b>멤버</b> 탭을 쓰세요.</p>`;
    detail.append(empty);
  }
  grid.append(detail);
  wrap.append(grid);
  return wrap;
}

function buildRoleDetail(channel, role) {
  const box = document.createElement("div");
  box.className = "rd";

  // 헤더: 색상 · 이름 · 삭제
  const head = document.createElement("div");
  head.className = "rd-head";
  head.innerHTML = `
    <label class="rd-color" title="역할 색상">
      <input type="color" data-role-color="${role.id}" value="${role.color || "#5865f2"}" /></label>
    <input class="perms-input rd-name" data-role-name="${role.id}" value="${escapeHtml(role.name)}" maxlength="24" placeholder="역할 이름" />
    <button class="rd-delete" data-role-delete="${role.id}" title="역할 삭제">삭제</button>`;
  box.append(head);

  // 권한 카드
  const sec = document.createElement("div");
  sec.className = "rd-section";
  sec.append(el("p", "rd-sec-title", "권한"));
  for (const cap of CAP_KEYS) {
    const meta = CAP_META[cap];
    const gateOff = meta.gate && !channel[meta.gate];
    sec.append(buildPermCard({
      title: `${meta.icon} ${meta.name}`,
      desc: gateOff ? "지금은 채널 제한이 꺼져 있어 모든 멤버가 할 수 있어요." : meta.desc,
      checked: roleCap(role, cap),
      badge: gateOff ? "제한 꺼짐" : "",
      dim: gateOff,
      dataset: { roleCap: cap, roleId: role.id },
    }));
  }
  box.append(sec);

  // 멤버 배정
  const members = channel.members || [];
  const msec = document.createElement("div");
  msec.className = "rd-section";
  const mt = el("p", "rd-sec-title", "멤버");
  mt.append(el("span", "role-count", String((role.memberIds || []).length)));
  msec.append(mt);
  const mlist = document.createElement("div");
  mlist.className = "rd-members";
  for (const m of members) {
    const has = (role.memberIds || []).includes(m.id);
    const row = document.createElement("label");
    row.className = "rd-member" + (has ? " on" : "");
    row.innerHTML = `<span class="rd-member-name">${escapeHtml(m.displayName || ("유저#" + m.code))} <em>#${escapeHtml(m.code)}</em></span>
      <input class="perm-switch" type="checkbox" data-role-member="${role.id}" data-user-id="${m.id}" ${has ? "checked" : ""} />`;
    mlist.append(row);
  }
  if (!members.length) mlist.append(el("p", "modal-hint", "채널 멤버가 없어요."));
  msec.append(mlist);
  box.append(msec);
  return box;
}

// --- 멤버 탭: 채널 기본 제한 + 멤버 한 명에게만 주는 개별 권한 ---
function buildMembersPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";

  const gateBox = document.createElement("div");
  gateBox.className = "perms-channel-box";
  gateBox.append(el("p", "rd-sec-title", "채널 기본 제한"));
  gateBox.append(el("p", "modal-hint", "끄면 모든 멤버가 자유롭게 사용할 수 있어요. 켜면 아래에서 권한을 받은 사람과 대표만 가능해요."));
  gateBox.append(buildPermCard({
    title: "😀 커스텀 이모지 사용 제한",
    desc: channel.emojiUseRestricted ? "권한을 받은 사람만 커스텀 이모지를 쓸 수 있어요." : "지금은 모두가 커스텀 이모지를 쓸 수 있어요.",
    checked: !!channel.emojiUseRestricted,
    dataset: { channelPerm: "emojiUseRestricted" },
  }));
  gateBox.append(buildPermCard({
    title: "📎 파일·이미지 첨부 제한",
    desc: channel.attachRestricted ? "권한을 받은 사람만 파일을 올릴 수 있어요." : "지금은 모두가 파일을 올릴 수 있어요.",
    checked: !!channel.attachRestricted,
    dataset: { channelPerm: "attachRestricted" },
  }));
  wrap.append(gateBox);

  const title = el("p", "rd-sec-title", "멤버별 개별 권한");
  wrap.append(title);
  wrap.append(el("p", "modal-hint", "역할과 별개로 이 사람에게만 권한을 열어줍니다. 초록색 ‘역할’ 표시는 이미 역할로 허용된 권한이에요."));

  const list = document.createElement("div");
  list.className = "mp-list";
  for (const m of channel.members || []) {
    const isOwner = isChannelOwnerId(channel, m.id);
    const up = channel.userPerms?.[m.id] || {};
    const myRoles = (channel.roles || []).filter((r) => (r.memberIds || []).includes(m.id));

    const row = document.createElement("div");
    row.className = "mp-row";
    const who = document.createElement("div");
    who.className = "mp-who";
    who.innerHTML = `<span class="mp-name">${escapeHtml(m.displayName || ("유저#" + m.code))} <em>#${escapeHtml(m.code)}</em></span>`;
    const chips = document.createElement("div");
    chips.className = "mp-roles";
    if (isOwner) chips.append(el("span", "mp-chip owner", "대표"));
    for (const r of myRoles) {
      const c = el("span", "mp-chip", r.name);
      c.style.setProperty("--chip", r.color || "#5865f2");
      chips.append(c);
    }
    if (!isOwner && !myRoles.length) chips.append(el("span", "mp-chip none", "역할 없음"));
    who.append(chips);
    row.append(who);

    const caps = document.createElement("div");
    caps.className = "mp-caps";
    for (const cap of CAP_KEYS) {
      const meta = CAP_META[cap];
      const viaRole = myRoles.some((r) => roleCap(r, cap));
      const mine = !!up[cap];
      const gateOff = meta.gate && !channel[meta.gate];
      const b = document.createElement("button");
      b.className = "mp-pill" + (isOwner ? " owner" : mine ? " on" : viaRole ? " via" : "") + (gateOff ? " gate-off" : "");
      b.dataset.userPermPill = cap;
      b.dataset.userId = m.id;
      b.dataset.value = mine ? "0" : "1";
      b.disabled = isOwner;
      b.textContent = `${meta.icon} ${meta.short}`;
      b.title = isOwner ? "대표는 항상 모든 권한을 가집니다."
        : gateOff ? `채널 제한이 꺼져 있어 지금은 모두 가능합니다. (${meta.name})`
        : viaRole && !mine ? `역할로 이미 허용됨 — 클릭하면 이 멤버에게 개별 허용도 추가합니다. (${meta.name})`
        : mine ? `개별 허용됨 — 클릭하면 해제합니다. (${meta.name})`
        : `클릭하면 이 멤버에게만 허용합니다. (${meta.name})`;
      if (viaRole && !mine && !isOwner) b.append(el("span", "mp-pill-tag", "역할"));
      caps.append(b);
    }
    row.append(caps);
    list.append(row);
  }
  wrap.append(list);
  return wrap;
}

// --- 방별 권한 탭 ---
const PERM_LABELS = {
  access: "접근",
  use: { chat: "채팅", draw: "그리기", table: "편집", memo: "편집", voice: "발언", log: "보기", ai: "AI 사용" },
};
function useLabelFor(roomType) {
  return PERM_LABELS.use[roomType] || "사용";
}
// 권한 표 헤더 라벨.
function permHeaderLabel(roomType, key) {
  if (key === "access") return "접근";
  if (key === "use") return useLabelFor(roomType);
  if (key === "voice") return "마이크·스피커";
  if (key === "sound") return "소리 공유";
  if (key === "screen") return "화면 공유";
  return key;
}
// 이 방 타입에서 편집할 권한 키 목록.
function permKeysForRoom(roomType) {
  if (roomType === "voice") return ["access", "voice", "sound", "screen"]; // 통화방 세부 권한
  if (roomType === "log") return ["access"]; // 로그는 접근만
  return ["access", "use"];
}

function buildRoomPermsPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";

  const sel = document.createElement("div");
  sel.className = "perms-room-select";
  const label = document.createElement("span");
  label.textContent = "방 선택";
  const dropdown = document.createElement("select");
  dropdown.dataset.roomSelect = "1";
  for (const r of channel.rooms) {
    const opt = document.createElement("option");
    opt.value = r.id;
    opt.textContent = `${(ROOM_TYPE_META[r.type] || {}).icon || ""} ${r.name}`;
    if (r.id === permsState.roomId) opt.selected = true;
    dropdown.append(opt);
  }
  sel.append(label, dropdown);
  wrap.append(sel);

  const room = channel.rooms.find((r) => r.id === permsState.roomId);
  if (!room) { wrap.append(el("p", "modal-hint", "방을 선택하세요.")); return wrap; }

  const keys = permKeysForRoom(room.type);
  const hint = document.createElement("p");
  hint.className = "modal-hint";
  hint.textContent = room.type === "log"
    ? "로그방은 기본적으로 관리자·대표만 볼 수 있습니다. 아래에서 역할/유저에게 접근을 허용하세요."
    : (room.type === "voice"
      ? "통화방은 접근 외에 마이크·스피커(듣기), 소리 공유, 화면 공유 권한을 따로 설정할 수 있습니다. 역할 칸은 허용 → 거부 → 기본, 특정 유저 칸은 허용 ↔ 거부로 바뀌고 오른쪽 × 로 유저를 제거합니다."
      : "역할 칸은 허용 → 거부 → 기본(상속) 순으로 바뀝니다. 특정 유저 칸은 허용 ↔ 거부로 토글하고, 오른쪽 × 로 유저를 표에서 제거합니다.");
  wrap.append(hint);

  // 헤더
  const table = document.createElement("div");
  table.className = "perms-table";
  // 컬럼: 대상 + 권한들 + 삭제(정렬용 마지막 칸)
  table.style.setProperty("--perm-cols", `1.6fr ${keys.map(() => "1fr").join(" ")} 40px`);
  const header = document.createElement("div");
  header.className = "perms-trow perms-thead";
  header.append(el("div", "perms-tcell name", "대상"));
  for (const k of keys) {
    header.append(el("div", "perms-tcell", permHeaderLabel(room.type, k)));
  }
  header.append(el("div", "perms-tcell perms-del-cell", ""));
  table.append(header);

  // 역할 행
  for (const role of channel.roles || []) {
    table.append(buildPermRow(room, "role", role.id,
      `<span class="role-dot" style="background:${role.color || "#5865f2"}"></span>${escapeHtml(role.name)}`, keys));
  }
  // 유저별(오버라이드가 있는 유저 + 추가 버튼)
  const userOverrides = Object.keys((room.perms && room.perms.users) || {});
  for (const uid of userOverrides) {
    const m = (channel.members || []).find((u) => u.id === uid);
    const nm = m ? escapeHtml(m.displayName || ("유저#" + m.code)) : "(비멤버)";
    table.append(buildPermRow(room, "user", uid, `<span class="perms-user-ic">@</span>${nm}`, keys, true));
  }
  wrap.append(table);

  // 특정 유저 추가 드롭다운
  const addUser = document.createElement("div");
  addUser.className = "perms-room-select";
  addUser.append(el("span", "", "특정 유저 추가"));
  const udd = document.createElement("select");
  udd.dataset.permAddUser = "1";
  udd.append(new Option("멤버 선택…", ""));
  for (const m of channel.members || []) {
    if (userOverrides.includes(m.id)) continue;
    udd.append(new Option(`${m.displayName || ("유저#" + m.code)} #${m.code}`, m.id));
  }
  addUser.append(udd);
  wrap.append(addUser);
  return wrap;
}

// 권한 행. 역할은 3단계(허용/거부/기본), 유저는 2단계(허용↔거부) + 삭제 버튼.
// perm 값: true(허용)/false(거부)/undefined(상속=기본)
function buildPermRow(room, kind, targetId, labelHtml, keys, isUser) {
  const row = document.createElement("div");
  row.className = "perms-trow";
  const nameCell = document.createElement("div");
  nameCell.className = "perms-tcell name";
  nameCell.innerHTML = labelHtml;
  row.append(nameCell);
  const bucket = kind === "user" ? "users" : "roles";
  const entry = (room.perms && room.perms[bucket] && room.perms[bucket][targetId]) || {};
  for (const k of keys) {
    const cell = document.createElement("div");
    cell.className = "perms-tcell";
    const cur = entry[k]; // true/false/undefined
    const btn = document.createElement("button");
    btn.dataset.permSet = "1";
    btn.dataset.kind = kind;
    btn.dataset.targetId = targetId;
    btn.dataset.perm = k;
    btn.dataset.roomId = room.id;
    if (isUser) {
      // 유저: 허용 ↔ 거부 (상속 없음). 명시하지 않은 값은 기본(허용)으로 표시.
      const deny = cur === false;
      btn.className = "perm-tri " + (deny ? "deny" : "allow");
      btn.textContent = deny ? "✕ 거부" : "✓ 허용";
    } else {
      const stateName = cur === true ? "allow" : cur === false ? "deny" : "inherit";
      btn.className = "perm-tri " + stateName;
      btn.textContent = stateName === "allow" ? "✓ 허용" : stateName === "deny" ? "✕ 거부" : "– 기본";
    }
    cell.append(btn);
    row.append(cell);
  }
  // 삭제 열 — 유저 행에만 버튼, 나머지는 정렬용 빈 칸.
  const delCell = document.createElement("div");
  delCell.className = "perms-tcell perms-del-cell";
  if (isUser) {
    const del = document.createElement("button");
    del.className = "perms-user-del";
    del.dataset.permUserDel = targetId;
    del.dataset.roomId = room.id;
    del.title = "이 유저 권한 제거";
    del.textContent = "×";
    delCell.append(del);
  }
  row.append(delCell);
  return row;
}

// --- 미리보기 탭 ---
function buildPreviewPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";
  wrap.append(el("p", "modal-hint", "역할이나 멤버를 고르면 그 관점에서 보이는 방·기능을 미리 확인합니다. 실제 화면에도 적용해 볼 수 있어요."));

  const picker = document.createElement("div");
  picker.className = "perms-preview-picks";
  // 역할 목록
  const roleCol = document.createElement("div");
  roleCol.className = "perms-preview-col";
  roleCol.append(el("p", "perms-subtitle", "역할"));
  for (const role of channel.roles || []) {
    const b = document.createElement("button");
    b.className = "perms-pick";
    b.dataset.previewPick = "role";
    b.dataset.id = role.id;
    b.innerHTML = `<span class="role-dot" style="background:${role.color || "#5865f2"}"></span>${escapeHtml(role.name)}`;
    roleCol.append(b);
  }
  if (!(channel.roles || []).length) roleCol.append(el("p", "modal-hint", "역할 없음"));
  // 멤버 목록
  const userCol = document.createElement("div");
  userCol.className = "perms-preview-col";
  userCol.append(el("p", "perms-subtitle", "멤버"));
  for (const m of channel.members || []) {
    const b = document.createElement("button");
    b.className = "perms-pick";
    b.dataset.previewPick = "user";
    b.dataset.id = m.id;
    b.textContent = m.displayName || ("유저#" + m.code);
    userCol.append(b);
  }
  picker.append(roleCol, userCol);
  wrap.append(picker);

  // 결과 미리보기(선택된 대상이 있으면)
  const target = permsState.previewTarget;
  if (target) {
    const res = document.createElement("div");
    res.className = "perms-preview-result";
    const isUserOwner = target.kind === "user" && isChannelOwnerId(channel, target.id);
    res.append(el("p", "perms-subtitle",
      `결과 · ${escapeHtml(previewNameOf(channel, target))}${isUserOwner ? " (대표 → 전권)" : ""}`));
    for (const room of channel.rooms) {
      const p = target.kind === "user"
        ? roomPermsForUser(channel, room, target.id, false)
        : { ...resolveRoomPermsWith(room, [target.id], null), owner: false };
      const line = document.createElement("div");
      line.className = "perms-preview-line" + (p.access ? "" : " no-access");
      const ic = (ROOM_TYPE_META[room.type] || {}).icon || "";
      let caps = p.access ? "접근 O" : "접근 X (숨김)";
      if (p.access && (room.type === "chat" || room.type === "draw" || room.type === "table" || room.type === "memo" || room.type === "ai")) {
        caps += ` · ${useLabelFor(room.type)} ${p.use ? "O" : "X"}`;
      }
      line.innerHTML = `<span>${ic} ${escapeHtml(room.name)}</span><span class="perms-caps">${caps}</span>`;
      res.append(line);
    }
    const apply = document.createElement("button");
    apply.className = "primary";
    apply.dataset.previewApply = "1";
    apply.textContent = "이 관점으로 실제 화면 미리보기";
    res.append(apply);
    wrap.append(res);
  }
  return wrap;
}

function previewNameOf(channel, target) {
  if (target.kind === "role") {
    const r = (channel.roles || []).find((x) => x.id === target.id);
    return r ? r.name + " 역할" : "역할";
  }
  const m = (channel.members || []).find((x) => x.id === target.id);
  return m ? (m.displayName || ("유저#" + m.code)) : "유저";
}

// 작은 엘리먼트 헬퍼
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function onPermsModalClick(event) {
  const channel = permsChannel();
  if (!channel) return;
  const t = event.target;
  if (t === permsModalEl || t.closest?.("[data-perms-close]")) { closePermsModal(); return; }
  const tab = t.closest?.("[data-perms-tab]");
  if (tab) { permsState.tab = tab.dataset.permsTab; renderPermsModal(); return; }
  const cid = channel.id;

  // 역할 추가
  if (t.closest?.("[data-role-create]")) { createRoleFromInput(); return; }
  // 멤버 탭: 개별 권한 알약 토글
  const pill = t.closest?.("[data-user-perm-pill]");
  if (pill) {
    sendSocket({ type: "channel:set-user-perm", channelId: cid, userId: pill.dataset.userId,
      cap: pill.dataset.userPermPill, value: pill.dataset.value === "1" });
    return;
  }
  const roleSel = t.closest?.("[data-role-select]");
  if (roleSel) { permsState.selectedRoleId = roleSel.dataset.roleSelect; renderPermsModal(); return; }
  const roleDel = t.closest?.("[data-role-delete]");
  if (roleDel) {
    if (window.confirm("이 역할을 삭제할까요? 관련 권한 설정도 함께 지워집니다.")) {
      sendSocket({ type: "channel:delete-role", channelId: cid, roleId: roleDel.dataset.roleDelete });
    }
    return;
  }
  // 권한 토글: 역할은 기본→허용→거부→기본, 유저는 허용↔거부.
  const tri = t.closest?.("[data-perm-set]");
  if (tri) {
    let next;
    if (tri.dataset.kind === "user") {
      next = tri.classList.contains("deny") ? true : false; // 허용 ↔ 거부
    } else {
      const cur = tri.classList.contains("allow") ? true : tri.classList.contains("deny") ? false : undefined;
      next = cur === undefined ? true : cur === true ? false : null; // null=상속으로
    }
    sendSocket({ type: "channel:set-room-perm", channelId: cid, roomId: tri.dataset.roomId,
      kind: tri.dataset.kind, targetId: tri.dataset.targetId, perm: tri.dataset.perm, value: next });
    return;
  }
  // 유저 권한 행 삭제(오버라이드 통째로 제거)
  const permUserDel = t.closest?.("[data-perm-user-del]");
  if (permUserDel) {
    sendSocket({ type: "channel:clear-room-perm", channelId: cid, roomId: permUserDel.dataset.roomId,
      kind: "user", targetId: permUserDel.dataset.permUserDel });
    return;
  }
  // 미리보기 대상 선택
  const pick = t.closest?.("[data-preview-pick]");
  if (pick) { permsState.previewTarget = { kind: pick.dataset.previewPick, id: pick.dataset.id }; renderPermsModal(); return; }
  const applyPrev = t.closest?.("[data-preview-apply]");
  if (applyPrev && permsState.previewTarget) {
    startRolePreview(permsState.previewTarget.kind, permsState.previewTarget.id);
    return;
  }
}

// 역할 이름/색 변경, 방 선택, 유저 추가 (change 이벤트)
function onPermsModalChange(event) {
  const channel = permsChannel();
  if (!channel) return;
  const cid = channel.id;
  const t = event.target;
  const rn = t.closest?.("[data-role-name]");
  if (rn) { sendSocket({ type: "channel:update-role", channelId: cid, roleId: rn.dataset.roleName, name: rn.value }); return; }
  const rc = t.closest?.("[data-role-color]");
  if (rc) { sendSocket({ type: "channel:update-role", channelId: cid, roleId: rc.dataset.roleColor, color: rc.value }); return; }
  const cap = t.closest?.("[data-role-cap]");
  if (cap) { sendSocket({ type: "channel:update-role", channelId: cid, roleId: cap.dataset.roleId, [cap.dataset.roleCap]: cap.checked }); return; }
  const chPerm = t.closest?.("[data-channel-perm]");
  if (chPerm) { sendSocket({ type: "channel:set-perms", channelId: cid, [chPerm.dataset.channelPerm]: chPerm.checked }); return; }
  const rs = t.closest?.("[data-room-select]");
  if (rs) { permsState.roomId = rs.value; renderPermsModal(); return; }
  const memberChk = t.closest?.("[data-role-member]");
  if (memberChk) {
    sendSocket({ type: "channel:set-role-member", channelId: cid, roleId: memberChk.dataset.roleMember,
      userId: memberChk.dataset.userId, value: memberChk.checked });
    return;
  }
  const au = t.closest?.("[data-perm-add-user]");
  if (au && au.value) {
    // 접근 권한을 기본으로 명시(오버라이드 행 생성). 상속과 동일 효과지만 행이 나타난다.
    sendSocket({ type: "channel:set-room-perm", channelId: cid, roomId: permsState.roomId,
      kind: "user", targetId: au.value, perm: "access", value: true });
  }
}
