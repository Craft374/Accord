// ===== 공동 그림판 =====
module.exports = { getDrawDoc, scheduleDrawPersist, flushDrawPersist, saveDrawDoc, drawDocFits, drawViewerCount, broadcastDraw, leaveDraw, drawNum, drawClampNum, cleanDrawColor, sanitizeStroke, findDrawLayer, handleDrawMessage, resolveDrawRoom };
const store = require("../data-store");
const { addStat, safePersist } = require("./stats");
const { broadcastPresence, logServer, send } = require("./clients");
const { clients, drawDocs } = require("./state");
const { isRoomWritable } = require("./chat");
const { logChannelEvent, logThrottleOk } = require("./log");

// 방별 캔버스 문서를 메모리에 두고, stroke/레이어 변경을 그리는 사람 전원에게 브로드캐스트한다.
// 텍스트 메모(OT)와 달리 그림은 append-only(획 추가) + 레이어 조작이라 last-write 병합이 필요 없다.
// 늦게 들어온 사람은 draw:open 시 전체 문서를 받아 그대로 리플레이한다.
const DRAW_PERSIST_DEBOUNCE = 2000;

function getDrawDoc(roomId) {
  let d = drawDocs.get(roomId);
  if (!d) {
    d = { doc: store.getDraw(roomId), saveTimer: 0, cursors: new Map() };
    drawDocs.set(roomId, d);
  }
  return d;
}

function scheduleDrawPersist(roomId) {
  const d = drawDocs.get(roomId);
  if (!d) return;
  if (d.saveTimer) clearTimeout(d.saveTimer);
  d.saveTimer = setTimeout(() => {
    d.saveTimer = 0;
    saveDrawDoc(roomId, d);
  }, DRAW_PERSIST_DEBOUNCE);
}

function flushDrawPersist(roomId) {
  const d = drawDocs.get(roomId);
  if (!d) return;
  if (d.saveTimer) { clearTimeout(d.saveTimer); d.saveTimer = 0; }
  saveDrawDoc(roomId, d);
}

// 저장이 거부되면(용량 초과·디스크 오류) 화면엔 남아도 다시 열면 사라진다 — 보고 있는 사람에게 알린다.
function saveDrawDoc(roomId, d) {
  const r = safePersist("그림판", () => store.saveDraw(roomId, d.doc));
  if (r?.error) {
    logServer(`draw save failed room=${roomId}: ${r.error}`);
    broadcastDraw(roomId, { type: "draw-error", message: `그림이 저장되지 않았습니다: ${r.error}` });
  }
}

// 그림 문서 크기 상한 검사. 획마다 전체를 직렬화하지 않도록 추정치를 쌓다가 한도에 닿을 때만 정확히 다시 잰다.
// 여유분: 저장 때 정규화로 붙는 필드(locked 등)·레이어 추가/이름 변경처럼 추정에 안 잡히는 증가분.
const DRAW_FIT_MARGIN = 16 * 1024;
function drawDocFits(d, extraBytes) {
  const max = store.DRAW_MAX_BYTES - DRAW_FIT_MARGIN;
  if (!d.bytes) d.bytes = Buffer.byteLength(JSON.stringify(d.doc));
  if (d.bytes + extraBytes > max) d.bytes = Buffer.byteLength(JSON.stringify(d.doc));
  return d.bytes + extraBytes <= max;
}

function drawViewerCount(roomId) {
  let n = 0;
  for (const c of clients.values()) if (c.drawRoomId === roomId) n++;
  return n;
}

// 그리는 사람 전원(옵션으로 발신자 제외)에게 전달.
function broadcastDraw(roomId, payload, exceptId) {
  for (const c of clients.values()) {
    if (c.drawRoomId !== roomId) continue;
    if (exceptId && c.id === exceptId) continue;
    send(c, payload);
  }
}

