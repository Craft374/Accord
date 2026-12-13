// ===== 채팅 메시지 =====
module.exports = { isRoomWritable, leaveChatView, handleChatMessage, cleanChatMentions, escapeRegex, resolveChatRoom, cleanChatFiles, broadcastChat };
const crypto = require("node:crypto");
const store = require("../data-store");
const vm = require("node:vm");
const { addStat } = require("./stats");
const { broadcastPresence, onlineUserIds, send } = require("./clients");
const { clients } = require("./state");

const CHAT_TEXT_MAX = 4000;
const CHAT_FILES_MAX = 10;
const CHAT_SEARCH_QUERY_MAX = 200;
// 정규식 검색은 사용자가 준 패턴을 서버에서 돌리므로 ^(a+)+$ 같은 패턴 하나로 이벤트 루프가 몇 초~무한정 멈춘다(ReDoS).
// vm 타임아웃으로 실행을 끊고, 사용자당 간격을 둬 연속 요청으로 서버를 붙잡지 못하게 한다.
// ponytail: 계정을 여러 개 만들면 계정 수 × 100ms/초까지는 여전히 막을 수 있다. 문제되면 worker_threads 로 옮긴다.
const CHAT_REGEX_TIMEOUT_MS = 100;
const CHAT_REGEX_INTERVAL_MS = 1000;
const lastRegexSearchAt = new Map(); // userId -> 마지막 정규식 검색 시각
const CHAT_SEARCH_RESULT_MAX = 200;

// 방에 쓰기(채팅·메모편집·그리기)가 가능한지. 읽기 전용 방은 대표자만,
// 그 외에는 권한 시스템의 사용(use) 권한을 따른다. 대표자/관리자는 항상 허용.
function isRoomWritable(ctx, client) {
  if (ctx.room.readOnly && !store.isChannelOwner(ctx.channel.id, client.userId, client.isAdmin)) {
    return false;
  }
  return store.canUseRoom(ctx.channel.id, ctx.room.id, client.userId, client.isAdmin);
}

// 채팅방 보기를 그만둘 때(다른 방으로 갈아탐/닫기/연결종료) 시청시간 통계를 마감한다.
function leaveChatView(client) {
  const roomId = client.chatRoomId;
  if (!roomId) return;
  client.chatRoomId = "";
  if (client.userId && client.chatJoinedAt) addStat(roomId, client.userId, client.name, "viewMs", Date.now() - client.chatJoinedAt);
  client.chatJoinedAt = 0;
}

function handleChatMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("chat:")) return false;
  if (!client.userId) {
    send(client, { type: "chat-error", message: "로그인이 필요합니다." });
    return true;
  }

  switch (message.type) {
    case "chat:open": {
      const ctx = resolveChatRoom(client, message.roomId);
      if (!ctx) return true;
      if (client.chatRoomId && client.chatRoomId !== ctx.room.id) leaveChatView(client);
      client.chatRoomId = ctx.room.id;
      client.chatJoinedAt = Date.now();
      send(client, {
        type: "chat:history",
        roomId: ctx.room.id,
        messages: store.getMessages(ctx.room.id),
      });
      broadcastPresence(); // 이 방을 보고 있다고 다른 사람에게 알림
      return true;
    }
    case "chat:close": {
      leaveChatView(client);
      broadcastPresence();
      return true;
    }
    case "chat:send": {
      const ctx = resolveChatRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) {
        send(client, { type: "chat-error", message: "읽기 전용 방입니다. 대표자만 작성할 수 있습니다." });
        return true;
      }
      const text = String(message.text || "").slice(0, CHAT_TEXT_MAX).replace(/\s+$/, "");
      const files = cleanChatFiles(message.files, client.userId);
      const mentions = cleanChatMentions(ctx.channel, message.mentions, text);
      if (!text && !files.length) {
        send(client, { type: "chat-error", message: "빈 메시지는 보낼 수 없습니다." });
        return true;
      }
      // 파일 첨부 권한
      if (files.length && !store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
        send(client, { type: "chat-error", message: "파일을 첨부할 권한이 없습니다." });
        return true;
      }
      // 커스텀 이모지 사용 권한: 텍스트에 이 채널의 커스텀 이모지 토큰이 있으면 권한 필요
      if (text && !store.canUseEmoji(ctx.channel.id, client.userId, client.isAdmin)) {
        const emojis = (store.getChannel(ctx.channel.id)?.emojis) || [];
        if (emojis.some((e) => e && e.name && new RegExp(`:${e.name}:`).test(text))) {
          send(client, { type: "chat-error", message: "커스텀 이모지를 사용할 권한이 없습니다." });
          return true;
        }
      }
      const user = store.findById(client.userId);
      const msg = {
        id: crypto.randomBytes(8).toString("hex"),
        roomId: ctx.room.id,
        userId: client.userId,
        name: user ? user.displayName : client.name,
        code: user ? user.code : "",
        text,
        mentions,
        files,
        at: Date.now(),
      };
      store.addMessage(ctx.room.id, msg);
      broadcastChat(ctx.channel, ctx.room.id, { type: "chat:message", message: msg });
      if (text.length) addStat(ctx.room.id, client.userId, client.name, "charsTyped", text.length);
      addStat(ctx.room.id, client.userId, client.name, "messages", 1);
      const emojiCount = (text.match(/:[a-z0-9_]{2,32}:/gi) || []).length;
      if (emojiCount) addStat(ctx.room.id, client.userId, client.name, "emojis", emojiCount);
      if (files.length) addStat(ctx.room.id, client.userId, client.name, "files", files.length);
      const linkCount = (text.match(/https?:\/\/\S+/g) || []).length;
      if (linkCount) addStat(ctx.room.id, client.userId, client.name, "links", linkCount);
      return true;
    }
    case "chat:typing": {
      const ctx = resolveChatRoom(client, message.roomId);
      if (!ctx) return true;
      // 같은 방을 보고 있는 다른 사람에게만 입력중을 알린다.
      for (const c of clients.values()) {
        if (c.id === client.id || c.chatRoomId !== ctx.room.id) continue;
        send(c, { type: "chat:typing", roomId: ctx.room.id, userId: client.userId, name: client.name });
      }
      return true;
    }
    case "chat:delete": {
      const ctx = resolveChatRoom(client, message.roomId);
      if (!ctx) return true;
      const list = store.getMessages(ctx.room.id);
      const target = list.find((m) => m.id === message.msgId);
      if (!target) return true; // 이미 삭제됨
      // 대표자(또는 관리자)는 모든 메시지, 일반 유저는 본인 메시지만 삭제 가능.
      const isOwner = store.isChannelOwner(ctx.channel.id, client.userId, client.isAdmin);
      if (target.userId !== client.userId && !isOwner) {
        send(client, { type: "chat-error", message: "본인 메시지만 삭제할 수 있습니다." });
        return true;
      }
      store.deleteMessage(ctx.room.id, message.msgId);
      broadcastChat(ctx.channel, ctx.room.id, { type: "chat:deleted", roomId: ctx.room.id, msgId: message.msgId });
      return true;
    }
    case "chat:edit": {
      const ctx = resolveChatRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) {
        send(client, { type: "chat-error", message: "읽기 전용 방입니다." });
        return true;
      }
      const text = String(message.text || "").slice(0, CHAT_TEXT_MAX).replace(/\s+$/, "");
      const mentions = cleanChatMentions(ctx.channel, message.mentions, text);
      if (!text) {
        send(client, { type: "chat-error", message: "빈 메시지로 수정할 수 없습니다." });
        return true;
      }
      // 커스텀 이모지 사용 권한 재확인(사용 제한 채널에서 우회 방지)
      if (!store.canUseEmoji(ctx.channel.id, client.userId, client.isAdmin)) {
        const emojis = (store.getChannel(ctx.channel.id)?.emojis) || [];
        if (emojis.some((e) => e && e.name && new RegExp(`:${e.name}:`).test(text))) {
          send(client, { type: "chat-error", message: "커스텀 이모지를 사용할 권한이 없습니다." });
          return true;
        }
      }
      const r = store.editMessage(ctx.room.id, message.msgId, client.userId, text, mentions);
      if (r.error) { send(client, { type: "chat-error", message: r.error }); return true; }
      broadcastChat(ctx.channel, ctx.room.id, {
        type: "chat:edited",
        roomId: ctx.room.id,
        msgId: message.msgId,
        text: r.message.text,
        mentions: r.message.mentions || [],
        editedAt: r.message.editedAt,
      });
      return true;
    }
    case "chat:search": {
      const ctx = resolveChatRoom(client, message.roomId);
      if (!ctx) return true;
      const q = String(message.q || "").slice(0, CHAT_SEARCH_QUERY_MAX);
      let matcher = null;
      let regex = null;
      if (q) {
        if (message.regex) {
          const now = Date.now();
          if (now - (lastRegexSearchAt.get(client.userId) || 0) < CHAT_REGEX_INTERVAL_MS) {
            send(client, { type: "chat-error", message: "정규식 검색은 잠시 후 다시 시도해 주세요." });
            return true;
          }
          lastRegexSearchAt.set(client.userId, now);
          try {
            regex = new RegExp(q, "iu");
          } catch {
            send(client, { type: "chat-error", message: "정규식이 올바르지 않습니다." });
            return true;
          }
        } else {
          const needle = q.toLowerCase();
          matcher = { test: (text) => text.toLowerCase().includes(needle) };
        }
      }
      const userId = String(message.userId || "");
      const from = Number(message.from) || 0;
      const to = Number(message.to) || 0;
      const targetRoomId = String(message.targetRoomId || "");
      if (!q && !userId && !from && !to) {
        send(client, { type: "chat:search-result", reqId: message.reqId, results: [], truncated: false });
        return true;
      }
      const targetRooms = ctx.channel.rooms.filter((r) =>
        r.type === "chat" &&
        (!targetRoomId || r.id === targetRoomId) &&
        store.canAccessRoom(ctx.channel.id, r.id, client.userId, client.isAdmin)
      );
      let results = [];
      for (const room of targetRooms) {
        for (const msg of store.getMessages(room.id)) {
          if (matcher && !matcher.test(msg.text || "")) continue;
          if (userId && msg.userId !== userId) continue;
          if (from && msg.at < from) continue;
          if (to && msg.at > to) continue;
          results.push({ ...msg, roomId: room.id, roomName: room.name });
        }
      }
      if (regex) {
        let hits;
        try {
          hits = vm.runInNewContext("texts.map((t) => re.test(t))", {
            texts: results.map((msg) => String(msg.text || "")),
            re: regex,
          }, { timeout: CHAT_REGEX_TIMEOUT_MS });
        } catch {
          send(client, { type: "chat-error", message: "정규식이 너무 복잡해 검색을 멈췄습니다." });
          return true;
        }
        results = results.filter((msg, index) => hits[index]);
      }
      results.sort((a, b) => b.at - a.at);
      send(client, {
        type: "chat:search-result",
        reqId: message.reqId,
        results: results.slice(0, CHAT_SEARCH_RESULT_MAX),
        truncated: results.length > CHAT_SEARCH_RESULT_MAX,
      });
      return true;
    }
    default:
      return false;
  }
}

