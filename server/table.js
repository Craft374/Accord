// ===== 화이트보드 방 (내부 타입은 "table") =====
module.exports = { getTableDoc, scheduleTablePersist, sendTableState, broadcastTable, leaveTable, resolveTableRoom, handleTableMessage };
const crypto = require("node:crypto");
const ot = require("../public/ot-text.js");
const path = require("node:path");
const store = require("../data-store");
const { TABLE_NOTE_OT_MAX_CHARS, clients, tableDocs } = require("./state");
const { addStat, safePersist } = require("./stats");
const { broadcastPresence, send } = require("./clients");
const { isRoomWritable } = require("./chat");
const { normalizeMemoNewlines, trimOpHistory } = require("./memo");

// 파일 카드·메모지·화살표를 함께 보는 공유 작업대. 배치는 마지막에 보낸 값이 이긴다(서버 순서 = 정답).
const TABLE_PERSIST_DEBOUNCE = 2000;
const TABLE_IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);

function getTableDoc(roomId) {
  let d = tableDocs.get(roomId);
  if (!d) {
    d = { doc: store.getTable(roomId), saveTimer: 0, texts: new Map() };
    // 예전에 \r\n 그대로 저장된 메모지 — textarea 와 글자 수가 달라 OT 위치가 어긋나므로 불러올 때 맞춘다.
    for (const item of d.doc.items) if (item.kind === "note") item.text = String(item.text || "").replace(/\r\n?/g, "\n");
    tableDocs.set(roomId, d);
  }
  return d;
}

function scheduleTablePersist(roomId) {
  const d = tableDocs.get(roomId);
  if (!d || d.saveTimer) return;
  d.saveTimer = setTimeout(() => {
    d.saveTimer = 0;
    safePersist("화이트보드", () => store.saveTable(roomId, d.doc));
  }, TABLE_PERSIST_DEBOUNCE);
}

// 메모지에는 지금 글의 OT rev 를 붙여 보낸다(저장된 item 은 건드리지 않는다).
const tableTextRev = (h) => (h ? h.base + h.ops.length : 0);

function sendTableState(client, roomId) {
  const d = getTableDoc(roomId);
  const items = d.doc.items.map((item) => (item.kind === "note" ? { ...item, rev: tableTextRev(d.texts.get(item.id)) } : item));
  send(client, { type: "table:state", roomId, items });
}

function broadcastTable(roomId, payload) {
  for (const c of clients.values()) if (c.tableRoomId === roomId) send(c, payload);
}

function leaveTable(client) {
  const roomId = client.tableRoomId;
  if (!roomId) return;
  client.tableRoomId = "";
  client.tableCursor = null;
  broadcastTable(roomId, { type: "table:cursor", roomId, clientId: client.id, leave: true }); // 남은 사람 화면에서 내 마우스를 지운다
  if (client.userId && client.tableJoinedAt) addStat(roomId, client.userId, client.name, "viewMs", Date.now() - client.tableJoinedAt);
  client.tableJoinedAt = 0;
  for (const c of clients.values()) if (c.tableRoomId === roomId) return;
  const d = tableDocs.get(roomId);
  if (!d) return;
  if (d.saveTimer) clearTimeout(d.saveTimer);
  safePersist("화이트보드", () => store.saveTable(roomId, d.doc));
  tableDocs.delete(roomId); // 아무도 안 보면 메모리에서 내림(다음 open 시 파일에서 재적재)
}

function resolveTableRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "table") {
    send(client, { type: "table-error", message: "화이트보드를 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin) ||
    !store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "table-error", message: "이 방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}

function handleTableMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("table:")) return false;
  if (!client.userId) {
    send(client, { type: "table-error", message: "로그인이 필요합니다." });
    return true;
  }
  if (message.type === "table:close") {
    leaveTable(client);
    broadcastPresence();
    return true;
  }
  const ctx = resolveTableRoom(client, message.roomId);
  if (!ctx) return true;
  const roomId = ctx.room.id;
  if (message.type === "table:open") {
    if (client.tableRoomId !== roomId) leaveTable(client);
    client.tableRoomId = roomId;
    client.tableJoinedAt = Date.now();
    sendTableState(client, roomId);
    // 이미 보고 있는 사람들의 마지막 마우스 위치 — 들어오자마자 보이게(table:state 뒤라 지워지지 않는다)
    for (const c of clients.values()) {
      if (c !== client && c.tableRoomId === roomId && c.tableCursor) send(client, c.tableCursor);
    }
    broadcastPresence();
    return true;
  }
  if (message.type === "table:cursor") {
    // 다른 사람 마우스 위치(보드 좌표) 릴레이 — 저장하지 않고, 보는 사람이면 읽기 전용이어도 보낸다.
    if (client.tableRoomId !== roomId) return true;
    const coord = (v) => Math.max(-60000, Math.min(60000, Math.round(Number(v) || 0)));
    const payload = message.leave
      ? { type: "table:cursor", roomId, clientId: client.id, leave: true }
      : { type: "table:cursor", roomId, clientId: client.id, name: client.name || "게스트", x: coord(message.x), y: coord(message.y) };
    client.tableCursor = message.leave ? null : payload;
    for (const c of clients.values()) if (c !== client && c.tableRoomId === roomId) send(c, payload);
    return true;
  }
  if (!isRoomWritable(ctx, client)) {
    send(client, { type: "table-error", message: "읽기 전용 화이트보드입니다." });
    return true;
  }
  const d = getTableDoc(roomId);
  const find = () => d.doc.items.find((entry) => entry.id === String(message.itemId || ""));
  switch (message.type) {
    case "table:add": {
      if (d.doc.items.length >= store.TABLE_MAX_ITEMS) {
        send(client, { type: "table-error", message: `화이트보드에는 최대 ${store.TABLE_MAX_ITEMS}개까지 올릴 수 있습니다.` });
        return true;
      }
      const id = crypto.randomBytes(6).toString("hex");
      let base;
      if (message.kind === "note") {
        base = { id, kind: "note", x: 0, y: 0, w: 200, h: 200, page: 1, text: "", color: 0, size: 16 };
      } else if (message.kind === "arrow") {
        base = { id, kind: "arrow", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } };
      } else {
        if (!store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
          send(client, { type: "table-error", message: "파일을 올릴 권한이 없습니다." });
          return true;
        }
        const url = String(message.url || "");
        if (!/^\/uploads\/[a-f0-9]{24}_[A-Za-z0-9._-]+$/.test(url) || !store.isUploadOwner(url, client.userId)) {
          send(client, { type: "table-error", message: "올린 파일을 찾지 못했습니다." });
          return true;
        }
        const ext = path.extname(url).toLowerCase();
        const kind = ext === ".pdf" ? "pdf" : TABLE_IMAGE_EXT.has(ext) ? "image" : "file";
        base = { id, kind, url, name: String(message.name || "파일").slice(0, 120), x: 0, y: 0, w: 420, h: kind === "file" ? 120 : 560, page: 1 };
      }
      const item = { ...store.cleanTableItem(base, message), z: ++d.doc.seq };
      d.doc.items.push(item);
      broadcastTable(roomId, { type: "table:item", roomId, item, by: client.id });
      break;
    }
    case "table:update": {
      const item = find();
      if (!item) return true;
      // 메모지 글은 table:text(OT)로만 바뀐다 — 여기서 받으면 동시 입력이 어긋난다.
      Object.assign(item, store.cleanTableItem(item, { ...message, text: undefined }), { z: ++d.doc.seq });
      broadcastTable(roomId, { type: "table:item", roomId, item, by: client.id }); // by = 보낸 사람이 자기 메아리를 셈(끌기 뒤 튐 방지)
      break;
    }
    case "table:file": {
      // 글 파일 원문을 고쳐 새로 올린 파일로 바꾼다. 확장자가 같아야 하고(카드 종류 유지) 올린 사람이 본인이어야 한다.
      // ponytail: 동시에 고치면 나중에 저장한 쪽이 이긴다(파일 단위). 같이 고칠 글은 메모방으로 만들어 쓴다.
      const item = find();
      const url = String(message.url || "");
      if (!item || item.kind !== "file") return true;
      if (!store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
        send(client, { type: "table-error", message: "파일을 올릴 권한이 없습니다." });
        return true;
      }
      if (!/^\/uploads\/[a-f0-9]{24}_[A-Za-z0-9._-]+$/.test(url) || !store.isUploadOwner(url, client.userId)
        || path.extname(url).toLowerCase() !== path.extname(item.url).toLowerCase()) {
        send(client, { type: "table-error", message: "고친 파일을 찾지 못했습니다." });
        return true;
      }
      Object.assign(item, { url, z: ++d.doc.seq });
      broadcastTable(roomId, { type: "table:item", roomId, item });
      break;
    }
    case "table:remove": {
      const target = find();
      if (!target) return true;
      // 카드를 내리면 거기 붙어 있던 화살표도 같이 내린다.
      const gone = new Set([target.id]);
      for (const entry of d.doc.items) {
        if (entry.kind === "arrow" && (gone.has(entry.from?.id) || gone.has(entry.to?.id))) gone.add(entry.id);
      }
      d.doc.items = d.doc.items.filter((entry) => !gone.has(entry.id));
      for (const itemId of gone) {
        d.texts.delete(itemId);
        broadcastTable(roomId, { type: "table:remove", roomId, itemId });
      }
      break;
    }
    case "table:text": {
      // 메모지 동시 입력 — 메모장(memo:op)과 같은 방식: 보낸 사람이 본 rev 이후 op 들을 지나 적용한다.
      const item = find();
      if (!item || item.kind !== "note") return true;
      const h = d.texts.get(item.id) || { ops: [], base: 0 };
      const sentRev = Number(message.rev) || 0;
      const baseRev = Math.max(0, Math.min(h.ops.length, sentRev - h.base));
      let o = Array.isArray(message.ops) ? message.ops.map((c) => (typeof c === "string" ? normalizeMemoNewlines(c) : c)) : null;
      let text = null;
      if (ot.isValidOp(o) && sentRev >= h.base) { // 잘려 나간 기록보다 옛 rev 면 맞출 수 없어 되돌린다
        for (let i = baseRev; i < h.ops.length; i++) o = ot.transform(o, h.ops[i], "right");
        if (ot.opSpan(o) <= item.text.length) text = ot.apply(item.text, o);
      }
      if (text === null || text.length > store.TABLE_NOTE_TEXT_MAX) {
        sendTableState(client, roomId); // 받을 수 없는 op — 잘라 내면 서로 어긋나니 보낸 사람을 서버 상태로 되돌린다
        return true;
      }
      item.text = text;
      h.ops.push(o);
      h.base += trimOpHistory(h.ops, TABLE_NOTE_OT_MAX_CHARS);
      d.texts.set(item.id, h);
      broadcastTable(roomId, { type: "table:text", roomId, itemId: item.id, rev: tableTextRev(h), ops: o, by: client.id }); // 보낸 사람 포함(ack 겸용)
      break;
    }
    default:
      return false;
  }
  scheduleTablePersist(roomId);
  return true;
}
