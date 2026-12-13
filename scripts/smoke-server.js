#!/usr/bin/env node
// 서버 스모크: 임시 데이터 폴더·빈 포트로 server.js 를 띄워 가입부터 DM 까지 한 바퀴 돌리고,
// 서버를 다시 켜서 저장된 것이 남아 있는지 본다. 실제 server-data/ 는 건드리지 않는다.
//   node scripts/smoke-server.js           결과만
//   node scripts/smoke-server.js --print   단계별로 받은 메시지 종류(분리 전후 비교용)
// 메시지 처리 중 예외는 서버가 삼키고 "잘못된 메시지입니다." 로 답하므로, 오류 응답이 하나라도 오면 실패다.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PRINT = process.argv.includes("--print");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const ADMIN_PASS = `smoke-admin-${process.pid}-${Date.now()}`;

function fail(message) {
  console.error(`smoke-server 실패: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

async function startServer(dataDir, port) {
  // 인증서 경로를 못 만드는 곳으로 줘서 HTTP 로 뜨게 한다(자체서명 인증서 생성·신뢰 문제 없이).
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    // 관리자 시드는 시험용 계정으로 덮어쓴다(server.env 의 실제 관리자 정보를 쓰지 않게).
    env: { ...process.env, ADMIN_SEED_USERNAME: "smokeadmin", ADMIN_SEED_PASSWORD: ADMIN_PASS, ADMIN_SEED_DISPLAYNAME: "스모크관리자", PORT: String(port), HOST: "127.0.0.1", ACCORD_DATA_DIR: dataDir, SSL_CERT_FILE: "/dev/null/smoke-cert.pem", SSL_KEY_FILE: "/dev/null/smoke-key.pem" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  for (let i = 0; i < 100 && !/Local: http/.test(out); i++) {
    if (child.exitCode !== null) fail(`서버가 바로 종료됐습니다:\n${out}`);
    await sleep(100);
  }
  if (!/Local: http/.test(out)) fail(`서버가 10초 안에 뜨지 않았습니다:\n${out}`);
  return { child, output: () => out };
}

async function stopServer(srv) {
  srv.child.kill("SIGTERM");
  for (let i = 0; i < 50 && srv.child.exitCode === null && srv.child.signalCode === null; i++) await sleep(100);
  if (srv.child.exitCode === null && srv.child.signalCode === null) srv.child.kill("SIGKILL");
}

function connect(port, label) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/signal`);
  const inbox = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    inbox.push(msg);
    for (const w of [...waiters]) w();
  });
  const c = {
    label,
    inbox,
    open: new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", () => reject(new Error(`${label} 소켓 연결 실패`))); }),
    send: (msg) => ws.send(JSON.stringify(msg)),
    close: () => ws.close(),
    // msg 를 보내고 want 종류 중 하나가 올 때까지 기다린다. 그 사이 받은 종류를 단계 기록에 남긴다.
    // since: 이 위치부터 받은 것을 본다(다른 소켓의 동작으로 먼저 도착하는 메시지를 놓치지 않게).
    async request(step, msg, want, ms = 5000, since = inbox.length) {
      const from = since;
      if (msg) c.send(msg);
      const found = await new Promise((resolve) => {
        const check = () => {
          const hit = inbox.slice(from).find((m) => want.includes(m.type));
          if (hit) { waiters.splice(waiters.indexOf(check), 1); clearTimeout(timer); resolve(hit); }
        };
        const timer = setTimeout(() => { waiters.splice(waiters.indexOf(check), 1); resolve(null); }, ms);
        waiters.push(check);
        check();
      });
      await sleep(150); // 뒤따라 오는 응답(오류 포함)까지 모은다
      const got = inbox.slice(from);
      lines.push(`${label} ${step}: ${[...new Set(got.map((m) => m.type).filter((t) => t !== "hello"))].sort().join(" ")}`); // hello 는 접속 직후라 도착 시점이 들쭉날쭉하다
      const bad = got.find((m) => m.type === "error" || /-error$/.test(m.type));
      if (bad) fail(`${label} ${step}: 오류 응답 ${bad.type} "${bad.message || ""}"`);
      if (!found) fail(`${label} ${step}: ${want.join("|")} 응답이 오지 않았습니다 (받은 것: ${got.map((m) => m.type).join(", ") || "없음"})`);
      return found;
    },
  };
  return c;
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "accord-smoke-"));
  const port = await freePort();
  let srv;
  try {
    srv = await startServer(dataDir, port);
    const turn = /^ICE: TURN (?!not configured)/m.test(srv.output()) ? "TURN 있음" : "TURN 없음"; // server.env 를 부팅 순서대로 읽었는지 보는 표시
    lines.push(`부팅: ${turn}`);
    const envHasTurn = ["server.env", ".env"].some((f) => fs.existsSync(path.join(ROOT, f)) && /^TURN_URLS?=/m.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
    if (envHasTurn && turn !== "TURN 있음") fail("server.env 에 TURN 이 있는데 서버가 못 읽었습니다(loadServerEnvFiles 가 상수 평가보다 늦음)");

    const version = await (await fetch(`http://127.0.0.1:${port}/version`)).text();
    if (!/\d+\.\d+\.\d+/.test(version)) fail(`/version 응답이 이상합니다: ${version.slice(0, 120)}`);
    const index = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    if (!index.includes('src="app.js"')) fail("GET / 가 public/index.html 을 주지 않습니다(PUBLIC_DIR 경로)");
    for (const file of ["/app/start.js", "/css/02-chat.css"]) {
      if ((await fetch(`http://127.0.0.1:${port}${file}`)).status !== 200) fail(`${file} 를 내려주지 않습니다(조각 파일 경로)`);
    }

    const A = connect(port, "A");
    const B = connect(port, "B");
    await A.open; await B.open;
    const passA = `smoke-${Date.now()}-a`;
    const a = await A.request("가입", { type: "register", username: "smokea", password: passA, displayName: "스모크A" }, ["auth-ok"]);
    const b = await B.request("가입", { type: "register", username: "smokeb", password: `${passA}-b`, displayName: "스모크B" }, ["auth-ok"]);
    await A.request("채널 생성", { type: "channel:create", name: "스모크 채널" }, ["channel-selected"]);
    const channel = A.inbox.filter((m) => m.type === "channels").pop().channels.find((ch) => ch.name === "스모크 채널");
    if (!channel) fail("만든 채널이 채널 목록에 없습니다");
    await B.request("채널 참가", { type: "channel:join", code: channel.inviteCode }, ["channel-selected", "channels"]);

    const rooms = {};
    for (const roomType of ["memo", "voice", "chat", "draw", "table", "log", "ai"]) {
      await A.request(`방 추가 ${roomType}`, { type: "channel:add-room", channelId: channel.id, name: `스모크-${roomType}`, roomType, parentGroupId: "" }, ["channels"]);
      const list = A.inbox.filter((m) => m.type === "channels").pop().channels.find((ch) => ch.id === channel.id).rooms;
      rooms[roomType] = list.find((r) => r.name === `스모크-${roomType}`)?.id;
      if (!rooms[roomType]) fail(`${roomType} 방이 목록에 없습니다`);
    }

    await A.request("메모 열기", { type: "memo:open", roomId: rooms.memo }, ["memo:state"]);
    await B.request("메모 열기", { type: "memo:open", roomId: rooms.memo }, ["memo:state"]);
    const memoMark = B.inbox.length;
    await A.request("메모 입력", { type: "memo:op", roomId: rooms.memo, rev: 0, ops: ["스모크 메모"] }, ["memo:op", "memo:ack"]);
    await B.request("메모 받기", null, ["memo:op"], 5000, memoMark);
    // B 가 A 의 편집을 보기 전 rev(0)로 동시에 입력한다 — 서버가 OT 로 맞춰 둘 다 남아야 한다.
    await B.request("메모 동시 입력", { type: "memo:op", roomId: rooms.memo, rev: 0, ops: ["B:"] }, ["memo:op"]);
    await A.request("채팅 열기", { type: "chat:open", roomId: rooms.chat }, ["chat:history"]);
    const sent = await A.request("채팅 보내기", { type: "chat:send", roomId: rooms.chat, text: "스모크 채팅" }, ["chat:message"]);
    // 파일 업로드 → 채팅 첨부(올린 사람 확인 = 업로드 주인 기록) → 내려받기
    const up = await (await fetch(`http://127.0.0.1:${port}/upload`, { method: "POST", headers: { "x-auth-token": a.token, "x-file-name": "smoke.txt", "content-type": "text/plain" }, body: "스모크 파일" })).json();
    if (!/^\/uploads\//.test(up.url || "")) fail(`업로드 실패: ${JSON.stringify(up)}`);
    const withFile = await A.request("파일 첨부 채팅", { type: "chat:send", roomId: rooms.chat, text: "", files: [up] }, ["chat:message"]);
    if (withFile.message.files?.[0]?.url !== up.url) fail("올린 파일이 채팅에 첨부되지 않았습니다(업로드 주인 기록)");
    if ((await fetch(`http://127.0.0.1:${port}${up.url}`)).status !== 200) fail("올린 파일을 내려받지 못했습니다");
    const extra = await A.request("채팅 하나 더", { type: "chat:send", roomId: rooms.chat, text: "지울 채팅" }, ["chat:message"]);
    await A.request("채팅 수정", { type: "chat:edit", roomId: rooms.chat, msgId: sent.message.id, text: "스모크 채팅 수정" }, ["chat:edited"]);
    await A.request("채팅 삭제", { type: "chat:delete", roomId: rooms.chat, msgId: extra.message.id }, ["chat:deleted"]);
    await A.request("채팅 검색", { type: "chat:search", roomId: rooms.chat, q: "수정" }, ["chat:search-result"]);
    const draw = await A.request("그림판 열기", { type: "draw:open", roomId: rooms.draw }, ["draw:state"]);
    const layerId = draw.doc?.layers?.[0]?.id;
    if (!layerId) fail("draw:state 에 레이어가 없습니다");
    await B.request("그림판 열기", { type: "draw:open", roomId: rooms.draw }, ["draw:state"]);
    const strokeMark = B.inbox.length;
    A.send({ type: "draw:stroke", roomId: rooms.draw, layerId, stroke: { id: "smoke-stroke", tool: "pen", points: [[0, 0], [10, 10]] } });
    await B.request("그림 획 받기", null, ["draw:stroke"], 5000, strokeMark);
    const undoMark = B.inbox.length;
    A.send({ type: "draw:stroke", roomId: rooms.draw, layerId, stroke: { id: "smoke-undo", tool: "pen", points: [[5, 5], [9, 9]] } });
    await B.request("지울 획 받기", null, ["draw:stroke"], 5000, undoMark);
    const removeMark = B.inbox.length;
    A.send({ type: "draw:undo", roomId: rooms.draw, strokeId: "smoke-undo" });
    await B.request("되돌리기 받기", null, ["draw:remove"], 5000, removeMark);
    const layerMark = A.inbox.length;
    B.send({ type: "draw:layer-add", roomId: rooms.draw, layer: { id: "smokelayer", name: "스모크 레이어" } });
    await A.request("레이어 추가 받기", null, ["draw:layer-add"], 5000, layerMark);
    await A.request("화이트보드 열기", { type: "table:open", roomId: rooms.table }, ["table:state"]);
    const note = await A.request("화이트보드 메모", { type: "table:add", roomId: rooms.table, kind: "note", x: 10, y: 10 }, ["table:item"]);
    await A.request("메모지 옮기기", { type: "table:update", roomId: rooms.table, itemId: note.item.id, x: 300, y: 40 }, ["table:item"]);
    await A.request("메모지 글", { type: "table:text", roomId: rooms.table, itemId: note.item.id, rev: 0, ops: ["스모크 메모지"] }, ["table:text"]);
    await A.request("로그 열기", { type: "log:open", roomId: rooms.log }, ["log:history"]);
    await A.request("AI방 열기", { type: "ai:open", roomId: rooms.ai }, ["ai:state", "ai:models"]);
    // ai:send 는 실제 AI 공급자를 부르므로 스모크에서 보내지 않는다. 서버 안에서 끝나는 것만 본다.
    await B.request("AI방 열기", { type: "ai:open", roomId: rooms.ai }, ["ai:state", "ai:models"]);
    const draftMark = B.inbox.length;
    A.send({ type: "ai:draft", roomId: rooms.ai, text: "입력 중" });
    await B.request("AI 입력 미리보기 받기", null, ["ai:draft"], 5000, draftMark);
    await A.request("AI 새 대화", { type: "ai:new", roomId: rooms.ai }, ["ai:state"]);
    await A.request("AI 방 메모리", { type: "ai:set-memory", roomId: rooms.ai, prompt: "", notes: "스모크 노트" }, ["ai:memory"]);
    await A.request("통화 입장", { type: "join-room", roomId: rooms.voice }, ["joined"]);
    await B.request("통화 입장", { type: "join-room", roomId: rooms.voice }, ["joined"]);
    await A.request("통화 나가기", { type: "leave-room" }, ["presence", "channels", "peer-left", "left"], 1500).catch(() => {});
    const dmMark = B.inbox.length;
    await A.request("DM 보내기", { type: "dm:send", userId: b.user.id, text: "스모크 DM" }, ["dm:message"]);
    await B.request("DM 받기", null, ["dm:message"], 5000, dmMark);
    await B.request("DM 목록", { type: "dm:list" }, ["dm:threads"]);
    const M = connect(port, "관리자");
    await M.open;
    await M.request("로그인", { type: "login", username: "smokeadmin", password: ADMIN_PASS }, ["auth-ok"]);
    const users = await M.request("사용자 목록", { type: "admin:list-users" }, ["admin-users"]);
    if (!JSON.stringify(users).includes("smokea")) fail("관리자 사용자 목록에 가입한 계정이 없습니다");
    await M.request("사용자 만들기", { type: "admin:create-user", username: "smokec", password: `${ADMIN_PASS}-c`, displayName: "스모크C" }, ["admin-users"]);
    // 계정·채널 저장소가 서로의 상태를 건드리는 경로: 채널 삭제·나가기, 채널 멤버인 계정 삭제
    const C = connect(port, "C");
    await C.open;
    const c = await C.request("로그인", { type: "login", username: "smokec", password: `${ADMIN_PASS}-c` }, ["auth-ok"]);
    await C.request("채널 생성", { type: "channel:create", name: "스모크 C채널" }, ["channel-selected"]);
    const cChannel = C.inbox.filter((m) => m.type === "channels").pop().channels.find((ch) => ch.name === "스모크 C채널");
    if (!cChannel) fail("C 가 만든 채널이 목록에 없습니다");
    const cDelMark = C.inbox.length;
    await C.request("채널 삭제", { type: "channel:delete", channelId: cChannel.id }, ["channels"]);
    if (C.inbox.slice(cDelMark).filter((m) => m.type === "channels").pop().channels.some((ch) => ch.id === cChannel.id)) fail("삭제한 채널이 목록에 남아 있습니다");
    await C.request("채널 참가", { type: "channel:join", code: channel.inviteCode }, ["channel-selected", "channels"]);
    const cLeaveMark = C.inbox.length;
    await C.request("채널 나가기", { type: "channel:leave", channelId: channel.id }, ["channels"]);
    if (C.inbox.slice(cLeaveMark).filter((m) => m.type === "channels").pop().channels.some((ch) => ch.id === channel.id)) fail("나간 채널이 목록에 남아 있습니다");
    await C.request("채널 다시 참가", { type: "channel:join", code: channel.inviteCode }, ["channel-selected", "channels"]);
    const afterDelete = await M.request("계정 삭제", { type: "admin:delete-user", userId: c.user.id }, ["admin-users"]);
    if (afterDelete.users.some((u) => u.id === c.user.id)) fail("삭제한 계정이 관리자 사용자 목록에 남아 있습니다");
    if (afterDelete.channels.find((ch) => ch.id === channel.id)?.memberIds.includes(c.user.id)) fail("삭제한 계정이 채널 멤버로 남아 있습니다");
    C.close();
    M.close();
    // 방 삭제(그 방의 메모·메시지 파일 정리)
    await A.request("임시 방 추가", { type: "channel:add-room", channelId: channel.id, name: "스모크-임시", roomType: "memo", parentGroupId: "" }, ["channels"]);
    const tempId = A.inbox.filter((m) => m.type === "channels").pop().channels.find((ch) => ch.id === channel.id).rooms.find((r) => r.name === "스모크-임시").id;
    await A.request("임시 방 메모", { type: "memo:open", roomId: tempId }, ["memo:state"]);
    await A.request("임시 방 삭제", { type: "channel:remove-room", channelId: channel.id, roomId: tempId }, ["channels"]);
    // 계정·채널 관리(C6 auth·channel)
    await A.request("비밀번호 변경", { type: "change-password", oldPassword: passA, newPassword: `${passA}-new` }, ["auth-ok"]);
    await A.request("프로필 수정", { type: "update-profile", displayName: "스모크A2" }, ["auth-ok"]);
    await A.request("채널 이름 변경", { type: "channel:rename", channelId: channel.id, name: "스모크 채널2" }, ["channels"]);
    await A.request("방 이름 변경", { type: "channel:rename-room", channelId: channel.id, roomId: rooms.log, name: "스모크-로그2" }, ["channels"]);
    await A.request("역할 만들기", { type: "channel:create-role", channelId: channel.id, name: "스모크 역할", color: "#5865f2" }, ["channels"]);
    const kickMark = B.inbox.length;
    await A.request("멤버 내보내기", { type: "channel:kick", channelId: channel.id, userId: b.user.id }, ["channels"]);
    await B.request("내보내져 목록 갱신", null, ["channels"], 5000, kickMark);
    if (B.inbox.filter((m) => m.type === "channels").pop().channels.some((ch) => ch.id === channel.id)) fail("내보낸 멤버의 채널 목록에 채널이 남아 있습니다");
    A.close(); B.close();

    await sleep(2500); // 저장 지연(메모 1.5초, 그림·화이트보드·통계 2초)이 지나 디스크에 쓰이게
    await stopServer(srv);
    const firstOut = srv.output();
    srv = await startServer(dataDir, port);
    const A2 = connect(port, "A재시작");
    await A2.open;
    const relogin = await A2.request("로그인(바뀐 비밀번호)", { type: "login", username: "smokea", password: `${passA}-new` }, ["auth-ok"]);
    if (relogin.user.displayName !== "스모크A2") fail("재시작 뒤 프로필 이름이 다릅니다");
    const saved = A2.inbox.filter((m) => m.type === "channels").pop()?.channels.find((ch) => ch.id === channel.id);
    if (saved?.name !== "스모크 채널2" || !saved.rooms.some((r) => r.name === "스모크-로그2")) fail("재시작 뒤 채널·방 이름 변경이 사라졌습니다");
    const memo = await A2.request("메모 열기", { type: "memo:open", roomId: rooms.memo }, ["memo:state"]);
    if (!memo.text.includes("스모크 메모") || !memo.text.includes("B:") || memo.text.length !== "스모크 메모B:".length) fail(`재시작 뒤 메모 내용이 다릅니다: ${JSON.stringify(memo.text)}`);
    const chat = await A2.request("채팅 열기", { type: "chat:open", roomId: rooms.chat }, ["chat:history"]);
    if (!JSON.stringify(chat).includes("스모크 채팅 수정")) fail("재시작 뒤 채팅(수정본)이 사라졌습니다");
    if (JSON.stringify(chat).includes("지울 채팅")) fail("재시작 뒤 지운 채팅이 되살아났습니다");
    if ((await fetch(`http://127.0.0.1:${port}${up.url}`)).status !== 200) fail("재시작 뒤 올린 파일을 내려받지 못했습니다");
    const again = await A2.request("재시작 뒤 같은 파일 첨부", { type: "chat:send", roomId: rooms.chat, text: "", files: [up] }, ["chat:message"]);
    if (again.message.files?.[0]?.url !== up.url) fail("재시작 뒤 업로드 주인 기록이 사라졌습니다");
    const draw2 = await A2.request("그림판 열기", { type: "draw:open", roomId: rooms.draw }, ["draw:state"]);
    const drawSaved = JSON.stringify(draw2.doc);
    if (!drawSaved.includes("smoke-stroke") || drawSaved.includes("smoke-undo") || !drawSaved.includes("smokelayer")) fail("재시작 뒤 그림(획·되돌리기·레이어)이 다릅니다");
    const table = await A2.request("화이트보드 열기", { type: "table:open", roomId: rooms.table }, ["table:state"]);
    if (!JSON.stringify(table).includes("스모크 메모지") || !JSON.stringify(table).includes('"x":300')) fail("재시작 뒤 화이트보드 메모지(글·위치)가 다릅니다");
    const ai = await A2.request("AI방 열기", { type: "ai:open", roomId: rooms.ai }, ["ai:state"]);
    if (!JSON.stringify(ai).includes("스모크 노트")) fail("재시작 뒤 AI방 메모리가 사라졌습니다");
    const dm = await A2.request("DM 열기", { type: "dm:open", userId: b.user.id }, ["dm:history"]);
    if (!JSON.stringify(dm).includes("스모크 DM")) fail("재시작 뒤 DM 이 사라졌습니다");
    const threads = await A2.request("DM 목록", { type: "dm:list" }, ["dm:threads"]);
    if (!JSON.stringify(threads).includes(b.user.id)) fail("재시작 뒤 DM 대화 목록이 사라졌습니다");
    A2.close();
    const M2 = connect(port, "관리자재시작");
    await M2.open;
    await M2.request("로그인", { type: "login", username: "smokeadmin", password: ADMIN_PASS }, ["auth-ok"]);
    const users2 = await M2.request("사용자 목록", { type: "admin:list-users" }, ["admin-users"]);
    if (users2.users.some((u) => u.username === "smokec")) fail("재시작 뒤 삭제한 계정이 되살아났습니다");
    if (users2.channels.some((ch) => ch.name === "스모크 C채널")) fail("재시작 뒤 삭제한 채널이 되살아났습니다");
    M2.close();
    await sleep(200);

    const allOut = firstOut + srv.output();
    if (/처리하지 못한 예외|ReferenceError|TypeError|저장 실패/.test(allOut)) fail(`서버 출력에 예외가 있습니다:\n${allOut}`);
    if (PRINT) console.log(lines.join("\n"));
    console.log(`smoke-server: 통과 (${lines.length}단계, ${turn}, 재시작 뒤 계정·채널·메모·채팅·그림·화이트보드·AI 메모리·DM 유지, 계정·채널 삭제 반영)`);
  } finally {
    if (srv) await stopServer(srv);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  if (!process.exitCode) console.error(`smoke-server 실패: ${error.stack || error}`);
  if (PRINT) console.log(lines.join("\n"));
  process.exitCode = 1;
});