const MENTION_BOUNDARY = "(?=$|[\\s.,!?…:;)\\]}>])";

function cleanChatMentions(channel, value, text) {
  const members = Array.isArray(channel?.members) ? channel.members : [];
  const src = String(text || "");
  // @everyone/@here 는 실제 멤버 목록으로 서버가 직접 확장한다(클라이언트 값은 신뢰하지 않음).
  if (new RegExp(`(^|[\\s([{])@everyone${MENTION_BOUNDARY}`, "iu").test(src)) {
    return members.slice(0, 500);
  }
  if (new RegExp(`(^|[\\s([{])@here${MENTION_BOUNDARY}`, "iu").test(src)) {
    const online = new Set(onlineUserIds());
    return members.filter((id) => online.has(id)).slice(0, 500);
  }
  if (!Array.isArray(value)) return [];
  const memberSet = new Set(members);
  const result = [];
  for (const raw of value.slice(0, 100)) { // 같은 ID 를 수십만 개 넣어 정규식 검사를 반복시키지 못하게
    const id = String(raw || "");
    const user = memberSet.has(id) ? store.findById(id) : null;
    const name = String(user?.displayName || "");
    const appears = name && new RegExp(`(^|[\\s([{])@${escapeRegex(name)}${MENTION_BOUNDARY}`, "u").test(src);
    if (appears && !result.includes(id)) result.push(id);
    if (result.length >= 50) break;
  }
  return result;
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// roomId 로 채팅방과 채널을 찾고 멤버십을 확인한다. 실패 시 에러 전송 후 null.
function resolveChatRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "chat") {
    send(client, { type: "chat-error", message: "채팅방을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "chat-error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "chat-error", message: "이 방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}

function cleanChatFiles(files, userId) {
  if (!Array.isArray(files)) return [];
  const out = [];
  for (const file of files.slice(0, CHAT_FILES_MAX)) {
    const url = String(file?.url || "");
    // 우리 업로드 엔드포인트가 발급한 경로 중 보낸 사람이 직접 올린 파일만 허용한다.
    if (!/^\/uploads\/[a-f0-9]{24}_[A-Za-z0-9._-]+$/.test(url)) continue;
    if (!store.isUploadOwner(url, userId)) continue;
    out.push({
      url,
      name: String(file?.name || "file").slice(0, 200),
      size: Number(file?.size) || 0,
      mime: String(file?.mime || "").slice(0, 100),
      kind: file?.kind === "image" ? "image" : "file",
    });
  }
  return out;
}

// 채널의 온라인 멤버(관리자 포함) 전원에게 채팅 이벤트를 보낸다.
// 채널 멤버 중 그 채팅방 접근 권한이 있는 사람에게만 보낸다(제한된 방 메시지가 다른 멤버에게 새지 않게).
function broadcastChat(channel, roomId, payload) {
  for (const c of clients.values()) {
    if (!c.userId) continue;
    if (store.isChannelMember(channel.id, c.userId, c.isAdmin) && store.canAccessRoom(channel.id, roomId, c.userId, c.isAdmin)) send(c, payload);
  }
}
