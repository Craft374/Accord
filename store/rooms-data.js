// ===== 방 데이터 (채팅 메시지 · 파일 업로드 · 화이트보드 · 메모·그림·로그·통계 저장) =====
module.exports = { loadUploadOwners, isSafeRoomId, messagesFile, getMessages, addMessage, deleteRoomMessages, editMessage, deleteMessage, sanitizeUploadName, saveUpload, getUploadPath, isUploadOwner, deleteUpload, deleteUploadsFromFiles, memoFile, getMemo, saveMemo, deleteRoomMemo, drawFile, clampSize, defaultDrawDoc, normalizeDrawDoc, getDraw, saveDraw, cleanTableNumber, cleanTableEnd, cleanTableItem, getTable, saveTable, deleteRoomTable, deleteRoomDraw, logFile, getChannelLog, appendChannelLog, deleteChannelLog, statsFile, getRoomStats, saveRoomStats, deleteRoomStats };
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DRAW_DIR, DRAW_MAX_BYTES, DRAW_MAX_SIZE, DRAW_MIN_SIZE, LOG_DIR, MAX_LOG_PER_CHANNEL, MAX_MESSAGES_PER_ROOM, MEMO_DIR, MEMO_MAX_LEN, MESSAGES_DIR, STATS_DIR, TABLE_DIR, TABLE_NOTE_TEXT_MAX, UPLOADS_DIR, UPLOAD_OWNERS_FILE, readJson, writeJsonAtomic } = require("./base");

let uploadOwners = {}; // 파일명 -> 올린 userId

function loadUploadOwners() {
  uploadOwners = readJson(UPLOAD_OWNERS_FILE, {});
  if (!uploadOwners || typeof uploadOwners !== "object") uploadOwners = {};
}

// ===== 채팅 메시지 =====
// 방 단위로 server-data/messages/<roomId>.json 에 저장한다(방마다 파일 1개).
function isSafeRoomId(roomId) {
  return /^[a-f0-9]{4,64}$/.test(String(roomId || ""));
}

function messagesFile(roomId) {
  return path.join(MESSAGES_DIR, `${roomId}.json`);
}

function getMessages(roomId, limit = MAX_MESSAGES_PER_ROOM) {
  if (!isSafeRoomId(roomId)) return [];
  const list = readJson(messagesFile(roomId), []);
  if (!Array.isArray(list)) return [];
  return limit && list.length > limit ? list.slice(-limit) : list;
}

function addMessage(roomId, message) {
  if (!isSafeRoomId(roomId)) return { error: "잘못된 방입니다." };
  fs.mkdirSync(MESSAGES_DIR, { recursive: true });
  const list = readJson(messagesFile(roomId), []);
  const messages = Array.isArray(list) ? list : [];
  messages.push(message);
  if (messages.length > MAX_MESSAGES_PER_ROOM) {
    messages.splice(0, messages.length - MAX_MESSAGES_PER_ROOM);
  }
  writeJsonAtomic(messagesFile(roomId), messages);
  return { message };
}

function deleteRoomMessages(roomId) {
  if (!isSafeRoomId(roomId)) return;
  // 방 삭제 시 이 방 메시지들이 참조하던 첨부 파일도 저장소에서 정리한다.
  const list = readJson(messagesFile(roomId), []);
  if (Array.isArray(list)) for (const m of list) deleteUploadsFromFiles(m && m.files);
  try {
    fs.unlinkSync(messagesFile(roomId));
  } catch {
    /* 파일 없으면 무시 */
  }
}

