// ===== 공동 메모장 (OT 실시간 협업) =====
module.exports = { cleanMemoFont, trimOpHistory, getMemoDoc, normalizeMemoNewlines, commitMemoOp, scheduleMemoPersist, flushMemoPersist, memoViewerCount, leaveMemo, handleMemoMessage, resolveMemoRoom };
const ot = require("../public/ot-text.js");
const store = require("../data-store");
const { MEMO_MAX_OPEN, MEMO_SEARCH_PER_SEC, clients, memoDocs, memoRev, memoSearchWindow } = require("./state");
const { addStat, memoOpDelta, safePersist } = require("./stats");
const { broadcastPresence, send } = require("./clients");
const { isRoomWritable } = require("./chat");
const { logChannelEvent, logThrottleOk } = require("./log");

// 방별 메모 문서를 메모리에 두고 OT로 동시편집을 병합한다. history는 서버 실행 중에만 유지되고
// 텍스트는 디바운스로 파일에 저장된다(서버 재시작 시 파일에서 재적재, rev는 0부터).
const MEMO_PERSIST_DEBOUNCE = 1500;

const MEMO_FONT_KEYS = new Set(["default", "sans", "serif", "round", "hand"]);
// 내장 글꼴 키, 업로드 글꼴 키(custom:<id>), 또는 굵기 변형을 묶은 패밀리 키(custom-family:<slug>[@weight])만 허용.
// 지워진 글꼴이면 클라이언트가 기본 스택으로 자연스럽게 대체하므로 존재 여부까지는 검사하지 않는다.
function cleanMemoFont(font) {
  const f = String(font || "");
  if (MEMO_FONT_KEYS.has(f)) return f;
  if (/^custom:[a-f0-9]{4,32}$/.test(f)) return f;
  if (/^custom-family:[a-z0-9가-힣-]{1,60}(@[0-9]{3})?$/.test(f)) return f;
  return "default";
}

// OT 기록은 늦게 도착한 op 를 맞추는 데만 쓴다. 그대로 두면 큰 삽입·삭제를 반복해 메모리를 채울 수 있어
// 개수·크기(삽입 글자 + 컴포넌트 수)로 앞을 잘라 낸다(잘린 개수만큼 base 가 늘고, 그보다 옛 rev 로 보낸 클라이언트는 전체 상태로 다시 맞춘다).
const OT_HISTORY_MAX_OPS = 500;
const OT_HISTORY_MAX_CHARS = 1000000;
function trimOpHistory(history, maxChars = OT_HISTORY_MAX_CHARS) {
  let chars = 0;
  let keep = 0;
  for (let i = history.length - 1; i >= 0 && keep < OT_HISTORY_MAX_OPS; i--) {
    // 컴포넌트 수도 센다 — [1,1,1,...] 같은 op 로 글자 없이 기록을 부풀리지 못하게
    chars += history[i].length + history[i].reduce((n, c) => n + (typeof c === "string" ? c.length : 0), 0);
    if (chars > maxChars && keep > 0) break;
    keep++;
  }
  const drop = history.length - keep;
  if (drop) history.splice(0, drop);
  return drop;
}


function getMemoDoc(roomId) {
  let d = memoDocs.get(roomId);
  if (!d) {
    const saved = store.getMemo(roomId);
    d = { text: normalizeMemoNewlines(saved.text), font: cleanMemoFont(saved.font), history: [], base: 0, cursors: new Map(), saveTimer: 0 };
    memoDocs.set(roomId, d);
  }
  return d;
}

// CodeMirror 는 \r\n 을 \n 하나로 세므로, 원본에 \r 이 남으면 클라이언트 문서와 길이가 달라져 원격 op 적용이 터진다.
function normalizeMemoNewlines(text) {
  return String(text || "").replace(/\r\n?/g, "\n");
}

// op 를 문서에 적용·기록한다. 저장해 둔 커서도 함께 옮겨, 늦게 들어온 사람이 옛 위치를 받지 않게 한다.
function commitMemoOp(d, op, authorClientId) {
  d.text = ot.apply(d.text, op);
  d.history.push(op);
  d.base += trimOpHistory(d.history);
  for (const cur of d.cursors.values()) {
    const side = cur.clientId === authorClientId ? "right" : "left";
    cur.pos = ot.transformCursor(cur.pos, op, side);
    cur.sel = ot.transformCursor(cur.sel, op, side);
  }
}

function scheduleMemoPersist(roomId, userId) {
  const d = memoDocs.get(roomId);
  if (!d) return;
  if (d.saveTimer) clearTimeout(d.saveTimer);
  d.saveBy = userId;
  d.saveTimer = setTimeout(() => {
    d.saveTimer = 0;
    safePersist("메모", () => store.saveMemo(roomId, d.text, userId, d.font));
  }, MEMO_PERSIST_DEBOUNCE);
}

function flushMemoPersist(roomId, userId) {
  const d = memoDocs.get(roomId);
  if (!d) return;
  if (d.saveTimer) { clearTimeout(d.saveTimer); d.saveTimer = 0; }
  safePersist("메모", () => store.saveMemo(roomId, d.text, userId || "", d.font));
}

