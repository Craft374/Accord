// ===== 채널 메시지 =====
module.exports = { handleChannelMessage, refreshRoomAccess, channelError, ownerAction, creatorAction, emojiAddAction, emojiRemoveAction, renameRoomAction, roomManageAction, fontManageAction, sendChannels, expandChannel, refreshChannelsForAll, notifyChannelMembers, canViewRoom, dropLostViews, notifyAdmins, discardRoomState, evictRoom, forceLeaveChannelRooms };
const store = require("../data-store");
const { aiDrafts, aiModelCache, clients, drawDocs, memoDocs, rooms, statsCache, tableDocs } = require("./state");
const { authRateLimited } = require("./auth");
const { broadcastAi, leaveAiView } = require("./ai");
const { leaveChatView } = require("./chat");
const { leaveDraw } = require("./draw");
const { leaveMemo, normalizeMemoNewlines } = require("./memo");
const { leaveRoom, logServer, roomLimitOf, send } = require("./clients");
const { leaveTable } = require("./table");
const { logChannelEvent } = require("./log");
const { roomStatsSnapshot } = require("./stats");

function handleChannelMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("channel:")) return false;
  if (!client.userId) {
    send(client, { type: "channel-error", message: "로그인이 필요합니다." });
    return true;
  }
  switch (message.type) {
    case "channel:list":
      sendChannels(client);
      return true;
    case "channel:create": {
      const result = store.createChannel(client.userId, message.name, String(message.template || ""));
      if (result.error) return channelError(client, result.error);
      logServer(`channel create name=${result.channel.name} invite=${result.channel.inviteCode}`, client);
      sendChannels(client);
      send(client, { type: "channel-selected", channelId: result.channel.id });
      // 관리자는 모든 채널을 보므로, 접속 중인 다른 관리자에게도 새 채널을 즉시 반영한다.
      notifyAdmins(client.id);
      return true;
    }
    case "channel:join": {
      // 초대 코드(6자리) 무차별 대입 방어: 로그인 시도와 같은 IP당 시도 상한을 쓴다.
      if (authRateLimited(client)) return channelError(client, "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.");
      // 새로 들어온 경우에만 로그를 남기기 위해 참가 전 멤버 여부를 확인한다.
      const target = store.getChannelByInvite(message.code);
      const wasMember = target ? store.isChannelMember(target.id, client.userId) : false;
      const result = store.joinChannelByCode(client.userId, message.code);
      if (result.error) return channelError(client, result.error);
      logServer(`channel join name=${result.channel.name}`, client);
      notifyChannelMembers(result.channel.id);
      if (!wasMember) logChannelEvent(result.channel.id, client, "member-join", {});
      send(client, { type: "channel-selected", channelId: result.channel.id });
      return true;
    }
    case "channel:leave": {
      const result = store.removeMember(message.channelId, client.userId);
      if (result.error) return channelError(client, result.error);
      forceLeaveChannelRooms(client, message.channelId);
      sendChannels(client);
      notifyChannelMembers(message.channelId);
      return true;
    }
    case "channel:rename":
      return ownerAction(client, message.channelId, () => {
        const r = store.renameChannel(message.channelId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:delete":
      return ownerAction(client, message.channelId, () => {
        const channel = store.getChannel(message.channelId);
        if (!channel) return channelError(client, "채널을 찾을 수 없습니다.");
        // 다른 멤버가 남아 있으면 삭제 불가(창설자 혼자일 때만).
        if (channel.members.length > 1) {
          return channelError(client, "다른 멤버가 있는 채널은 삭제할 수 없습니다. 먼저 모두 내보내세요.");
        }
        const memberIds = channel.members.slice();
        // 채널 방들의 실시간 접속 종료
        for (const room of channel.rooms) { evictRoom(room.id); discardRoomState(room.id); }
        store.deleteChannel(message.channelId);
        for (const c of clients.values()) {
          if (c.userId && memberIds.includes(c.userId)) sendChannels(c);
        }
        // 삭제한 본인(멤버가 아닌 관리자일 수 있음)과 다른 관리자 목록도 갱신
        sendChannels(client);
        notifyAdmins(client.id);
        return true;
      });
    case "channel:add-room":
      return roomManageAction(client, message.channelId, () => {
        const r = store.addRoom(message.channelId, message.name, message.roomType, message.parentGroupId);
        if (r.error) return channelError(client, r.error);
        // 화이트보드 md 파일 "메모방으로 만들기" — 처음 내용을 함께 받는다(길이는 saveMemo 가 자른다).
        if (r.room.type === "memo" && typeof message.text === "string" && message.text) store.saveMemo(r.room.id, normalizeMemoNewlines(message.text), client.userId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:add-room-group":
      return roomManageAction(client, message.channelId, () => {
        const r = store.addRoomGroup(message.channelId, message.name, message.parentGroupId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:rename-room-group":
      return roomManageAction(client, message.channelId, () => {
        const r = store.renameRoomGroup(message.channelId, message.groupId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-room-group":
      return roomManageAction(client, message.channelId, () => {
        const r = store.removeRoomGroup(message.channelId, message.groupId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:reorder-room-layout":
      return roomManageAction(client, message.channelId, () => {
        const r = store.reorderRoomLayout(message.channelId, message.layout);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-room":
      return roomManageAction(client, message.channelId, () => {
        const r = store.removeRoom(message.channelId, message.roomId);
        if (r.error) return channelError(client, r.error);
        evictRoom(message.roomId);
        discardRoomState(message.roomId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:rename-room":
      return renameRoomAction(client, message.channelId, () => {
        const r = store.renameRoom(message.channelId, message.roomId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-room-limit":
      return ownerAction(client, message.channelId, () => {
        const r = store.setRoomLimit(message.channelId, message.roomId, message.limit);
        if (r.error) return channelError(client, r.error);
        // 이미 열려 있는 실시간 방에도 새 정원을 반영한다.
        const live = rooms.get(message.roomId);
        if (live) live.limit = roomLimitOf(r.room);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-room-readonly":
      return ownerAction(client, message.channelId, () => {
        const r = store.setRoomReadOnly(message.channelId, message.roomId, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:room-stats":
      return ownerAction(client, message.channelId, () => {
        const found = store.findRoom(message.roomId);
        if (!found || found.channel.id !== message.channelId) return channelError(client, "방을 찾을 수 없습니다.");
        const snap = roomStatsSnapshot(message.roomId, found.room.type);
        send(client, { type: "channel:room-stats", roomId: message.roomId, roomType: found.room.type, totalMs: snap.totalMs, users: snap.users });
        return true;
      });
    case "channel:kick":
      return ownerAction(client, message.channelId, () => {
        const r = store.removeMember(message.channelId, message.userId);
        if (r.error) return channelError(client, r.error);
        // 쫓겨난 유저를 채널 방에서 강제로 내보내고, 그의 목록을 갱신한다.
        for (const c of clients.values()) {
          if (c.userId === message.userId) {
            forceLeaveChannelRooms(c, message.channelId);
            sendChannels(c);
          }
        }
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-manager":
      return creatorAction(client, message.channelId, () => {
        const r = store.setManager(message.channelId, message.userId, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        refreshRoomAccess(message.channelId, message.userId); // 대표자에서 내려가면 못 보게 된 방에서 내보낸다
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-icon":
      return ownerAction(client, message.channelId, () => {
        const r = store.setChannelIcon(message.channelId, message.icon);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-ai":
      return ownerAction(client, message.channelId, () => {
        store.setAiConfig(message.channelId, { keys: message.keys, model: message.model });
        aiModelCache.delete(message.channelId);
        notifyChannelMembers(message.channelId); // aiConfig 가 channelSummary 로 다시 나감
        // 이 채널 AI방을 보고 있는 사람에게 갱신된 설정을 즉시 반영
        const channel = store.getChannel(message.channelId);
        for (const room of channel?.rooms || []) {
          if (room.type === "ai") broadcastAi(room.id, { type: "ai:config", roomId: room.id, config: store.getAiConfig(message.channelId) });
        }
        return true;
      });
    case "channel:create-role":
      return ownerAction(client, message.channelId, () => {
        const r = store.createRole(message.channelId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:update-role":
      return ownerAction(client, message.channelId, () => {
        const r = store.updateRole(message.channelId, message.roleId, {
          name: message.name, color: message.color, manageEmoji: message.manageEmoji,
          addEmoji: message.addEmoji, removeEmoji: message.removeEmoji,
          useEmoji: message.useEmoji, attachFile: message.attachFile,
          renameRoom: message.renameRoom, manageFont: message.manageFont,
          manageRooms: message.manageRooms,
        });
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-perms":
      return ownerAction(client, message.channelId, () => {
        const r = store.setChannelPerms(message.channelId, {
          emojiUseRestricted: message.emojiUseRestricted,
          attachRestricted: message.attachRestricted,
        });
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-user-perm":
      return ownerAction(client, message.channelId, () => {
        const r = store.setUserPerm(message.channelId, message.userId, message.cap, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:delete-role":
      return ownerAction(client, message.channelId, () => {
        const r = store.deleteRole(message.channelId, message.roleId);
        if (r.error) return channelError(client, r.error);
        refreshRoomAccess(message.channelId); // 역할로만 들어갈 수 있던 방에 남은 사람을 내보낸다
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-role-member":
      return ownerAction(client, message.channelId, () => {
        const r = store.setRoleMember(message.channelId, message.roleId, message.userId, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        // 권한이 바뀐 유저의 방 목록(접근 가능 방)이 달라질 수 있으니 대상 유저도 강제 정리 후 갱신.
        refreshRoomAccess(message.channelId, message.userId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-room-perm":
      return ownerAction(client, message.channelId, () => {
        const value = message.value === null || message.value === undefined ? null : Boolean(message.value);
        const r = store.setRoomPerm(message.channelId, message.roomId, message.kind, message.targetId, message.perm, value);
        if (r.error) return channelError(client, r.error);
        // 접근 권한이 바뀌면 이미 방에 접속 중인, 이제 권한 없는 유저를 내보낸다.
        refreshRoomAccess(message.channelId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:clear-room-perm":
      return ownerAction(client, message.channelId, () => {
        const r = store.clearRoomPerm(message.channelId, message.roomId, message.kind, message.targetId);
        if (r.error) return channelError(client, r.error);
        refreshRoomAccess(message.channelId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:add-emoji":
      return emojiAddAction(client, message.channelId, () => {
        if (!store.isUploadOwner(message.url, client.userId)) return channelError(client, "직접 올린 이미지만 이모지로 등록할 수 있습니다.");
        const r = store.addEmoji(message.channelId, message.name, message.url);
        if (r.error) return channelError(client, r.error);
        logServer(`emoji add name=:${r.emoji.name}: channel=${message.channelId}`, client);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-emoji":
      return emojiRemoveAction(client, message.channelId, () => {
        const r = store.removeEmoji(message.channelId, message.emojiId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:add-font":
      return fontManageAction(client, message.channelId, () => {
        if (!store.isUploadOwner(message.url, client.userId)) return channelError(client, "직접 올린 파일만 글꼴로 등록할 수 있습니다.");
        const r = store.addFont(message.channelId, message.name, message.url);
        if (r.error) return channelError(client, r.error);
        logServer(`font add name=${r.font.name} channel=${message.channelId}`, client);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-font-meta":
      return fontManageAction(client, message.channelId, () => {
        const r = store.setFontMeta(message.channelId, message.fontId, { family: message.family, weightText: message.weightText });
        if (r.error) return channelError(client, r.error);
        logServer(`font meta name=${r.font.name} family=${r.font.family || ""} weight=${r.font.weightText || ""} channel=${message.channelId}`, client);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-font":
      return fontManageAction(client, message.channelId, () => {
        const r = store.removeFont(message.channelId, message.fontId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    default:
      return false;
  }
}

// 권한 변경 후, 해당 채널의 방에 접속(통화)해 있으나 이제 접근 권한이 없는 유저를 내보낸다.
// onlyUserId 를 주면 그 유저만 검사한다.
function refreshRoomAccess(channelId, onlyUserId = "") {
  const channel = store.getChannel(channelId);
  if (!channel) return;
  for (const c of clients.values()) {
    if (!c.userId || !c.roomId) continue;
    if (onlyUserId && c.userId !== onlyUserId) continue;
    const room = rooms.get(c.roomId);
    if (!room || room.channelId !== channelId) continue;
    if (!store.canAccessRoom(channelId, c.roomId, c.userId, c.isAdmin)) {
      leaveRoom(c, true);
    }
  }
}

function channelError(client, messageText) {
  send(client, { type: "channel-error", message: messageText });
  return true;
}

function ownerAction(client, channelId, fn) {
  if (!store.isChannelOwner(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "대표자(또는 관리자)만 할 수 있습니다.");
  }
  return fn();
}

function creatorAction(client, channelId, fn) {
  if (!store.isChannelCreator(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "채널 창설자(또는 관리자)만 할 수 있습니다.");
  }
  return fn();
}

// 이모지 추가(업로드): 대표·관리자 또는 addEmoji 역할 보유자만.
function emojiAddAction(client, channelId, fn) {
  if (!store.canAddEmoji(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "이모지를 추가할 권한이 없습니다.");
  }
  return fn();
}
// 이모지 삭제: 대표·관리자 또는 removeEmoji 역할 보유자만.
function emojiRemoveAction(client, channelId, fn) {
  if (!store.canRemoveEmoji(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "이모지를 삭제할 권한이 없습니다.");
  }
  return fn();
}
// 방 이름 변경: 대표·관리자 또는 renameRoom 역할 보유자만.
function renameRoomAction(client, channelId, fn) {
  if (!store.canRenameRoom(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "방 이름을 변경할 권한이 없습니다.");
  }
  return fn();
}
// 방·그룹 추가/삭제/순서 변경: 대표·관리자 또는 manageRooms 권한 보유자만.
function roomManageAction(client, channelId, fn) {
  if (!store.canManageRooms(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "방을 관리할 권한이 없습니다.");
  }
  return fn();
}
// 공유 글꼴 업로드·삭제: 대표·관리자 또는 manageFont 역할 보유자만.
function fontManageAction(client, channelId, fn) {
  if (!store.canManageFont(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "글꼴을 관리할 권한이 없습니다.");
  }
  return fn();
}

function sendChannels(client) {
  const channels = store.listChannelsForUser(client.userId, client.isAdmin).map(expandChannel);
  send(client, { type: "channels", channels, me: client.userId, isAdmin: Boolean(client.isAdmin) });
}

function expandChannel(summary) {
  const managerSet = new Set(summary.managerIds || []);
  return {
    ...summary,
    members: summary.memberIds.map((id) => {
      const u = store.findById(id);
      const base = u
        ? { id: u.id, displayName: u.displayName || u.username || `유저#${u.code}`, code: u.code, avatar: u.avatar, banner: u.banner || "", bannerGradient: u.bannerGradient || "", isAdmin: Boolean(u.isAdmin) }
        : { id, displayName: "(삭제된 계정)", code: "----", avatar: "", banner: "", bannerGradient: "", isAdmin: false };
      base.isManager = managerSet.has(id);
      base.isCreator = id === summary.ownerId;
      return base;
    }),
  };
}

function refreshChannelsForAll() {
  for (const c of clients.values()) if (c.userId) sendChannels(c);
}

// 채널 멤버(및 관리자) 중 접속자에게 채널 목록을 다시 보낸다.
function notifyChannelMembers(channelId) {
  // 멤버·권한이 바뀌었으니 강퇴되거나 권한을 잃은 연결이 보던 방의 실시간 전달부터 끊는다.
  for (const c of clients.values()) dropLostViews(c);
  const channel = store.getChannel(channelId);
  if (!channel) return;
  for (const c of clients.values()) {
    if (!c.userId) continue;
    if (c.isAdmin || channel.members.includes(c.userId)) sendChannels(c);
  }
}

function canViewRoom(client, roomId) {
  const found = client.userId ? store.findRoom(roomId) : null;
  return Boolean(found) &&
    store.isChannelMember(found.channel.id, client.userId, client.isAdmin) &&
    store.canAccessRoom(found.channel.id, roomId, client.userId, client.isAdmin);
}

// 메모·그림판·AI·채팅·로그 실시간 전달은 "지금 보고 있는 방" 기준이라, 강퇴·권한 회수·로그아웃 뒤에도
// 그 상태가 남아 있으면 계속 받게 된다. 볼 권한이 없어진 방에서는 내보낸다.
function dropLostViews(client) {
  const lost = (roomId) => Boolean(roomId) && !canViewRoom(client, roomId);
  if (lost(client.chatRoomId)) leaveChatView(client);
  if (lost(client.aiRoomId)) leaveAiView(client);
  for (const roomId of [...client.memoRooms.keys()]) if (lost(roomId)) leaveMemo(client, roomId);
  if (lost(client.drawRoomId)) leaveDraw(client);
  if (lost(client.tableRoomId)) leaveTable(client);
  if (lost(client.logRoomId)) {
    client.logRoomId = "";
    client.logChannelId = "";
  }
}

// 접속 중인 관리자 전원(선택적으로 한 명 제외)에게 채널 목록을 다시 보낸다.
// 관리자는 모든 채널을 볼 수 있으므로, 채널 생성/삭제 시 목록을 즉시 맞춘다.
function notifyAdmins(exceptClientId = "") {
  for (const c of clients.values()) {
    if (c.userId && c.isAdmin && c.id !== exceptClientId) sendChannels(c);
  }
}

// 특정 통화방의 모든 접속자를 강제로 내보낸다(방 삭제/채널 삭제 시).
// 지운 방을 보던 연결과 메모리 문서를 저장 없이 버린다. 남겨 두면 보기를 정리할 때의 저장·통계가 방금 지운 파일을 다시 만든다.
function discardRoomState(roomId) {
  for (const c of clients.values()) {
    c.memoRooms.delete(roomId);
    if (c.drawRoomId === roomId) { c.drawRoomId = ""; c.drawJoinedAt = 0; }
    if (c.tableRoomId === roomId) { c.tableRoomId = ""; c.tableJoinedAt = 0; c.tableCursor = null; }
    if (c.chatRoomId === roomId) { c.chatRoomId = ""; c.chatJoinedAt = 0; }
    if (c.aiRoomId === roomId) c.aiRoomId = "";
  }
  for (const docs of [memoDocs, drawDocs, tableDocs, statsCache]) {
    const d = docs.get(roomId);
    if (d?.saveTimer) clearTimeout(d.saveTimer);
    docs.delete(roomId);
  }
  aiDrafts.delete(roomId);
}

function evictRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const clientId of [...room.clients]) {
    const c = clients.get(clientId);
    if (c) {
      leaveRoom(c, true);
    }
  }
  rooms.delete(roomId);
}

// 특정 클라이언트가 해당 채널의 통화방에 있으면 내보낸다.
function forceLeaveChannelRooms(client, channelId) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  if (room && room.channelId === channelId) {
    leaveRoom(client, true);
  }
}
