// ===== 방 통계 =====
module.exports = { getRoomStatsMut, safePersist, scheduleStatsPersist, addStat, setMediaOn, memoOpDelta, roomStatsSnapshot, finalizeMediaStats };
const store = require("../data-store");
const { clients, rooms, statsCache } = require("./state");

// memoDocs/drawDocs와 같은 패턴: roomId -> { totalMs, users, saveTimer } 메모리 캐시 + 디바운스 저장.
const STATS_PERSIST_DEBOUNCE = 2000;

function getRoomStatsMut(roomId) {
  let s = statsCache.get(roomId);
  if (!s) {
    const saved = store.getRoomStats(roomId);
    s = { totalMs: saved.totalMs, users: saved.users, saveTimer: 0 };
    statsCache.set(roomId, s);
  }
  return s;
}

// 저장 실패(디스크 가득 참·권한 등)는 기록만 하고 넘어간다. 타이머·연결 종료 콜백에서 예외가 새면 프로세스가 죽는다.
function safePersist(label, fn) {
  try {
    return fn();
  } catch (error) {
    console.error(`[${new Date().toISOString()}] 저장 실패(${label}): ${error?.message || error}`);
    return { error: "저장하지 못했습니다." };
  }
}

function scheduleStatsPersist(roomId) {
  const s = statsCache.get(roomId);
  if (!s) return;
  if (s.saveTimer) clearTimeout(s.saveTimer);
  s.saveTimer = setTimeout(() => {
    s.saveTimer = 0;
    safePersist("통계", () => store.saveRoomStats(roomId, { totalMs: s.totalMs, users: s.users }));
  }, STATS_PERSIST_DEBOUNCE);
}

// 유저 하나의 누적 카운터(key)에 amount를 더한다. 표시 이름은 매번 최신으로 갱신.
function addStat(roomId, userId, name, key, amount) {
  if (!roomId || !userId || !amount) return;
  const s = getRoomStatsMut(roomId);
  if (!s.users[userId]) s.users[userId] = { name };
  else s.users[userId].name = name;
  s.users[userId][key] = (s.users[userId][key] || 0) + amount;
  scheduleStatsPersist(roomId);
}

// 마이크/화면/소리공유 on 구간을 열고 닫는다. kind: "mic" | "screen" | "sound".
function setMediaOn(client, kind, on) {
  if (!client.userId || !client.roomId) return;
  const since = client.mediaOn[kind] || 0;
  if (on) {
    if (!since) client.mediaOn[kind] = Date.now();
    return;
  }
  if (since) {
    addStat(client.roomId, client.userId, client.name, `${kind}OnMs`, Date.now() - since);
    client.mediaOn[kind] = 0;
  }
}

// OT 연산(문자열=삽입, 음수=삭제, 양수=유지)에서 입력한 글자수·지운 글자수·입력한 줄수를 셈한다.
function memoOpDelta(o) {
  let charsTyped = 0, charsDeleted = 0, linesTyped = 0;
  for (const comp of o) {
    if (typeof comp === "string") { charsTyped += comp.length; linesTyped += (comp.match(/\n/g) || []).length; }
    else if (comp < 0) charsDeleted += -comp;
  }
  return { charsTyped, charsDeleted, linesTyped };
}

// 방 종류별로 "지금 이 방을 보고 있는지" 판정할 client 필드와, 그 시작 시각 필드.
const STATS_LIVE_FIELDS = {
  voice: { roomField: "roomId", sinceField: "roomJoinedAt", key: "joinMs" },
  chat: { roomField: "chatRoomId", sinceField: "chatJoinedAt", key: "viewMs" },
  memo: { key: "viewMs" }, // 메모는 분할보기로 동시에 여러 방을 볼 수 있어 client.memoRooms 로 판정한다
  draw: { roomField: "drawRoomId", sinceField: "drawJoinedAt", key: "viewMs" },
  table: { roomField: "tableRoomId", sinceField: "tableJoinedAt", key: "viewMs" },
};

// 조회 시점 기준 스냅샷. 아직 안 닫힌 구간(접속 중인 시간, 켜져 있는 마이크·화면·소리공유 시간,
// 진행 중인 통화의 전체 시간)을 더해 돌려준다 — 통계 창을 열어둔 채로 숫자가 실시간으로 올라가게.
// statsCache 는 절대 건드리지 않는다. 폴링할 때마다 누적되면 값이 몇 배로 부풀기 때문.
function roomStatsSnapshot(roomId, roomType) {
  const s = getRoomStatsMut(roomId);
  const now = Date.now();
  const users = new Map(Object.entries(s.users).map(([userId, u]) => [userId, { userId, ...u }]));
  const bump = (client, key, amount) => {
    if (!amount) return;
    let u = users.get(client.userId);
    if (!u) { u = { userId: client.userId }; users.set(client.userId, u); }
    u.name = client.name;
    u[key] = (u[key] || 0) + amount;
  };

  const live = STATS_LIVE_FIELDS[roomType];
  if (live) {
    for (const c of clients.values()) {
      if (!c.userId) continue;
      const since = roomType === "memo" ? c.memoRooms.get(roomId) : (c[live.roomField] === roomId ? c[live.sinceField] : undefined);
      if (since === undefined) continue;
      if (since) bump(c, live.key, now - since);
      if (roomType !== "voice") continue;
      for (const [kind, since] of Object.entries(c.mediaOn)) {
        if (since) bump(c, `${kind}OnMs`, now - since);
      }
    }
  }

  const room = rooms.get(roomId);
  const totalMs = s.totalMs + (room ? now - (room.startedAt || now) : 0);
  return { totalMs, users: [...users.values()] };
}

// 통화방을 나갈 때 열려 있던 마이크/화면/소리공유 구간을 전부 마감한다.
function finalizeMediaStats(client, roomId) {
  for (const kind of Object.keys(client.mediaOn)) {
    const since = client.mediaOn[kind];
    if (!since) continue;
    addStat(roomId, client.userId, client.name, `${kind}OnMs`, Date.now() - since);
    client.mediaOn[kind] = 0;
  }
}
