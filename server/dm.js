// ===== 다이렉트 메시지(1:1 DM) =====
module.exports = { dmUserView, deliverToUser, dmThreadsFor, sendDmThreads, handleDmMessage };
const crypto = require("node:crypto");
const store = require("../data-store");
const { clients } = require("./state");
const { send } = require("./clients");

// 채널과 무관한 개인 대화. 유저 코드(#XXXX)로 상대를 찾고, 대화별 파일에 영속한다.
const DM_TEXT_MAX = 4000;

// DM 상대에게 보여줄 공개 정보(email 등 민감정보 제외).
function dmUserView(user) {
  if (!user) return null;
  return { id: user.id, displayName: user.displayName || user.username || `유저#${user.code}`, code: user.code, avatar: user.avatar || "", banner: user.banner || "", bannerGradient: user.bannerGradient || "" };
}

// 특정 userId 로 로그인한 모든 접속에 전달(같은 계정 여러 탭 대응).
function deliverToUser(userId, payload) {
  if (!userId) return;
  for (const c of clients.values()) if (c.userId === userId) send(c, payload);
}

// 스레드마다 상대 유저 정보를 붙여서 반환.
function dmThreadsFor(userId) {
  return store.listDmThreads(userId).map((t) => {
    const otherId = (t.users || []).find((u) => u !== userId) || "";
    const other = store.findById(otherId);
    return {
      id: t.id,
      userId: otherId,
      partner: other ? dmUserView(other) : { id: otherId, displayName: "(삭제된 계정)", code: "----", avatar: "", banner: "", bannerGradient: "" },
      lastAt: t.lastAt || 0,
      lastText: t.lastText || "",
      lastFrom: t.lastFrom || "",
      unread: t.unread?.[userId] || 0,
      partnerReadAt: t.reads?.[otherId] || 0, // 상대가 마지막으로 읽은 시각 — 내 메시지 "읽음" 표시용
    };
  });
}

function sendDmThreads(userId) {
  const threads = dmThreadsFor(userId);
  deliverToUser(userId, { type: "dm:threads", threads });
}

function handleDmMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("dm:")) return false;
  if (!client.userId) {
    send(client, { type: "dm-error", message: "로그인이 필요합니다." });
    return true;
  }
  switch (message.type) {
    case "dm:list": {
      send(client, { type: "dm:threads", threads: dmThreadsFor(client.userId) });
      return true;
    }
    case "dm:find": {
      const user = store.findByCode(message.code);
      if (!user) {
        send(client, { type: "dm-error", action: "find", message: "해당 코드의 유저를 찾지 못했습니다." });
        return true;
      }
      if (user.id === client.userId) {
        send(client, { type: "dm-error", action: "find", message: "자기 자신에게는 보낼 수 없습니다." });
        return true;
      }
      send(client, { type: "dm:user", user: dmUserView(user) });
      return true;
    }
    case "dm:open": {
      const partner = store.findById(String(message.userId || ""));
      if (!partner || partner.id === client.userId) {
        send(client, { type: "dm-error", message: "상대를 찾지 못했습니다." });
        return true;
      }
      client.dmUserId = partner.id;
      send(client, {
        type: "dm:history",
        userId: partner.id,
        partner: dmUserView(partner),
        messages: store.getDmMessages(client.userId, partner.id),
      });
      if (store.markDmRead(client.userId, partner.id)) {
        sendDmThreads(client.userId); // 다른 기기의 안 읽음 배지도 지운다
        sendDmThreads(partner.id); // 상대 화면에 "읽음"
      }
      return true;
    }
    case "dm:close": {
      client.dmUserId = "";
      return true;
    }
    case "dm:send": {
      const partner = store.findById(String(message.userId || ""));
      if (!partner || partner.id === client.userId) {
        send(client, { type: "dm-error", message: "상대를 찾지 못했습니다." });
        return true;
      }
      const text = String(message.text || "").slice(0, DM_TEXT_MAX).replace(/\s+$/, "");
      if (!text) {
        send(client, { type: "dm-error", message: "빈 메시지는 보낼 수 없습니다." });
        return true;
      }
      const me = store.findById(client.userId);
      const msg = {
        id: crypto.randomBytes(8).toString("hex"),
        userId: client.userId,
        name: me ? me.displayName : client.name,
        code: me ? me.code : "",
        text,
        at: Date.now(),
      };
      const res = store.addDmMessage(client.userId, partner.id, msg);
      if (res.error) {
        send(client, { type: "dm-error", message: res.error });
        return true;
      }
      // 상대가 이 대화를 열어 두고 있으면 바로 읽은 것으로 친다.
      if ([...clients.values()].some((c) => c.userId === partner.id && c.dmUserId === client.userId)) {
        store.markDmRead(partner.id, client.userId, msg.at);
      }
      const payload = { type: "dm:message", users: [client.userId, partner.id], message: msg };
      deliverToUser(client.userId, payload);
      deliverToUser(partner.id, payload);
      sendDmThreads(client.userId);
      sendDmThreads(partner.id);
      return true;
    }
    case "dm:delete": {
      const partner = store.findById(String(message.userId || ""));
      if (!partner) return true;
      const list = store.getDmMessages(client.userId, partner.id);
      const target = list.find((m) => m.id === message.msgId);
      if (!target) return true; // 이미 삭제됨
      if (target.userId !== client.userId) {
        send(client, { type: "dm-error", message: "본인 메시지만 삭제할 수 있습니다." });
        return true;
      }
      store.deleteDmMessage(client.userId, partner.id, message.msgId);
      const payload = { type: "dm:deleted", users: [client.userId, partner.id], msgId: message.msgId };
      deliverToUser(client.userId, payload);
      deliverToUser(partner.id, payload);
      return true;
    }
    default:
      return false;
  }
}
