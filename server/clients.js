// ===== 클라이언트 연결 · 통화방 입퇴장 · 전송 · 접속 현황 =====
module.exports = { sendAdminUsers, onlineUserIds, notifyUserUpdate, seedAdminAccount, cleanIp, clientIpOf, getSignalKind, joinVoiceRoom, leaveRoom, handleRoomModeration, removeClient, leaveAllViews, closeClient, logServer, logClientEvent, send, makeFrameHeader, broadcastPresence, liveRoomInfo, roomLimitOf };
const store = require("../data-store");
const { MAX_ROOM_LIMIT, MAX_SEND_BUFFER_BYTES, TRUST_PROXY, clients, ipConnCounts, rooms } = require("./state");
const { addStat, finalizeMediaStats, getRoomStatsMut, safePersist, scheduleStatsPersist } = require("./stats");
const { canViewRoom, dropLostViews, sendChannels } = require("../server.js");
const { leaveAiView } = require("./ai");
const { leaveChatView } = require("./chat");
const { leaveDraw } = require("./draw");
const { leaveMemo } = require("./memo");
const { leaveTable } = require("./table");
const { logChannelEvent } = require("./log");

function sendAdminUsers(client) {
  const channels = store.listChannelsForUser("", true).map(({ id, name, ownerId, memberIds }) => ({ id, name, ownerId, memberIds }));
  send(client, { type: "admin-users", users: store.listUsers(), online: onlineUserIds(), channels });
}

function onlineUserIds() {
  const ids = new Set();
  for (const c of clients.values()) if (c.userId) ids.add(c.userId);
  return [...ids];
}

// 관리자 지정/코드 변경 등으로 계정이 바뀌면, 접속 중인 해당 유저 클라이언트에 즉시 반영한다.
function notifyUserUpdate(userId) {
  const user = store.findById(userId);
  if (!user) return;
  const payload = { type: "account-updated", user: store.sanitizeUser(user) };
  for (const c of clients.values()) {
    if (c.userId !== userId) continue;
    c.name = user.displayName;
    c.isAdmin = Boolean(user.isAdmin);
    dropLostViews(c);
    send(c, payload);
    // 관리자 승격/해제 시 볼 수 있는 채널이 달라지므로 목록도 갱신한다.
    sendChannels(c);
  }
  broadcastPresence();
}

function seedAdminAccount() {
  const username = process.env.ADMIN_SEED_USERNAME || "craft374";
  const password = process.env.ADMIN_SEED_PASSWORD || "";
  const displayName = process.env.ADMIN_SEED_DISPLAYNAME || username;
  const result = store.seedAdmin({ username, password, displayName });
  if (result.created) console.log(`관리자 계정 생성됨: ${username} (#0000)`);
  else if (result.promoted) console.log(`기존 계정을 관리자(#0000)로 승격: ${username} (비밀번호는 ADMIN_SEED_PASSWORD 로 재설정)`);
  else if (result.skipped === "no-password") {
    console.log("관리자 시드 건너뜀: ADMIN_SEED_PASSWORD 미설정. server.env에 추가하면 첫 실행 시 생성됩니다.");
  }
}

function cleanIp(value) {
  return String(value || "").replace(/^::ffff:/, "");
}

function clientIpOf(req) {
  const ip = cleanIp(req.socket.remoteAddress);
  if (ip !== "127.0.0.1" && ip !== "::1") return ip;
  // 인터넷 링크 모드(서버 앱): 루프백으로만 열려 있고 모든 접속이 cloudflared 를 거치므로 Cloudflare 가 붙인 실제 IP 를 쓴다.
  if (process.env.ACCORD_TUNNEL === "1") return cleanIp(String(req.headers["cf-connecting-ip"] || "").trim()) || ip;
  if (!TRUST_PROXY) return ip;
  return cleanIp(String(req.headers["x-real-ip"] || "").trim()) || ip;
}

function getSignalKind(data) {
  if (data?.description?.type) return data.description.type;
  if (data?.candidate) return "candidate";
  if (data?.trackInfo) return `trackInfo:${data.trackInfo.role || ""}`;
  if (data?.mediaStatus) return "mediaStatus";
  if (data?.repairRequest) return `repair:${data.repairRequest.role || ""}`;
  return "unknown";
}