function leaveDraw(client) {
  const roomId = client.drawRoomId;
  if (!roomId) return;
  client.drawRoomId = "";
  if (client.userId && client.drawJoinedAt) addStat(roomId, client.userId, client.name, "viewMs", Date.now() - client.drawJoinedAt);
  client.drawJoinedAt = 0;
  const d = drawDocs.get(roomId);
  if (d && d.cursors.delete(client.id)) {
    broadcastDraw(roomId, { type: "draw:cursor-leave", roomId, clientId: client.id });
  }
  if (drawViewerCount(roomId) === 0) {
    flushDrawPersist(roomId);
    drawDocs.delete(roomId); // 아무도 안 보면 메모리에서 내림(다음 open 시 파일에서 재적재)
  }
}

function drawNum(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function drawClampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanDrawColor(value) {
  const s = String(value || "").slice(0, 32);
  if (/^#[0-9a-fA-F]{3,8}$/.test(s) || /^rgba?\([\d.,\s]+\)$/.test(s)) return s;
  return "#000000";
}

// 신뢰할 수 없는 stroke를 정규화. 실패하면 null.
function sanitizeStroke(raw, authorId) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").slice(0, 64);
  if (!id) return null;
  if (raw.tool === "image") {
    const src = String(raw.src || "");
    if (!src.startsWith("data:image/") || src.length > 6000000) return null;
    return {
      id, tool: "image", by: authorId, src,
      x: drawNum(raw.x, 0), y: drawNum(raw.y, 0),
      w: Math.max(1, drawNum(raw.w, 100)), h: Math.max(1, drawNum(raw.h, 100)),
    };
  }
  const tool = raw.tool === "eraser" ? "eraser" : "pen";
  const src = Array.isArray(raw.points) ? raw.points.slice(0, 8000) : [];
  const points = [];
  for (const p of src) {
    if (!Array.isArray(p)) continue;
    points.push([drawNum(p[0], 0), drawNum(p[1], 0)]);
  }
  if (!points.length) return null;
  return {
    id, tool, by: authorId,
    color: cleanDrawColor(raw.color),
    size: drawClampNum(raw.size, 1, 300, 4),
    points,
  };
}

function findDrawLayer(doc, layerId) {
  return doc.layers.find((l) => l.id === String(layerId || ""));
}

const DRAW_WRITE_TYPES = new Set([
  "draw:stroke", "draw:undo", "draw:clear", "draw:resize",
  "draw:layer-add", "draw:layer-remove", "draw:layer-update", "draw:layer-reorder",
  "draw:layer-replace",
]);

function handleDrawMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("draw:")) return false;
  if (!client.userId) {
    send(client, { type: "draw-error", message: "로그인이 필요합니다." });
    return true;
  }

  // 읽기 전용 그림판이면 대표자가 아닌 사람의 쓰기 동작을 막는다(열람/상태 수신은 허용).
  if (DRAW_WRITE_TYPES.has(message.type)) {
    const ctx = resolveDrawRoom(client, message.roomId);
    if (!ctx) return true;
    if (!isRoomWritable(ctx, client)) {
      send(client, { type: "draw-error", message: "읽기 전용 그림판입니다. 대표자만 그릴 수 있습니다." });
      return true;
    }
  }

  switch (message.type) {
    case "draw:open": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const wasViewing = client.drawRoomId === ctx.room.id;
      client.drawRoomId = ctx.room.id;
      client.drawJoinedAt = Date.now();
      const d = getDrawDoc(ctx.room.id);
      const cursors = [...d.cursors.values()].filter((cur) => cur.clientId !== client.id);
      send(client, { type: "draw:state", roomId: ctx.room.id, doc: d.doc, cursors });
      // 재접속/재열기 도배를 막기 위해 30초 스로틀. 이미 보던 방을 다시 열면 기록 안 함.
      if (!wasViewing && logThrottleOk(`draw-join:${ctx.room.id}:${client.userId}`, 30000)) {
        logChannelEvent(ctx.channel.id, client, "draw-join", { roomName: ctx.room.name });
      }
      if (!wasViewing) broadcastPresence(); // 이 방을 보고 있다고 다른 사람에게 알림
      return true;
    }
    case "draw:close": {
      leaveDraw(client);
      broadcastPresence();
      return true;
    }
    case "draw:stroke": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      const layer = findDrawLayer(d.doc, message.layerId);
      if (!layer) return true;
      const stroke = sanitizeStroke(message.stroke, client.userId);
      if (!stroke) return true;
      const strokeBytes = Buffer.byteLength(JSON.stringify(stroke));
      if (!drawDocFits(d, strokeBytes)) {
        send(client, { type: "draw-error", message: "그림 용량이 가득 찼습니다. 지우거나 큰 이미지를 줄여 주세요." });
        send(client, { type: "draw:remove", roomId: ctx.room.id, strokeId: stroke.id }); // 내 화면에만 그려진 획을 걷어 낸다
        return true;
      }
      d.bytes += strokeBytes + 1; // 배열 쉼표
      layer.strokes.push(stroke);
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:stroke", roomId: ctx.room.id, layerId: layer.id, stroke }, client.id);
      return true;
    }
    case "draw:undo": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      const strokeId = String(message.strokeId || "");
      for (const layer of d.doc.layers) {
        const idx = layer.strokes.findIndex((s) => s.id === strokeId && s.by === client.userId);
        if (idx >= 0) {
          layer.strokes.splice(idx, 1);
          scheduleDrawPersist(ctx.room.id);
          broadcastDraw(ctx.room.id, { type: "draw:remove", roomId: ctx.room.id, strokeId });
          break;
        }
      }
      return true;
    }
    case "draw:clear": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      const layerId = String(message.layerId || "");
      if (layerId === "*") {
        for (const layer of d.doc.layers) layer.strokes = [];
      } else {
        const layer = findDrawLayer(d.doc, layerId);
        if (!layer) return true;
        layer.strokes = [];
      }
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:clear", roomId: ctx.room.id, layerId }, client.id);
      return true;
    }
    case "draw:resize": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      d.doc.width = drawClampNum(message.width, 200, 4000, d.doc.width);
      d.doc.height = drawClampNum(message.height, 200, 4000, d.doc.height);
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:resize", roomId: ctx.room.id, width: d.doc.width, height: d.doc.height }, client.id);
      return true;
    }
    case "draw:layer-add": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      if (d.doc.layers.length >= 20) { send(client, { type: "draw-error", message: "레이어는 최대 20개입니다." }); return true; }
      const raw = message.layer || {};
      const id = String(raw.id || "").slice(0, 32) || `L${Date.now().toString(36)}`;
      if (findDrawLayer(d.doc, id)) return true;
      const layer = { id, name: String(raw.name || `레이어 ${d.doc.layers.length + 1}`).slice(0, 40), visible: true, strokes: [] };
      d.doc.layers.push(layer);
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:layer-add", roomId: ctx.room.id, layer }, client.id);
      return true;
    }
    case "draw:layer-remove": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      if (d.doc.layers.length <= 1) { send(client, { type: "draw-error", message: "최소 한 개의 레이어가 필요합니다." }); return true; }
      const layerId = String(message.layerId || "");
      const before = d.doc.layers.length;
      d.doc.layers = d.doc.layers.filter((l) => l.id !== layerId);
      if (d.doc.layers.length === before) return true;
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:layer-remove", roomId: ctx.room.id, layerId }, client.id);
      return true;
    }
    case "draw:layer-update": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      const layer = findDrawLayer(d.doc, message.layerId);
      if (!layer) return true;
      if (typeof message.visible === "boolean") layer.visible = message.visible;
      if (typeof message.locked === "boolean") layer.locked = message.locked;
      if (typeof message.name === "string") layer.name = message.name.slice(0, 40) || layer.name;
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:layer-update", roomId: ctx.room.id, layerId: layer.id, visible: layer.visible, locked: layer.locked, name: layer.name }, client.id);
      return true;
    }
    case "draw:layer-replace": {
      // 레이어의 모든 획을 통째로 교체(이동/크기 변형 확정용). 신뢰할 수 없는 획을 정규화한다.
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      const layer = findDrawLayer(d.doc, message.layerId);
      if (!layer) return true;
      const src = Array.isArray(message.strokes) ? message.strokes.slice(0, 20000) : [];
      const cleaned = [];
      for (const raw of src) {
        const s = sanitizeStroke(raw, raw && raw.by ? String(raw.by).slice(0, 64) : client.userId);
        if (s) cleaned.push(s);
      }
      const prev = layer.strokes;
      layer.strokes = cleaned;
      d.bytes = 0; // 통째로 바뀌었으니 다시 잰다
      // 이미 여유분 근처인 그림이라도 레이어가 커지지 않는 이동·변형·지우기는 허용한다
      if (!drawDocFits(d, 0) && Buffer.byteLength(JSON.stringify(cleaned)) > Buffer.byteLength(JSON.stringify(prev))) {
        layer.strokes = prev;
        d.bytes = 0;
        send(client, { type: "draw-error", message: "그림 용량이 가득 차 변경하지 못했습니다." });
        send(client, { type: "draw:layer-replace", roomId: ctx.room.id, layerId: layer.id, strokes: prev }); // 내 화면을 서버 상태로 되돌린다
        return true;
      }
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:layer-replace", roomId: ctx.room.id, layerId: layer.id, strokes: cleaned }, client.id);
      return true;
    }
    case "draw:layer-reorder": {
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getDrawDoc(ctx.room.id);
      const order = Array.isArray(message.order) ? message.order.map(String) : [];
      const map = new Map(d.doc.layers.map((l) => [l.id, l]));
      const reordered = [];
      for (const id of order) if (map.has(id)) { reordered.push(map.get(id)); map.delete(id); }
      for (const l of map.values()) reordered.push(l); // 누락된 레이어는 뒤에 유지
      if (reordered.length !== d.doc.layers.length) return true;
      d.doc.layers = reordered;
      scheduleDrawPersist(ctx.room.id);
      broadcastDraw(ctx.room.id, { type: "draw:layer-reorder", roomId: ctx.room.id, order: d.doc.layers.map((l) => l.id) }, client.id);
      return true;
    }
    case "draw:cursor": {
      // 실시간 커서/그리는 위치 공유(비영속). 발신자를 제외한 열람자에게 그대로 릴레이한다.
      const ctx = resolveDrawRoom(client, message.roomId);
      if (!ctx) return true;
      if (client.drawRoomId !== ctx.room.id) return true; // 열람 중일 때만
      const d = getDrawDoc(ctx.room.id);
      const cur = {
        clientId: client.id,
        name: client.name || "게스트",
        x: drawNum(message.x, 0),
        y: drawNum(message.y, 0),
        tool: String(message.tool || "pen").slice(0, 12),
        color: cleanDrawColor(message.color),
        size: drawClampNum(message.size, 1, 300, 4),
        drawing: Boolean(message.drawing),
        active: message.active !== false,
      };
      d.cursors.set(client.id, cur);
      broadcastDraw(ctx.room.id, { type: "draw:cursor", roomId: ctx.room.id, ...cur }, client.id);
      return true;
    }
    case "draw:cursor-leave": {
      const roomId = client.drawRoomId;
      if (!roomId) return true;
      const d = drawDocs.get(roomId);
      if (d && d.cursors.delete(client.id)) {
        broadcastDraw(roomId, { type: "draw:cursor-leave", roomId, clientId: client.id }, client.id);
      }
      return true;
    }
    default:
      return false;
  }
}

function resolveDrawRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "draw") {
    send(client, { type: "draw-error", message: "그림판을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "draw-error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "draw-error", message: "이 방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}