// 본인 메시지의 텍스트를 수정한다. { message } 또는 { error }.
function editMessage(roomId, msgId, userId, text, mentions = []) {
  if (!isSafeRoomId(roomId)) return { error: "잘못된 방입니다." };
  const list = readJson(messagesFile(roomId), []);
  if (!Array.isArray(list)) return { error: "메시지를 찾을 수 없습니다." };
  const msg = list.find((m) => m.id === msgId);
  if (!msg) return { error: "메시지를 찾을 수 없습니다." };
  if (msg.userId !== userId) return { error: "본인 메시지만 수정할 수 있습니다." };
  msg.text = text;
  msg.mentions = Array.isArray(mentions) ? mentions.slice(0, 50) : [];
  msg.editedAt = Date.now();
  writeJsonAtomic(messagesFile(roomId), list);
  return { message: msg };
}

// 메시지 하나를 삭제한다. 삭제된 메시지를 돌려주고, 없으면 null.
function deleteMessage(roomId, msgId) {
  if (!isSafeRoomId(roomId)) return null;
  const list = readJson(messagesFile(roomId), []);
  if (!Array.isArray(list)) return null;
  const idx = list.findIndex((m) => m.id === msgId);
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  writeJsonAtomic(messagesFile(roomId), list);
  deleteUploadsFromFiles(removed.files); // 첨부 파일도 서버 저장소에서 정리
  return removed;
}

// ===== 파일 업로드 =====
function sanitizeUploadName(name) {
  let base = String(name || "file").split(/[/\\]/).pop() || "file";
  base = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^_+/, "");
  if (base.length > 60) {
    const dot = base.lastIndexOf(".");
    const ext = dot > 0 ? base.slice(dot) : "";
    base = base.slice(0, Math.max(1, 60 - ext.length)) + ext;
  }
  return base || "file";
}

