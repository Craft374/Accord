// ===== 다이렉트 메시지(1:1 DM) 저장 =====
module.exports = { loadDmThreads, dmConvId, isSafeConvId, dmFile, persistDmThreads, getDmMessages, addDmMessage, markDmRead, listDmThreads, deleteDmMessage };
const fs = require("node:fs");
const path = require("node:path");
const { DM_DIR, DM_INDEX_FILE, MAX_DM_PER_THREAD, readJson, writeJsonAtomic } = require("./base");

let dmThreads = []; // [{ id, users:[a,b], lastAt, lastText, lastFrom, unread:{userId:n}, reads:{userId:at} }]

function loadDmThreads() {
  const dm = readJson(DM_INDEX_FILE, []);
  dmThreads = Array.isArray(dm) ? dm : [];
}

// ===== 다이렉트 메시지(1:1 DM) =====
// 대화 id 는 두 userId 를 정렬해 결합한다(항상 동일). 메시지는 대화별 파일에, 스레드 목록은 인덱스에.
function dmConvId(a, b) {
  const x = String(a || ""), y = String(b || "");
  return x < y ? `${x}_${y}` : `${y}_${x}`;
}

function isSafeConvId(id) {
  return /^[a-f0-9]{16}_[a-f0-9]{16}$/.test(String(id || ""));
}

function dmFile(convId) {
  return path.join(DM_DIR, `${convId}.json`);
}

function persistDmThreads() {
  writeJsonAtomic(DM_INDEX_FILE, dmThreads);
}

function getDmMessages(userA, userB, limit = 300) {
  const convId = dmConvId(userA, userB);
  if (!isSafeConvId(convId)) return [];
  const list = readJson(dmFile(convId), []);
  if (!Array.isArray(list)) return [];
  return limit && list.length > limit ? list.slice(-limit) : list;
}

function addDmMessage(userA, userB, message) {
  const convId = dmConvId(userA, userB);
  if (!isSafeConvId(convId)) return { error: "잘못된 대화입니다." };
  fs.mkdirSync(DM_DIR, { recursive: true });
  const list = readJson(dmFile(convId), []);
  const msgs = Array.isArray(list) ? list : [];
  msgs.push(message);
  if (msgs.length > MAX_DM_PER_THREAD) msgs.splice(0, msgs.length - MAX_DM_PER_THREAD);
  writeJsonAtomic(dmFile(convId), msgs);
  // 스레드 인덱스 upsert(최근 메시지 미리보기 저장)
  let thread = dmThreads.find((t) => t.id === convId);
  if (!thread) {
    thread = { id: convId, users: [String(userA), String(userB)] };
    dmThreads.push(thread);
  }
  thread.lastAt = message.at;
  thread.lastText = message.text ? String(message.text).slice(0, 120) : (message.files && message.files.length ? "[파일]" : "");
  thread.lastFrom = message.userId;
  // 안 읽음은 받는 쪽만 1 늘고, 보낸 쪽은 대화를 다 읽은 것으로 본다.
  const recipient = thread.users.find((u) => u !== String(message.userId)) || "";
  thread.unread = { ...thread.unread, [recipient]: (thread.unread?.[recipient] || 0) + 1, [String(message.userId)]: 0 };
  thread.reads = { ...thread.reads, [String(message.userId)]: message.at };
  persistDmThreads();
  return { message, convId };
}

// userId 가 상대(otherId)와의 대화를 지금까지 다 읽었다고 기록. 바뀐 게 있으면 true.
function markDmRead(userId, otherId, at = Date.now()) {
  const thread = dmThreads.find((t) => t.id === dmConvId(userId, otherId));
  const me = String(userId);
  if (!thread || (!thread.unread?.[me] && (thread.reads?.[me] || 0) >= (thread.lastAt || 0))) return false;
  thread.unread = { ...thread.unread, [me]: 0 };
  thread.reads = { ...thread.reads, [me]: at };
  persistDmThreads();
  return true;
}

// userId 가 참여한 대화 목록(최근 순).
function listDmThreads(userId) {
  return dmThreads
    .filter((t) => Array.isArray(t.users) && t.users.includes(String(userId)))
    .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
}

// 본인 메시지 하나 삭제. 삭제된 메시지 반환, 없으면 null.
function deleteDmMessage(userA, userB, msgId) {
  const convId = dmConvId(userA, userB);
  if (!isSafeConvId(convId)) return null;
  const list = readJson(dmFile(convId), []);
  if (!Array.isArray(list)) return null;
  const idx = list.findIndex((m) => m.id === msgId);
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  writeJsonAtomic(dmFile(convId), list);
  return removed;
}