function memoViewerCount(roomId) {
  let n = 0;
  for (const c of clients.values()) if (c.memoRooms.has(roomId)) n++;
  return n;
}

// 클라이언트가 메모방 보기를 그만둘 때(닫기/연결종료) 정리. roomId 를 생략하면 보던 메모 전부에서 나간다.
function leaveMemo(client, roomId) {
  if (roomId === undefined) {
    for (const id of [...client.memoRooms.keys()]) leaveMemo(client, id);
    return;
  }
  const joinedAt = client.memoRooms.get(roomId);
  if (joinedAt === undefined) return;
  client.memoRooms.delete(roomId);
  if (client.userId && joinedAt) addStat(roomId, client.userId, client.name, "viewMs", Date.now() - joinedAt);
  const d = memoDocs.get(roomId);
  if (d) {
    d.cursors.delete(client.id);
    for (const c of clients.values()) {
      if (c.memoRooms.has(roomId)) send(c, { type: "memo:cursor-leave", roomId, clientId: client.id });
    }
    if (memoViewerCount(roomId) === 0) {
      flushMemoPersist(roomId, client.userId);
      memoDocs.delete(roomId); // 아무도 안 보면 메모리에서 내림(다음 open 시 파일에서 재적재)
    }
  }
}

function handleMemoMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("memo:")) return false;
  if (!client.userId) {
    send(client, { type: "memo-error", message: "로그인이 필요합니다." });
    return true;
  }

  switch (message.type) {
    case "memo:open": {
      const ctx = resolveMemoRoom(client, message.roomId);
      if (!ctx) return true;
      // 동시에 볼 수 있는 메모 수를 넘으면 가장 오래 본 방부터 내보낸다(이전 방에 내 원격 커서가 남지 않게).
      if (!client.memoRooms.has(ctx.room.id) && client.memoRooms.size >= MEMO_MAX_OPEN) {
        leaveMemo(client, client.memoRooms.keys().next().value);
      }
      client.memoRooms.set(ctx.room.id, Date.now());
      const d = getMemoDoc(ctx.room.id);
      const cursors = [...d.cursors.values()].filter((cur) => cur.clientId !== client.id);
      send(client, { type: "memo:state", roomId: ctx.room.id, text: d.text, rev: memoRev(d), cursors, font: d.font });
      broadcastPresence(); // 이 방을 보고 있다고 다른 사람에게 알림
      return true;
    }
    case "memo:search": {
      // 한 채널의 메모 본문을 찾는다(빠른 이동 · 이 메모를 가리키는 메모 · 미리보기). 열려 있는 메모는 저장 전 편집까지 본다.
      // 횟수는 연결이 아니라 유저 기준(연결을 여러 개 열어 늘리지 못하게).
      const now = Date.now();
      const win = memoSearchWindow.get(client.userId);
      if (!win || now - win.start > 1000) memoSearchWindow.set(client.userId, { start: now, count: 1 });
      else if (++win.count > MEMO_SEARCH_PER_SEC) return true;
      if (memoSearchWindow.size > 5000) for (const [id, w] of memoSearchWindow) if (now - w.start > 1000) memoSearchWindow.delete(id);
      const channelId = String(message.channelId || "");
      const channel = store.getChannel(channelId);
      if (!channel || !store.isChannelMember(channelId, client.userId, client.isAdmin)) return true;
      const q = String(message.q || "").slice(0, 100).toLowerCase();
      const peek = String(message.roomId || "");
      const results = [];
      // 미리보기(peek)는 그 방 하나만 읽는다.
      for (const room of peek ? channel.rooms.filter((r) => r.id === peek) : channel.rooms) {
        if (room.type !== "memo") continue;
        if (!store.canAccessRoom(channelId, room.id, client.userId, client.isAdmin)) continue;
        const text = memoDocs.get(room.id)?.text ?? (store.getMemo(room.id).text || "");
        if (peek) { results.push({ roomId: room.id, snippet: text.slice(0, 600) }); break; }
        if (!q) continue;
        const at = text.toLowerCase().indexOf(q);
        if (at < 0) continue;
        const start = text.lastIndexOf("\n", at) + 1;
        const end = text.indexOf("\n", at);
        results.push({ roomId: room.id, snippet: text.slice(start, end < 0 ? undefined : end).slice(0, 160) });
        if (results.length >= 30) break;
      }
      send(client, { type: "memo:search-result", reqId: message.reqId, q: message.q, roomId: peek, results });
      return true;
    }
    case "memo:close": {
      leaveMemo(client, message.roomId);
      broadcastPresence();
      return true;
    }
    case "memo:font": {
      const ctx = resolveMemoRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) {
        send(client, { type: "memo-error", message: "읽기 전용 메모입니다. 대표자만 편집할 수 있습니다." });
        return true;
      }
      const d = getMemoDoc(ctx.room.id);
      d.font = cleanMemoFont(message.font);
      scheduleMemoPersist(ctx.room.id, client.userId);
      const payload = { type: "memo:font", roomId: ctx.room.id, font: d.font, by: client.id };
      for (const c of clients.values()) {
        if (c.memoRooms.has(ctx.room.id)) send(c, payload);
      }
      return true;
    }
    case "memo:op": {
      const ctx = resolveMemoRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) {
        send(client, { type: "memo-error", message: "읽기 전용 메모입니다. 대표자만 편집할 수 있습니다." });
        return true;
      }
      const d = getMemoDoc(ctx.room.id);
      let o = message.ops;
      // 받을 수 없는 op — 보낸 사람을 서버 상태로 되돌린다(잘라 적용하면 서로 어긋난다).
      // memo:state 가 상태 줄을 덮으므로 오류 문구는 그 뒤에 보낸다.
      const resync = (text) => {
        send(client, { type: "memo:state", roomId: ctx.room.id, text: d.text, rev: memoRev(d), cursors: [...d.cursors.values()].filter((cur) => cur.clientId !== client.id), font: d.font });
        send(client, { type: "memo-error", message: text });
      };
      if (!Array.isArray(o)) return true;
      o = o.map((part) => (typeof part === "string" ? normalizeMemoNewlines(part) : part));
      // 형식이 틀린 op 는 transform 을 무한 루프에 빠뜨려 서버 전체를 멈출 수 있다 — 적용 전에 거른다.
      if (!ot.isValidOp(o)) { resync("동기화 오류가 발생했습니다."); return true; }
      const sentRev = Number(message.rev) || 0;
      if (sentRev < d.base) { resync("오래 끊겨 있던 편집이라 최신 내용으로 다시 맞췄습니다."); return true; } // 맞출 기록이 잘려 나갔다
      const baseRev = Math.min(d.history.length, sentRev - d.base);
      try {
        for (let i = baseRev; i < d.history.length; i++) o = ot.transform(o, d.history[i], "right");
        if (ot.opSpan(o) > d.text.length) throw new Error("문서 길이를 넘는 op");
        // 저장 한도(초과분은 저장 때 잘려 사라진다)를 넘기는 편집은 받지 않는다. 지우는 편집은 늘 받는다.
        const nextLen = d.text.length + o.reduce((n, c) => n + (typeof c === "string" ? c.length : c < 0 ? c : 0), 0);
        if (nextLen > store.MEMO_MAX_LEN && nextLen > d.text.length) { resync("메모가 너무 깁니다. 더 이상 늘릴 수 없습니다."); return true; }
        commitMemoOp(d, o, client.id);
      } catch (err) {
        resync("동기화 오류가 발생했습니다.");
        return true;
      }
      const rev = memoRev(d);
      const delta = memoOpDelta(o);
      if (delta.charsTyped) addStat(ctx.room.id, client.userId, client.name, "charsTyped", delta.charsTyped);
      if (delta.charsDeleted) addStat(ctx.room.id, client.userId, client.name, "charsDeleted", delta.charsDeleted);
      if (delta.linesTyped) addStat(ctx.room.id, client.userId, client.name, "linesTyped", delta.linesTyped);
      scheduleMemoPersist(ctx.room.id, client.userId);
      // 키 입력마다가 아니라, 편집 세션당 한 번꼴로만 로그를 남긴다(2분 스로틀).
      if (logThrottleOk(`memo-edit:${ctx.room.id}:${client.userId}`, 120000)) {
        logChannelEvent(ctx.channel.id, client, "memo-edit", { roomName: ctx.room.name });
      }
      const payload = { type: "memo:op", roomId: ctx.room.id, rev, ops: o, by: client.id };
      for (const c of clients.values()) {
        if (c.memoRooms.has(ctx.room.id)) send(c, payload); // 발신자 포함(ack 겸용)
      }
      return true;
    }
    case "memo:cursor": {
      const ctx = resolveMemoRoom(client, message.roomId);
      if (!ctx) return true;
      const d = getMemoDoc(ctx.room.id);
      // 커서는 보낸 사람이 본 rev 기준이다. 그사이 서버에 쌓인 op 만큼 옮겨 현재 문서 좌표로 맞춘다.
      const baseRev = Math.max(0, Math.min(d.history.length, (Number(message.rev) || 0) - d.base));
      const toCurrent = (value) => {
        let at = Math.max(0, Number(value) || 0);
        for (let i = baseRev; i < d.history.length; i++) at = ot.transformCursor(at, d.history[i], "left");
        return Math.min(at, d.text.length);
      };
      const pos = toCurrent(message.pos);
      const sel = Number.isFinite(Number(message.sel)) ? toCurrent(message.sel) : pos;
      const cur = { clientId: client.id, userId: client.userId, name: client.name, pos, sel };
      d.cursors.set(client.id, cur);
      for (const c of clients.values()) {
        if (c.id === client.id || !c.memoRooms.has(ctx.room.id)) continue;
        send(c, { type: "memo:cursor", roomId: ctx.room.id, ...cur });
      }
      return true;
    }
    default:
      return false;
  }
}

function resolveMemoRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "memo") {
    send(client, { type: "memo-error", message: "메모장을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "memo-error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "memo-error", message: "이 방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}