// 채널 안의 통화방(voice)에 입장. 방 메타데이터는 채널에 영속되고, 여기서는 실시간 접속(presence)만 관리한다.
function joinVoiceRoom(client, roomId) {
  if (!client.userId) {
    send(client, { type: "error", message: "로그인이 필요합니다." });
    return;
  }
  const found = store.findRoom(roomId);
  if (!found || found.room.type !== "voice") {
    send(client, { type: "error", message: "통화방을 찾지 못했습니다." });
    return;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "error", message: "채널 멤버만 입장할 수 있습니다." });
    return;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "error", message: "이 방에 접근할 권한이 없습니다." });
    return;
  }

  const limit = roomLimitOf(found.room);
  // 정원 초과 검사(이미 이 방에 있던 경우는 제외).
  const existing = rooms.get(roomId);
  const alreadyIn = existing && existing.clients.has(client.id);
  if (existing && !alreadyIn && existing.clients.size >= limit) {
    send(client, { type: "error", message: `통화방이 가득 찼습니다 (최대 ${limit}명).` });
    return;
  }

  leaveRoom(client, false);

  let room = rooms.get(roomId);
  if (!room) {
    room = { id: roomId, name: found.room.name, channelId: found.channel.id, clients: new Set(), startedAt: Date.now() };
    rooms.set(roomId, room);
  }
  room.limit = limit;
  room.clients.add(client.id);
  client.roomId = roomId;
  client.roomJoinedAt = Date.now();
  logServer(`joined room=${room.name} peers=${room.clients.size - 1}`, client);

  const peers = [...room.clients]
    .filter((id) => id !== client.id)
    .map((id) => {
      const peer = clients.get(id);
      return { id, name: peer?.name || "Guest", userId: peer?.userId || "" };
    });

  send(client, { type: "joined", id: client.id, room: liveRoomInfo(room), peers });

  for (const peerId of room.clients) {
    if (peerId === client.id) continue;
    send(clients.get(peerId), {
      type: "peer-joined",
      peer: { id: client.id, name: client.name, userId: client.userId },
      room: liveRoomInfo(room),
    });
  }

  logChannelEvent(found.channel.id, client, "voice-join", { roomName: room.name });
  broadcastPresence();
}

function leaveRoom(client, notify) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  const roomId = client.roomId;
  const joinedAt = client.roomJoinedAt;
  client.roomId = "";
  client.roomJoinedAt = 0;
  finalizeMediaStats(client, roomId);
  if (client.userId && joinedAt) addStat(roomId, client.userId, client.name, "joinMs", Date.now() - joinedAt);
  if (!room) return;

  room.clients.delete(client.id);
  logServer(`left room=${room.name} remaining=${room.clients.size}`, client);
  logChannelEvent(room.channelId, client, "voice-leave", { roomName: room.name });
  if (room.clients.size === 0) {
    const s = getRoomStatsMut(room.id);
    s.totalMs += Date.now() - (room.startedAt || Date.now());
    scheduleStatsPersist(room.id);
    rooms.delete(room.id); // 실시간 접속 항목만 정리(방 메타데이터는 채널에 영속).
  } else {
    for (const peerId of room.clients) {
      send(clients.get(peerId), {
        type: "peer-left",
        peerId: client.id,
        room: liveRoomInfo(room),
      });
    }
  }

  if (notify) send(client, { type: "left" });
  broadcastPresence();
}

