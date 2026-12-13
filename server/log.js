// ===== 전역 로그 =====
module.exports = { logThrottleOk, logChannelEvent, resolveLogRoom, handleLogMessage };
const crypto = require("node:crypto");
const store = require("../data-store");
const { broadcastPresence, send } = require("./clients");
const { clients } = require("./state");

// 채널 단위 이벤트 타임라인(통화 입/퇴장·그림판 참여·메모 편집·채널 참여). 방이 아니라 채널에 종속되므로
// 로그방이 여러 개여도 같은 피드를 본다. 이벤트마다 파일에 append 하고, 그 채널의 로그방을 보고 있는
// 클라이언트에게만 실시간 전달한다(안 보는 사람은 다음에 열 때 전체 history 를 받는다).
const LOG_THROTTLE = new Map(); // key -> lastTs. 연속 이벤트(편집·재접속) 도배 방지.

// windowMs 안에 같은 key 이벤트가 또 오면 false(기록 생략), 아니면 true 로 통과시키고 시각을 갱신.
function logThrottleOk(key, windowMs) {
  const now = Date.now();
  const last = LOG_THROTTLE.get(key) || 0;
  if (now - last < windowMs) return false;
  LOG_THROTTLE.set(key, now);
  return true;
}

function logChannelEvent(channelId, actor, type, extra = {}) {
  if (!channelId || !type) return;
  const user = actor && actor.userId ? store.findById(actor.userId) : null;
  const entry = {
    id: crypto.randomBytes(6).toString("hex"),
    type,
    at: Date.now(),
    userId: actor ? actor.userId : "",
    name: user ? (user.displayName || user.username || "") : (actor ? actor.name : ""),
    ...extra,
  };
  store.appendChannelLog(channelId, entry);
  for (const c of clients.values()) {
    if (c.logChannelId === channelId) send(c, { type: "log:entry", channelId, entry });
  }
}

function resolveLogRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "log") {
    send(client, { type: "log-error", message: "로그방을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "log-error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "log-error", message: "로그방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}

function handleLogMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("log:")) return false;
  if (!client.userId) {
    send(client, { type: "log-error", message: "로그인이 필요합니다." });
    return true;
  }
  switch (message.type) {
    case "log:open": {
      const ctx = resolveLogRoom(client, message.roomId);
      if (!ctx) return true;
      client.logRoomId = ctx.room.id;
      client.logChannelId = ctx.channel.id;
      send(client, {
        type: "log:history",
        roomId: ctx.room.id,
        channelId: ctx.channel.id,
        entries: store.getChannelLog(ctx.channel.id),
      });
      broadcastPresence(); // 이 방을 보고 있다고 다른 사람에게 알림
      return true;
    }
    case "log:close": {
      client.logRoomId = "";
      client.logChannelId = "";
      broadcastPresence();
      return true;
    }
    default:
      return false;
  }
}