function saveUpload({ buffer, name, mime, ownerId }) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const id = crypto.randomBytes(12).toString("hex"); // 24 hex chars
  const safe = sanitizeUploadName(name);
  const fileName = `${id}_${safe}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buffer);
  if (ownerId) {
    uploadOwners[fileName] = ownerId;
    writeJsonAtomic(UPLOAD_OWNERS_FILE, uploadOwners);
  }
  return {
    id,
    fileName,
    name: String(name || safe).slice(0, 200),
    size: buffer.length,
    mime: String(mime || "application/octet-stream").slice(0, 100),
  };
}

// 업로드 파일명을 검증해 안전한 절대경로를 돌려준다(경로 탈출 차단).
function getUploadPath(fileName) {
  const name = String(fileName || "");
  if (!/^[a-f0-9]{24}_[A-Za-z0-9._-]+$/.test(name)) return null;
  const filePath = path.normalize(path.join(UPLOADS_DIR, name));
  const rel = path.relative(UPLOADS_DIR, filePath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return filePath;
}

// 이 사용자가 직접 올린 업로드인지. 첨부(채팅·AI·이모지·글꼴)는 본인 파일만 받는다 —
// 남의 파일 URL 을 첨부했다가 지워서 원본 파일을 삭제시키는 것을 막는다(삭제 시 첨부 파일도 지우므로).
function isUploadOwner(url, userId) {
  const name = String(url || "").replace(/^\/uploads\//, "");
  return Boolean(userId) && Object.hasOwn(uploadOwners, name) && uploadOwners[name] === userId;
}

// 업로드 파일 삭제(용량 확보). /uploads/<파일명> URL 을 받아 실제 파일을 지운다.
// 우리 업로드 엔드포인트가 발급한 경로만 지우고, 없는 파일은 조용히 무시한다.
function deleteUpload(url) {
  const raw = String(url || "");
  if (!raw.startsWith("/uploads/")) return false;
  const fileName = raw.slice("/uploads/".length);
  const filePath = getUploadPath(fileName);
  if (!filePath) return false;
  if (Object.hasOwn(uploadOwners, fileName)) {
    delete uploadOwners[fileName];
    writeJsonAtomic(UPLOAD_OWNERS_FILE, uploadOwners);
  }
  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false; // 이미 없으면 무시
  }
}

// 여러 첨부를 한 번에 정리(메시지/방 삭제 시). files: [{ url }] 배열.
function deleteUploadsFromFiles(files) {
  if (!Array.isArray(files)) return;
  for (const f of files) if (f && f.url) deleteUpload(f.url);
}

// ===== 공동 메모장 =====
// 방 단위 공유 마크다운 텍스트. server-data/memo/<roomId>.json 에 저장.
function memoFile(roomId) {
  return path.join(MEMO_DIR, `${roomId}.json`);
}

function getMemo(roomId) {
  if (!isSafeRoomId(roomId)) return { text: "", font: "", rev: 0, updatedBy: "", updatedAt: 0 };
  const memo = readJson(memoFile(roomId), null);
  if (!memo || typeof memo !== "object") return { text: "", font: "", rev: 0, updatedBy: "", updatedAt: 0 };
  return {
    text: String(memo.text || ""),
    font: String(memo.font || ""),
    rev: Number(memo.rev) || 0,
    updatedBy: String(memo.updatedBy || ""),
    updatedAt: Number(memo.updatedAt) || 0,
  };
}

// font 를 넘기지 않으면(undefined) 기존 값 유지 — 텍스트만 저장하는 호출과 글꼴 저장을 겸한다.
function saveMemo(roomId, text, userId, font) {
  if (!isSafeRoomId(roomId)) return { error: "잘못된 방입니다." };
  fs.mkdirSync(MEMO_DIR, { recursive: true });
  const current = getMemo(roomId);
  const memo = {
    text: String(text || "").slice(0, MEMO_MAX_LEN),
    font: font !== undefined ? String(font || "").slice(0, 32) : current.font,
    rev: current.rev + 1,
    updatedBy: String(userId || ""),
    updatedAt: Date.now(),
  };
  writeJsonAtomic(memoFile(roomId), memo);
  return { memo };
}

function deleteRoomMemo(roomId) {
  if (!isSafeRoomId(roomId)) return;
  try {
    fs.unlinkSync(memoFile(roomId));
  } catch {
    /* 파일 없으면 무시 */
  }
}

// ===== 공동 그림판 =====
// 방 단위 공유 캔버스. server-data/draw/<roomId>.json 에 레이어별 stroke를 저장.
function drawFile(roomId) {
  return path.join(DRAW_DIR, `${roomId}.json`);
}

function clampSize(value, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(DRAW_MIN_SIZE, Math.min(DRAW_MAX_SIZE, n));
}

function defaultDrawDoc() {
  return {
    width: 900,
    height: 600,
    layers: [{ id: "L1", name: "레이어 1", visible: true, locked: false, strokes: [] }],
    seq: 1,
  };
}

// 저장/로딩 시 문서 형태를 검증·정규화한다(레거시/손상 파일 방어).
function normalizeDrawDoc(raw) {
  if (!raw || typeof raw !== "object") return defaultDrawDoc();
  const doc = defaultDrawDoc();
  doc.width = clampSize(raw.width, 900);
  doc.height = clampSize(raw.height, 600);
  doc.seq = Number(raw.seq) || 1;
  if (Array.isArray(raw.layers) && raw.layers.length) {
    doc.layers = raw.layers.slice(0, 20).map((layer, i) => ({
      id: String(layer && layer.id ? layer.id : `L${i + 1}`).slice(0, 32),
      name: String(layer && layer.name ? layer.name : `레이어 ${i + 1}`).slice(0, 40),
      visible: layer && layer.visible === false ? false : true,
      locked: layer && layer.locked === true ? true : false,
      strokes: Array.isArray(layer && layer.strokes) ? layer.strokes : [],
    }));
  }
  return doc;
}

function getDraw(roomId) {
  if (!isSafeRoomId(roomId)) return defaultDrawDoc();
  const raw = readJson(drawFile(roomId), null);
  if (!raw) return defaultDrawDoc();
  return normalizeDrawDoc(raw);
}

// 반환: { ok } 또는 { error }. 용량 초과 시 저장하지 않는다(호출측이 롤백 판단).
function saveDraw(roomId, doc) {
  if (!isSafeRoomId(roomId)) return { error: "잘못된 방입니다." };
  const normalized = normalizeDrawDoc(doc);
  const serialized = JSON.stringify(normalized);
  if (Buffer.byteLength(serialized, "utf8") > DRAW_MAX_BYTES) {
    return { error: "그림 용량이 너무 큽니다." };
  }
  fs.mkdirSync(DRAW_DIR, { recursive: true });
  writeJsonAtomic(drawFile(roomId), normalized);
  return { ok: true };
}

// ===== 화이트보드 방 (내부 타입은 예전 이름 "table" 그대로) =====
// 파일 카드·메모지·화살표를 무한 캔버스에 올려 두고 같이 보는 공유 작업대. 파일 본문은 /uploads 에 있고 여기엔 배치 정보만 둔다.
const TABLE_WORLD = 50000; // 좌표는 원점(가운데) 기준 ±TABLE_WORLD
const TABLE_ITEM_MIN = 80;
const TABLE_ITEM_MAX = 6000;
const TABLE_NOTE_COLORS = 5;
const tableFile = (roomId) => path.join(TABLE_DIR, `${roomId}.json`);

function cleanTableNumber(value, min, max, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

// 화살표 끝점: 카드 연결점에 붙으면 { id, a }(a = 0~7, 꼭짓점·변 가운데), 카드 가장자리 자동이면 { id }, 허공이면 { x, y }.
function cleanTableEnd(raw, fallback) {
  if (!raw || typeof raw !== "object") return fallback;
  if (typeof raw.id === "string" && /^[a-f0-9]{12}$/.test(raw.id)) {
    return Number.isInteger(raw.a) && raw.a >= 0 && raw.a < 8 ? { id: raw.id, a: raw.a } : { id: raw.id };
  }
  return { x: cleanTableNumber(raw.x, -TABLE_WORLD, TABLE_WORLD, 0), y: cleanTableNumber(raw.y, -TABLE_WORLD, TABLE_WORLD, 0) };
}

// 위치·크기·페이지·메모 내용을 안전한 범위로 맞춘다. 신뢰 경계라 저장·수신 값 모두 여기를 거친다.
// id·kind·url·name 은 item 쪽 값만 쓴다(수신 값으로 못 바꾼다).
function cleanTableItem(item, raw) {
  if (item.kind === "arrow") {
    const next = { ...item, from: cleanTableEnd(raw.from, item.from), to: cleanTableEnd(raw.to, item.to) };
    // 휜 화살표: 곡선 가운데가 두 끝을 이은 직선 가운데에서 비켜난 거리. null 이면 곧게 편다.
    if (raw.bend === null) delete next.bend;
    else if (raw.bend && typeof raw.bend === "object") {
      next.bend = { x: cleanTableNumber(raw.bend.x, -TABLE_WORLD, TABLE_WORLD, 0), y: cleanTableNumber(raw.bend.y, -TABLE_WORLD, TABLE_WORLD, 0) };
    }
    return next;
  }
  const next = {
    ...item,
    w: cleanTableNumber(raw.w, TABLE_ITEM_MIN, TABLE_ITEM_MAX, item.w),
    h: cleanTableNumber(raw.h, TABLE_ITEM_MIN, TABLE_ITEM_MAX, item.h),
    x: cleanTableNumber(raw.x, -TABLE_WORLD, TABLE_WORLD, item.x),
    y: cleanTableNumber(raw.y, -TABLE_WORLD, TABLE_WORLD, item.y),
    page: cleanTableNumber(raw.page, 1, 100000, item.page),
  };
  if (item.kind === "note") {
    // 줄바꿈은 \n 으로만 — textarea 값과 글자 수가 같아야 OT 위치가 맞는다(윈도 붙여넣기는 \r\n).
    next.text = (typeof raw.text === "string" ? raw.text : String(item.text || "")).replace(/\r\n?/g, "\n").slice(0, TABLE_NOTE_TEXT_MAX);
    next.color = cleanTableNumber(raw.color, 0, TABLE_NOTE_COLORS - 1, item.color || 0);
    next.size = cleanTableNumber(raw.size, 10, 96, item.size || 16);
  }
  return next;
}

function getTable(roomId) {
  const empty = { items: [], seq: 0 };
  if (!isSafeRoomId(roomId)) return empty;
  const raw = readJson(tableFile(roomId), null);
  if (!raw || !Array.isArray(raw.items)) return empty;
  return { items: raw.items, seq: Number(raw.seq) || 0 };
}

function saveTable(roomId, doc) {
  if (!isSafeRoomId(roomId)) return;
  fs.mkdirSync(TABLE_DIR, { recursive: true });
  writeJsonAtomic(tableFile(roomId), doc);
}

// ponytail: 카드를 지워도 /uploads 의 파일은 남는다(채팅 첨부와 같은 수준). 용량이 문제 되면 참조 집계로 정리할 것.
function deleteRoomTable(roomId) {
  if (!isSafeRoomId(roomId)) return;
  try {
    fs.unlinkSync(tableFile(roomId));
  } catch {
    /* 파일 없으면 무시 */
  }
}

function deleteRoomDraw(roomId) {
  if (!isSafeRoomId(roomId)) return;
  try {
    fs.unlinkSync(drawFile(roomId));
  } catch {
    /* 파일 없으면 무시 */
  }
}

// ===== 전역 로그 =====
// 채널 단위 이벤트 타임라인. 방이 아니라 채널에 종속되므로(로그방 여러 개여도 같은 피드),
// server-data/log/<channelId>.json 에 저장한다. isSafeRoomId 는 id 형식 검사라 채널에도 재사용.
function logFile(channelId) {
  return path.join(LOG_DIR, `${channelId}.json`);
}

function getChannelLog(channelId, limit = MAX_LOG_PER_CHANNEL) {
  if (!isSafeRoomId(channelId)) return [];
  const list = readJson(logFile(channelId), []);
  if (!Array.isArray(list)) return [];
  return limit && list.length > limit ? list.slice(-limit) : list;
}

function appendChannelLog(channelId, entry) {
  if (!isSafeRoomId(channelId)) return { error: "잘못된 채널입니다." };
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const list = readJson(logFile(channelId), []);
  const logs = Array.isArray(list) ? list : [];
  logs.push(entry);
  if (logs.length > MAX_LOG_PER_CHANNEL) {
    logs.splice(0, logs.length - MAX_LOG_PER_CHANNEL);
  }
  writeJsonAtomic(logFile(channelId), logs);
  return { entry };
}

function deleteChannelLog(channelId) {
  if (!isSafeRoomId(channelId)) return;
  try {
    fs.unlinkSync(logFile(channelId));
  } catch {
    /* 파일 없으면 무시 */
  }
}

// ===== 방 통계 =====
// 방 단위 누적 통계. server-data/stats/<roomId>.json 에 { totalMs, users:{ userId:{ name, ...counters } } } 로 저장.
function statsFile(roomId) {
  return path.join(STATS_DIR, `${roomId}.json`);
}

function getRoomStats(roomId) {
  if (!isSafeRoomId(roomId)) return { totalMs: 0, users: {} };
  const raw = readJson(statsFile(roomId), null);
  if (!raw || typeof raw !== "object") return { totalMs: 0, users: {} };
  return {
    totalMs: Number(raw.totalMs) || 0,
    users: raw.users && typeof raw.users === "object" ? raw.users : {},
  };
}

function saveRoomStats(roomId, stats) {
  if (!isSafeRoomId(roomId)) return;
  fs.mkdirSync(STATS_DIR, { recursive: true });
  writeJsonAtomic(statsFile(roomId), stats);
}

function deleteRoomStats(roomId) {
  if (!isSafeRoomId(roomId)) return;
  try {
    fs.unlinkSync(statsFile(roomId));
  } catch {
    /* 파일 없으면 무시 */
  }
}