// 통화방 대표자의 강제 음소거 / 내보내기. 대표자(창설자·공동대표·관리자)만 가능하고,
// 다른 대표자는 대상이 될 수 없다. 결과는 전역 로그에도 기록된다.
function handleRoomModeration(client, message) {
  if (!client.userId) {
    send(client, { type: "error", message: "로그인이 필요합니다." });
    return;
  }
  const roomId = String(message.roomId || "");
  const found = store.findRoom(roomId);
  if (!found || found.room.type !== "voice") return;
  if (!store.isChannelOwner(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "error", message: "대표자만 사용할 수 있습니다." });
    return;
  }
  const target = clients.get(String(message.targetId || ""));
  if (!target || target.roomId !== roomId || target.id === client.id) return;
  // 다른 대표자(창설자·공동대표)는 강제 대상에서 제외해 서로 못 건드리게 한다.
  if (target.userId && store.isChannelOwner(found.channel.id, target.userId, target.isAdmin)) {
    send(client, { type: "error", message: "다른 대표자에게는 사용할 수 없습니다." });
    return;
  }

  if (message.type === "room:force-mute") {
    send(target, { type: "force-muted", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "force-mute", { roomName: found.room.name, byName: client.name });
  } else if (message.type === "room:force-screen-off") {
    send(target, { type: "force-screen-off", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "force-screen-off", { roomName: found.room.name, byName: client.name });
  } else if (message.type === "room:force-sound-off") {
    send(target, { type: "force-sound-off", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "force-sound-off", { roomName: found.room.name, byName: client.name });
  } else {
    send(target, { type: "kicked-from-room", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "voice-kick", { roomName: found.room.name, byName: client.name });
    leaveRoom(target, true); // 강제 퇴장(target 에겐 'left' 가 전달됨)
  }
}

function removeClient(client) {
  if (client.closed) return;
  client.closed = true;
  // IP 동시 연결 카운트 감소(폭주 방어용).
  const ipCount = ipConnCounts.get(client.ip) || 0;
  if (ipCount <= 1) ipConnCounts.delete(client.ip);
  else ipConnCounts.set(client.ip, ipCount - 1);
  logServer("client disconnected", client);
  if (client.userId) safePersist("접속 기록", () => store.recordConnection(client.userId, client.ip, "disconnect"));
  const wasInVoice = !!client.roomId;
  leaveAllViews(client);
  clients.delete(client.id);
  // 통화방엔 없고 채팅·메모 등만 보던 사람이 나갈 때도 방 옆 표시가 사라지도록 알린다.
  if (!wasInVoice) broadcastPresence();
  client.socket.destroy();
}

// 연결이 보던 방·통화방을 모두 정리한다(연결 종료, 같은 연결에서 다른 계정으로 다시 로그인할 때).
function leaveAllViews(client) {
  leaveMemo(client);
  leaveDraw(client);
  leaveTable(client);
  leaveChatView(client);
  leaveAiView(client);
  client.logRoomId = "";
  client.logChannelId = "";
  client.dmUserId = "";
  leaveRoom(client, false); // 통화방에 있었다면 여기서 presence 재전송
}

function closeClient(client) {
  client.socket.end();
  removeClient(client);
}

function logServer(message, client = null) {
  const stamp = new Date().toISOString();
  const who = client ? ` id=${client.id} name=${client.name || "Guest"}` : "";
  console.log(`[${stamp}] ${message}${who}`);
}

function logClientEvent(client, message) {
  const event = String(message.event || "").slice(0, 80).replace(/\s+/g, " ");
  const session = String(message.session || "").slice(0, 32).replace(/\s+/g, " ");
  const detail = String(message.detail || "").slice(0, 500).replace(/\s+/g, " ");
  const room = client.roomId ? ` room=${client.roomId}` : "";
  const sessionText = session ? ` sid=${session}` : "";
  logServer(`client-log event=${event}${sessionText}${room} detail=${detail}`, client);
}

function send(client, data) {
  if (!client || client.closed || !client.socket.writable) return;
  // 소켓을 읽지 않으면서 큰 응답(그림판 문서 등)을 반복 요청하면 송신 버퍼가 끝없이 쌓인다.
  if (client.socket.writableLength > MAX_SEND_BUFFER_BYTES) {
    logServer(`send buffer overflow: ${client.socket.writableLength} bytes`, client);
    closeClient(client);
    return;
  }
  const payload = Buffer.from(JSON.stringify(data));
  const header = makeFrameHeader(payload.length);
  client.socket.write(Buffer.concat([header, payload]));
}

function makeFrameHeader(length) {
  if (length < 126) return Buffer.from([0x81, length]);
  if (length < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
    return header;
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(length), 2);
  return header;
}

// 실시간 통화방 접속 현황 + 온라인 유저를 모든 로그인 클라이언트에 알린다.
function broadcastPresence() {
  const presence = {};
  const roomsMeta = {};
  for (const room of rooms.values()) {
    presence[room.id] = [...room.clients].map((id) => {
      const c = clients.get(id);
      return { clientId: id, userId: c?.userId || "", name: c?.name || "Guest" };
    });
    roomsMeta[room.id] = { startedAt: room.startedAt || 0 };
  }
  // 통화방 외에 채팅·메모·그림판·로그방을 지금 열어 보고 있는 사람도 함께 알려,
  // 다른 사람이 어느 방에 있는지 방 옆에 표시할 수 있게 한다. (방 id는 전역 고유라 통화방과 겹치지 않음)
  for (const client of clients.values()) {
    if (!client.userId) continue;
    for (const rid of [client.chatRoomId, client.aiRoomId, ...client.memoRooms.keys(), client.drawRoomId, client.tableRoomId, client.logRoomId]) {
      if (!rid) continue;
      if (!presence[rid]) presence[rid] = [];
      presence[rid].push({ clientId: client.id, userId: client.userId, name: client.name || "Guest" });
    }
  }
  const online = onlineUserIds();
  // 누가 어느 방에 있는지는 그 방을 볼 수 있는 사람에게만 알린다(다른 채널의 접속 현황·clientId 유출 방지).
  for (const client of clients.values()) {
    if (!client.userId) continue;
    const visible = {};
    for (const [rid, list] of Object.entries(presence)) if (canViewRoom(client, rid)) visible[rid] = list;
    send(client, { type: "presence", rooms: visible, roomsMeta, online });
  }
}

function liveRoomInfo(room) {
  return {
    id: room.id,
    name: room.name,
    channelId: room.channelId || "",
    limit: room.limit || MAX_ROOM_LIMIT,
    count: room.clients.size,
    startedAt: room.startedAt || 0,
    participants: [...room.clients].map((id) => clients.get(id)?.name || "Guest"),
  };
}

// 방 메타의 정원(없으면 기본값). 1~99로 제한.
function roomLimitOf(room) {
  const n = Number(room && room.limit);
  if (!Number.isFinite(n) || n < 1) return MAX_ROOM_LIMIT;
  return Math.min(99, Math.floor(n));
}
