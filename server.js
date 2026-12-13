module.exports = { sendChannels, notifyChannelMembers, canViewRoom, dropLostViews }; // 임시: server/ 조각이 아직 여기 남은 함수를 부른다(C6 에서 없앤다)
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const os = require("node:os");
const store = require("./data-store");
const buildInfo = require("./build-info.js");
const ot = require("./public/ot-text.js");

const { loadServerEnvFiles } = require("./server/env");
loadServerEnvFiles();
store.init();
const { ALLOW_SIGNUP, AUTH_ATTEMPT_MAX, AUTH_WINDOW_MS, CALL_RING_INTERVAL_MS, EXTRA_WS_ORIGINS, HOST, MAX_CONN_PER_IP, MAX_MESSAGE_BYTES, MAX_MESSAGE_FRAGMENTS, MAX_PRE_AUTH_MESSAGE_BYTES, MAX_ROOM_LIMIT, MAX_SIGNAL_BYTES, MAX_TOTAL_CLIENTS, MAX_UPLOADS_PER_USER, MSG_BUCKET_CAP, MSG_FLOOD_CLOSE, MSG_REFILL_PER_MS, PORT, PRE_AUTH_TYPES, PUBLIC_DIR, PUBLIC_HOST, PUBLIC_URL, REQUIRE_HTTPS, activeUploads, aiDrafts, aiModelCache, authAttempts, callRingAt, clients, drawDocs, ipConnCounts, memoDocs, rooms, statsCache, tableDocs } = require("./server/state");
const { broadcastAi, handleAiMessage, leaveAiView } = require("./server/ai");
const { broadcastPresence, clientIpOf, closeClient, getSignalKind, handleRoomModeration, joinVoiceRoom, leaveAllViews, leaveRoom, logClientEvent, logServer, notifyUserUpdate, onlineUserIds, removeClient, roomLimitOf, seedAdminAccount, send, sendAdminUsers } = require("./server/clients");
const { deliverToUser, handleDmMessage } = require("./server/dm");
const { fetchLinkPreviewImage, getContentType, getIceServers, getLanUrl, hasStunServer, hasTurnServer, loadTlsOptions, printTurnStatus, sendCors, sendJson, sendText } = require("./server/net-util");
const { flushDrawPersist, handleDrawMessage, leaveDraw } = require("./server/draw");
const { flushMemoPersist, handleMemoMessage, leaveMemo, normalizeMemoNewlines } = require("./server/memo");
const { handleChatMessage, leaveChatView } = require("./server/chat");
const { handleLogMessage, logChannelEvent } = require("./server/log");
const { handleTableMessage, leaveTable } = require("./server/table");
const { roomStatsSnapshot, safePersist, setMediaOn } = require("./server/stats");
seedAdminAccount();

// 서버 버전. 클라이언트(앱) 버전은 package.json 의 version 이며 따로 관리한다.
// 규칙: 클라 코드가 바뀌면 서버가 그 코드를 배포하므로 서버·클라 둘 다 올리고,
//       서버만 바뀌면 서버 버전만 올린다.
const VERSION = "3.7.0";
// 정식 릴리스 커밋이 아니면 짧은 커밋 id(화면에 3.6.0(8e2bac1)처럼 붙는다), 릴리스면 "".
const BUILD_COMMIT = (() => {
  try {
    const stamped = buildInfo.commitFromPackage(require("./package.json"));
    if (stamped !== null) return stamped;
  } catch {}
  return buildInfo.readGitCommit(__dirname);
})();

const tlsOptions = loadTlsOptions();
if (!tlsOptions && REQUIRE_HTTPS) {
  console.error("HTTPS certificate could not be loaded. Check SSL_CERT_FILE and SSL_KEY_FILE (or delete .cert/ to regenerate).");
  process.exit(1);
}
const server = tlsOptions
  ? https.createServer(tlsOptions, safeHandleRequest)
  : http.createServer(safeHandleRequest);

server.on("upgrade", safeHandleUpgrade);
server.on("clientError", handleClientError);
server.listen(PORT, HOST, () => {
  const protocol = tlsOptions ? "https" : "http";
  const localUrl = `${protocol}://localhost:${PORT}`;
  const lanUrl = getLanUrl(protocol, PORT);
  console.log("");
  console.log(`Accord v${VERSION}${BUILD_COMMIT ? `(${BUILD_COMMIT})` : ""}`);
  console.log(`Local: ${localUrl}`);
  if (lanUrl) console.log(`LAN:   ${lanUrl}`);
  console.log(`Friend: ${PUBLIC_URL || `${protocol}://YOUR_PUBLIC_IP:${PORT}`}`);
  if (!tlsOptions) {
    console.log("Warning: HTTPS certificate was not created. Remote browsers may block microphone and AudioWorklet.");
    console.log("Check SSL_CERT_FILE and SSL_KEY_FILE, or delete .cert/ to regenerate.");
  }
  printTurnStatus();
  console.log("");
  hostSend({ type: "host:ready", version: VERSION, commit: BUILD_COMMIT, port: PORT, protocol });
});

// 잘못된 URL 인코딩(%C0)·Host 헤더·널 바이트 경로 등은 URL/decodeURIComponent/fs 에서 동기 예외를 던진다.
// 여기서 잡지 않으면 요청 하나로 서버 프로세스 전체가 죽는다.
function safeHandleRequest(req, res) {
  try {
    handleRequest(req, res);
  } catch {
    if (!res.headersSent) sendText(res, 400, "Bad request");
    else res.destroy();
  }
}

function safeHandleUpgrade(req, socket) {
  try {
    handleUpgrade(req, socket);
  } catch {
    socket.destroy();
  }
}

function handleRequest(req, res) {
  if (req.method === "OPTIONS") {
    sendCors(res, 204);
    res.end();
    return;
  }

  const base = `${tlsOptions ? "https" : "http"}://${req.headers.host || "localhost"}`;
  const url = new URL(req.url, base);

  if (req.method === "POST") {
    if (url.pathname === "/upload") {
      handleUpload(req, res, url);
      return;
    }
    sendText(res, 404, "Not found");
    return;
  }

  if (req.method !== "GET") {
    sendText(res, 405, "Method not allowed");
    return;
  }

  if (url.pathname.startsWith("/uploads/")) {
    serveUpload(req, res, url.pathname);
    return;
  }

  if (url.pathname === "/health") {
    sendJson(res, 200, { ok: true, version: VERSION, commit: BUILD_COMMIT, secure: Boolean(tlsOptions) });
    return;
  }

  if (url.pathname === "/version") {
    sendJson(res, 200, { version: VERSION, commit: BUILD_COMMIT, secure: Boolean(tlsOptions), updatedAt: new Date().toISOString() });
    return;
  }

  if (url.pathname === "/config") {
    sendJson(res, 200, {
      version: VERSION,
      commit: BUILD_COMMIT,
      secure: Boolean(tlsOptions),
      protocol: tlsOptions ? "https" : "http",
      maxRoomLimit: MAX_ROOM_LIMIT,
      publicUrl: PUBLIC_URL,
      iceServers: getIceServers(),
      turnConfigured: hasTurnServer(),
      stunConfigured: hasStunServer(),
    });
    return;
  }

  if (url.pathname === "/api/link-image") {
    fetchLinkPreviewImage(res, url.searchParams.get("url") || "");
    return;
  }

  const fileName = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const filePath = path.normalize(path.join(PUBLIC_DIR, fileName));
  const relativePath = path.relative(PUBLIC_DIR, filePath);

  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendText(res, 404, "Not found");
      return;
    }

    sendCors(res, 200, {
      "content-type": getContentType(filePath),
      "cache-control": "no-store, max-age=0",
    });
    res.end(data);
  });
}

// 채팅 파일/이미지 업로드. 바이너리 본문 + 헤더(x-file-name)로 받는다.
function handleUpload(req, res, url) {
  const token = url.searchParams.get("token") || req.headers["x-auth-token"] || "";
  const user = store.getUserByToken(token);
  if (!user) {
    sendJson(res, 401, { error: "인증이 필요합니다." });
    return;
  }
  // 업로드는 본문 전체를 메모리에 모으므로 한 사용자가 동시에 여러 개(50MB씩)를 밀어 넣지 못하게 한다.
  const active = activeUploads.get(user.id) || 0;
  if (active >= MAX_UPLOADS_PER_USER) {
    sendJson(res, 429, { error: "이전 업로드가 끝난 뒤 다시 시도해 주세요." });
    return;
  }
  activeUploads.set(user.id, active + 1);
  res.once("close", () => {
    const left = (activeUploads.get(user.id) || 1) - 1;
    if (left > 0) activeUploads.set(user.id, left);
    else activeUploads.delete(user.id);
  });
  const mime = String(req.headers["content-type"] || "application/octet-stream").split(";")[0].trim();
  let rawName = "file";
  try {
    rawName = decodeURIComponent(String(req.headers["x-file-name"] || "file"));
  } catch {
    rawName = String(req.headers["x-file-name"] || "file");
  }

  const chunks = [];
  let size = 0;
  let aborted = false;
  req.on("data", (chunk) => {
    if (aborted) return;
    size += chunk.length;
    if (size > store.UPLOAD_MAX_BYTES) {
      aborted = true;
      sendJson(res, 413, { error: "파일이 너무 큽니다. 50MB 이하만 올릴 수 있습니다." });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => {
    if (aborted) return;
    if (!size) {
      sendJson(res, 400, { error: "빈 파일입니다." });
      return;
    }
    try {
      const saved = store.saveUpload({ buffer: Buffer.concat(chunks), name: rawName, mime, ownerId: user.id });
      logServer(`upload file=${saved.fileName} size=${saved.size} by=${user.username}`);
      sendJson(res, 200, { url: `/uploads/${saved.fileName}`, name: saved.name, size: saved.size, mime: saved.mime });
    } catch (error) {
      logServer(`upload failed: ${error.message || error}`);
      sendJson(res, 500, { error: "업로드에 실패했습니다." });
    }
  });
  req.on("error", () => {
    if (!aborted) sendJson(res, 500, { error: "업로드 중 오류가 발생했습니다." });
  });
}

function serveUpload(req, res, pathname) {
  let fileName = "";
  try {
    fileName = decodeURIComponent(pathname.slice("/uploads/".length));
  } catch {
    sendText(res, 400, "Bad request");
    return;
  }
  const filePath = store.getUploadPath(fileName);
  if (!filePath) {
    sendText(res, 403, "Forbidden");
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendText(res, 404, "Not found");
      return;
    }
    // 저장형 XSS 방어: 이미지/영상/오디오 등 안전한 매체만 인라인으로 제공하고,
    // HTML/SVG/스크립트 등은 원래 콘텐츠타입으로 렌더되지 않도록 첨부(다운로드)로 강제한다.
    // (업로드한 HTML/SVG 를 직접 열어 앱 오리진에서 스크립트를 실행 → 토큰 탈취하는 공격 차단)
    const inlineSafe = isInlineSafeUpload(filePath);
    const headers = {
      "content-type": inlineSafe ? getContentType(filePath) : "application/octet-stream",
      "content-disposition": inlineSafe ? "inline" : "attachment",
      "cache-control": "public, max-age=31536000, immutable",
      "accept-ranges": "bytes",
    };
    // 영상 건너뛰기·화이트보드 글 미리보기는 일부 구간만 달라고 한다(bytes=a-b, bytes=a-, bytes=-n 한 구간만).
    // ponytail: 구간 요청도 파일 전체를 읽은 뒤 잘라 보낸다. 큰 영상이 많아지면 fs.createReadStream({ start, end }) 로.
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
    if (range && (range[1] || range[2])) {
      const size = data.length;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        sendCors(res, 416, { "content-range": `bytes */${size}` });
        res.end();
        return;
      }
      sendCors(res, 206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
      res.end(data.subarray(start, end + 1));
      return;
    }
    sendCors(res, 200, headers);
    res.end(data);
  });
}

// 브라우저가 인라인 렌더해도 안전한(스크립트 실행 불가) 업로드 확장자만 허용한다.
// SVG 는 스크립트를 품을 수 있어 제외한다.
const INLINE_SAFE_UPLOAD_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico",
  ".mp4", ".webm", ".mov", ".mp3", ".wav", ".ogg", ".m4a",
]);
function isInlineSafeUpload(filePath) {
  return INLINE_SAFE_UPLOAD_EXT.has(path.extname(filePath).toLowerCase());
}

// WebSocket 연결의 Origin 을 검증한다(브라우저발 교차 사이트 연결 차단).
// - Origin 이 없거나 null(네이티브/파일 로드 클라이언트)은 허용한다.
// - http(s) Origin 은 요청 Host 와 호스트가 같을 때만 허용한다(정상 클라는 항상 same-origin).
// - 환경변수 ALLOW_WS_ORIGINS 로 추가 오리진을 허용할 수 있다.
function isAllowedWsOrigin(req) {
  const origin = String(req.headers.origin || "").trim();
  if (!origin || origin === "null") return true; // 네이티브/Electron 파일 로드 등
  let originHost = "";
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false; // 파싱 불가한 Origin 은 거부
  }
  if (EXTRA_WS_ORIGINS.has(origin.toLowerCase())) return true;
  const hostHeader = String(req.headers.host || "").toLowerCase();
  if (originHost && originHost === hostHeader) return true;
  if (PUBLIC_HOST && originHost === PUBLIC_HOST.toLowerCase()) return true;
  const bareOriginHost = originHost.split(":")[0];
  if (bareOriginHost === "localhost" || bareOriginHost === "127.0.0.1") return true;
  return false;
}

function handleUpgrade(req, socket) {
  const base = `${tlsOptions ? "https" : "http"}://${req.headers.host || "localhost"}`;
  const url = new URL(req.url, base);
  if (url.pathname !== "/signal") {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  if (!isAllowedWsOrigin(req)) {
    logServer(`ws upgrade blocked: origin=${String(req.headers.origin || "").slice(0, 120)}`);
    socket.destroy();
    return;
  }

  // 연결 폭주 방어: IP당 · 전체 동시 연결 상한.
  const ip = clientIpOf(req);
  if (clients.size >= MAX_TOTAL_CLIENTS) {
    logServer(`ws upgrade rejected: server full (${clients.size})`);
    socket.destroy();
    return;
  }
  const ipCount = ipConnCounts.get(ip) || 0;
  if (ipCount >= MAX_CONN_PER_IP) {
    logServer(`ws upgrade rejected: too many connections ip=${ip} count=${ipCount}`);
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");

  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "",
    "",
  ].join("\r\n"));

  // 유휴 상태에서 연결이 끊기지 않도록: 소켓 타임아웃 해제 + TCP keepalive.
  // (아무 것도 안 하고 가만히 있으면 WebSocket이 닫히는 문제 방지)
  socket.setTimeout(0);
  socket.setKeepAlive(true, 30000);
  socket.setNoDelay(true);

  const client = {
    id: crypto.randomBytes(8).toString("hex"),
    name: "Guest",
    roomId: "",
    socket,
    buffer: Buffer.alloc(0),
    closed: false,
    fragments: null,
    fragmentBytes: 0, // 조립 중인 메시지의 누적 바이트(과도 누적 시 연결 차단)
    fragmentOpcode: 0,
    ip,
    msgTokens: MSG_BUCKET_CAP, // 메시지 토큰버킷(플러드 방어)
    msgTokenTs: Date.now(),
    floodStrikes: 0,
    userId: "",
    authToken: "", // 이 연결이 쓰는 세션 토큰(비밀번호 변경 시 이 세션만 남기려고 보관)
    isAdmin: false,
    chatRoomId: "", // 현재 보고 있는 채팅방(입력중 표시 대상 판별용)
    aiRoomId: "", // 현재 보고 있는 AI방(브로드캐스트 대상 판별용)
    memoRooms: new Map(), // 보고 있는 메모장 roomId -> 보기 시작 시각(분할보기로 최대 MEMO_MAX_OPEN개)
    drawRoomId: "", // 현재 보고 있는 그림판(실시간 동기화 대상 판별용)
    tableRoomId: "", // 현재 보고 있는 화이트보드 방
    tableJoinedAt: 0,
    logRoomId: "", // 현재 보고 있는 로그방(실시간 로그 대상 판별용)
    logChannelId: "", // 그 로그방이 속한 채널(채널 단위 피드라 따로 보관)
    dmUserId: "", // 지금 열어 둔 DM 상대 — 이 사람이 보낸 DM 은 받자마자 읽음 처리
    roomJoinedAt: 0, // 통화방 접속 시각(통계용 접속시간 누적)
    chatJoinedAt: 0, // 채팅방 보기 시작 시각(통계용)
    drawJoinedAt: 0, // 그림판 보기 시작 시각(통계용)
    mediaOn: {}, // 통계용 마이크/화면/소리공유 on 시작 시각. { mic, screen, sound } -> Date.now() 또는 0
  };

  clients.set(client.id, client);
  ipConnCounts.set(ip, ipCount + 1);
  logServer("client connected", client);
  socket.on("data", (chunk) => readFrames(client, chunk));
  socket.on("close", () => removeClient(client));
  socket.on("error", () => removeClient(client));
  send(client, { type: "hello", id: client.id, version: VERSION });
}

function handleClientError(error, socket) {
  if (!socket.writable) return;
  socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
}

// 메시지 폭주 방어: 토큰버킷. 정상 실시간 사용(최대 ~80/s)엔 걸리지 않고
// 초당 수백~수천 개를 쏟아붓는 플러드만 차단한다. 남는 토큰이 없으면 false.
function allowClientMessage(client) {
  const now = Date.now();
  client.msgTokens = Math.min(
    MSG_BUCKET_CAP,
    client.msgTokens + (now - client.msgTokenTs) * MSG_REFILL_PER_MS
  );
  client.msgTokenTs = now;
  if (client.msgTokens < 1) return false;
  client.msgTokens -= 1;
  return true;
}

function readFrames(client, chunk) {
  client.buffer = Buffer.concat([client.buffer, chunk]);

  while (client.buffer.length >= 2) {
    if (client.closed) return; // send() 가 송신 대기 초과로 닫은 연결의 남은 프레임은 처리하지 않는다
    const first = client.buffer[0];
    const second = client.buffer[1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) === 0x80;
    let length = second & 0x7f;
    let offset = 2;

    // RFC 6455: 클라이언트→서버 프레임은 반드시 마스킹되어야 한다.
    // 마스킹되지 않은 프레임은 비정상(비브라우저/공격) 클라이언트로 보고 연결을 끊는다.
    if (!masked) {
      closeClient(client);
      return;
    }

    if (length === 126) {
      if (client.buffer.length < 4) return;
      length = client.buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (client.buffer.length < 10) return;
      const big = client.buffer.readBigUInt64BE(2);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
        closeClient(client);
        return;
      }
      length = Number(big);
      offset = 10;
    }

    // 메모리 고갈 방어: 상한을 넘는 프레임을 선언하면 버퍼링하지 않고 즉시 끊는다.
    // 로그인 전에는 작은 상한만 허용한다(인증 없이 연결마다 12MB씩 쌓는 공격 차단).
    const maxBytes = client.userId ? MAX_MESSAGE_BYTES : MAX_PRE_AUTH_MESSAGE_BYTES;
    if (length > maxBytes) {
      logServer(`frame too large: ${length} bytes`, client);
      closeClient(client);
      return;
    }

    const frameLength = offset + 4 + length; // 마스킹 키 4바이트(마스킹 안 된 프레임은 위에서 끊었다)
    if (client.buffer.length < frameLength) return;

    const payload = Buffer.from(client.buffer.subarray(offset + 4, frameLength));
    const mask = client.buffer.subarray(offset, offset + 4);
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
    client.buffer = client.buffer.slice(frameLength);
    const fin = (first & 0x80) === 0x80;

    if (opcode === 8) {
      closeClient(client);
      return;
    }
    if (opcode === 9 || opcode === 10) { // ping/pong 은 무시하되 폭주는 막는다
      if (!allowClientMessage(client) && ++client.floodStrikes > MSG_FLOOD_CLOSE) { closeClient(client); return; }
      continue;
    }

    // 큰 메시지(예: 이미지 data URL)는 브라우저가 여러 프레임으로 쪼개 보낸다.
    // 연속(continuation) 프레임을 이어붙여 완성된 뒤에 처리한다.
    if (opcode === 0) {
      if (!Array.isArray(client.fragments)) continue; // 시작 없는 연속 프레임은 버린다.
      // 빈 조각은 바이트 합을 안 늘리고 배열만 키워 바이트 상한을 피해 메모리를 채운다 — 개수로도 막는다.
      if ((!fin && !payload.length) || client.fragments.length >= MAX_MESSAGE_FRAGMENTS) {
        logServer(`too many fragments: ${client.fragments.length}`, client);
        closeClient(client);
        return;
      }
      client.fragments.push(payload);
      client.fragmentBytes += payload.length;
    } else if (opcode === 1 || opcode === 2) {
      client.fragments = [payload];
      client.fragmentOpcode = opcode;
      client.fragmentBytes = payload.length;
    } else {
      continue;
    }

    // 연속 프레임 누적이 상한을 넘으면(조각내어 우회하는 메모리 고갈 시도) 끊는다.
    if (client.fragmentBytes > maxBytes) {
      logServer(`message too large: ${client.fragmentBytes} bytes`, client);
      client.fragments = null;
      client.fragmentBytes = 0;
      closeClient(client);
      return;
    }

    if (!fin) continue;

    const full = client.fragments.length === 1 ? client.fragments[0] : Buffer.concat(client.fragments);
    const op = client.fragmentOpcode;
    client.fragments = null;
    client.fragmentBytes = 0;

    // 메시지 폭주 방어: 완성된 데이터 메시지마다 속도를 검사한다(텍스트·바이너리 모두).
    // 초과 시 파싱/처리 없이 버리고, 지속되면 연결을 끊는다.
    if (!allowClientMessage(client)) {
      client.floodStrikes += 1;
      if (client.floodStrikes > MSG_FLOOD_CLOSE) {
        logServer("message flood: closing connection", client);
        closeClient(client);
        return;
      }
      continue;
    }
    client.floodStrikes = 0;

    if (op !== 1) continue; // 텍스트 메시지만 처리

    try {
      handleMessage(client, JSON.parse(full.toString("utf8")));
    } catch {
      send(client, { type: "error", message: "잘못된 메시지입니다." });
    }
  }
}

function handleMessage(client, message) {
  if (client.closed) return;
  // 방어: JSON 이 객체가 아니거나 type 이 문자열이 아니면 무시한다.
  if (!message || typeof message !== "object" || Array.isArray(message) || typeof message.type !== "string") {
    return;
  }
  // 로그인 전에는 인증/진단 메시지만 처리한다(pre-auth 공격 표면 축소).
  if (!client.userId && !PRE_AUTH_TYPES.has(message.type)) {
    send(client, { type: "error", message: "로그인이 필요합니다." });
    return;
  }

  if (handleAuthMessage(client, message)) return;
  if (handleAdminMessage(client, message)) return;
  if (handleChannelMessage(client, message)) return;
  if (handleChatMessage(client, message)) return;
  if (handleAiMessage(client, message)) return;
  if (handleMemoMessage(client, message)) return;
  if (handleDrawMessage(client, message)) return;
  if (handleTableMessage(client, message)) return;
  if (handleLogMessage(client, message)) return;
  if (handleDmMessage(client, message)) return;

  if (message.type === "join-room") {
    joinVoiceRoom(client, String(message.roomId || ""));
    return;
  }

  if (message.type === "leave-room") {
    leaveRoom(client, true);
    return;
  }

  if (message.type === "call:ring") {
    // 통화 중인 사람이 같은 채널 멤버를 통화로 부른다. 받는 사람 화면에 "참가 / 나중에" 알림이 뜬다(비영속).
    const room = rooms.get(client.roomId);
    const target = String(message.userId || "");
    if (!room || !client.userId || !target || target === client.userId) return;
    if (!store.isChannelMember(room.channelId, target, false) || !store.canAccessRoom(room.channelId, room.id, target, false)) return;
    const key = `${client.userId}>${target}`;
    const now = Date.now();
    if (now - (callRingAt.get(key) || 0) < CALL_RING_INTERVAL_MS) return;
    if (callRingAt.size > 2000) for (const [k, at] of callRingAt) if (now - at > CALL_RING_INTERVAL_MS) callRingAt.delete(k);
    callRingAt.set(key, now);
    const channel = store.getChannel(room.channelId);
    deliverToUser(target, {
      type: "call:ring",
      from: { id: client.userId, name: client.name || "" },
      roomId: room.id,
      roomName: room.name,
      channelId: room.channelId,
      channelName: channel?.name || "",
      count: room.clients.size,
    });
    return;
  }

  if (message.type === "media:intent") {
    // 화면/카메라/컴퓨터 사운드 공유 버튼 클릭 즉시 알림(비영속, 발신자 제외 릴레이). 실제 미디어 상태와 무관하다.
    const room = rooms.get(client.roomId);
    if (!room) return;
    const sound = String(message.sound || "");
    if (!["screenOn", "screenOff", "soundOn", "soundOff"].includes(sound)) return;
    setMediaOn(client, sound.startsWith("screen") ? "screen" : "sound", sound.endsWith("On"));
    for (const peerId of room.clients) {
      if (peerId === client.id) continue;
      send(clients.get(peerId), { type: "media:intent", sound });
    }
    return;
  }

  if (message.type === "stats:media") {
    if (message.kind === "mic") setMediaOn(client, "mic", Boolean(message.on));
    return;
  }

  if (
    message.type === "room:force-mute" ||
    message.type === "room:kick-user" ||
    message.type === "room:force-screen-off" ||
    message.type === "room:force-sound-off"
  ) {
    handleRoomModeration(client, message);
    return;
  }

  if (message.type === "client-log") {
    logClientEvent(client, message);
    return;
  }

  if (message.type === "signal") {
    const target = clients.get(String(message.target || ""));
    const signalKind = getSignalKind(message.data);
    if (!target || !client.roomId || target.roomId !== client.roomId) {
      logServer(`signal target missing kind=${signalKind} target=${String(message.target || "").slice(0, 64)}`, client);
      return;
    }
    // SDP·ICE 는 수십 KB 를 넘지 않는다. 큰 본문을 그대로 중계하면 상대의 송신 대기가 차서 서버가 그 연결을 끊는다.
    if (JSON.stringify(message.data ?? null).length > MAX_SIGNAL_BYTES) {
      logServer(`signal too large kind=${signalKind}`, client);
      return;
    }
    logServer(`signal kind=${signalKind} target=${target.id}`, client);
    send(target, {
      type: "signal",
      from: client.id,
      fromName: client.name,
      data: message.data,
    });
  }
}

// 로그인/회원가입 브루트포스 + scrypt CPU 소진 방어: IP당 창(window) 내 시도 상한.
// key 를 주면 IP 대신 그 키로 센다(예: 비밀번호 변경은 계정 기준).
function authRateLimited(client, key = client.ip) {
  const now = Date.now();
  let rec = authAttempts.get(key);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + AUTH_WINDOW_MS };
    authAttempts.set(key, rec);
  }
  rec.count += 1;
  return rec.count > AUTH_ATTEMPT_MAX;
}

function handleAuthMessage(client, message) {
  switch (message.type) {
    case "register": {
      if (!ALLOW_SIGNUP) {
        send(client, { type: "auth-error", action: "register", message: "이 서버는 새 가입을 받지 않습니다. 서버 주인에게 계정을 받아 주세요." });
        return true;
      }
      if (authRateLimited(client)) {
        send(client, { type: "auth-error", action: "register", message: "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요." });
        return true;
      }
      const result = store.createUser({
        username: message.username,
        password: message.password,
        displayName: message.displayName,
        email: message.email,
        avatar: message.avatar,
      });
      if (result.error) {
        send(client, { type: "auth-error", action: "register", message: result.error });
        return true;
      }
      finishAuth(client, result.user, "register");
      return true;
    }
    case "login": {
      if (authRateLimited(client)) {
        send(client, { type: "auth-error", action: "login", message: "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요." });
        return true;
      }
      const result = store.authenticate(message.username, message.password);
      if (result.error) {
        send(client, { type: "auth-error", action: "login", message: result.error });
        return true;
      }
      finishAuth(client, result.user, "login");
      return true;
    }
    case "auth-token": {
      const user = store.getUserByToken(message.token);
      if (!user) {
        send(client, { type: "auth-expired" });
        return true;
      }
      finishAuth(client, user, "resume", message.token);
      return true;
    }
    case "logout": {
      // 로그인 전 연결의 logout 은 할 일이 없다(매번 세션 파일 쓰기·전체 방송을 부르는 증폭 공격 통로였다).
      // 남의 토큰을 지우지 못하게 이 연결이 쓰는 토큰만 폐기한다.
      if (!client.userId) return true;
      if (client.authToken) store.destroySession(client.authToken);
      leaveRoom(client, false);
      client.userId = "";
      client.authToken = "";
      client.isAdmin = false;
      client.name = "Guest";
      client.dmUserId = "";
      dropLostViews(client);
      broadcastPresence();
      return true;
    }
    case "change-password": {
      if (!client.userId) {
        send(client, { type: "auth-error", action: "change-password", message: "로그인이 필요합니다." });
        return true;
      }
      // 틀린 현재 비밀번호마다 scrypt 가 돌아 이벤트 루프를 막고, 탈취한 세션으로 비밀번호를 추측할 수 있다 — 계정 기준으로 제한.
      if (authRateLimited(client, `change-password:${client.userId}`)) {
        send(client, { type: "auth-error", action: "change-password", message: "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요." });
        return true;
      }
      const result = store.changePassword(client.userId, message.oldPassword, message.newPassword, client.authToken);
      if (result.error) {
        send(client, { type: "auth-error", action: "change-password", message: result.error });
        return true;
      }
      // 다른 세션으로 접속해 있던 연결도 끊는다(재접속하면 토큰이 없어져 로그인 화면으로 간다).
      for (const c of clients.values()) {
        if (c !== client && c.userId === client.userId && c.authToken !== client.authToken) closeClient(c);
      }
      send(client, { type: "auth-ok", action: "change-password", user: store.sanitizeUser(result.user) });
      return true;
    }
    case "update-profile": {
      if (!client.userId) {
        send(client, { type: "auth-error", action: "update-profile", message: "로그인이 필요합니다." });
        return true;
      }
      const result = store.updateProfile(client.userId, {
        displayName: message.displayName,
        avatar: message.avatar,
        banner: message.banner,
        bannerGradient: message.bannerGradient,
        email: message.email,
      });
      if (result.error) {
        send(client, { type: "auth-error", action: "update-profile", message: result.error });
        return true;
      }
      client.name = result.user.displayName;
      send(client, { type: "auth-ok", action: "update-profile", user: store.sanitizeUser(result.user) });
      // 닉네임/프로필 변경은 여러 채널의 멤버 표시에 영향 → 접속자 전원 채널 목록 갱신.
      refreshChannelsForAll();
      broadcastPresence();
      return true;
    }
    default:
      return false;
  }
}

function finishAuth(client, user, action, existingToken) {
  // 같은 연결에서 다른 계정으로 로그인하면 앞 계정의 통화방·보기 상태가 남아 강퇴·정지 대상에서 빠진다.
  if (client.userId && client.userId !== user.id) leaveAllViews(client);
  const token = existingToken || store.createSession(user.id);
  client.authToken = token;
  client.userId = user.id;
  client.isAdmin = Boolean(user.isAdmin);
  client.name = user.displayName;
  store.recordConnection(user.id, client.ip, action === "resume" ? "connect" : action);
  logServer(`auth ${action} user=${user.username} code=#${user.code} ip=${client.ip}`, client);
  send(client, { type: "auth-ok", action, token, user: store.sanitizeUser(user) });
  sendChannels(client);
  broadcastPresence();
}

function handleAdminMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("admin:")) return false;
  if (!client.isAdmin) {
    send(client, { type: "admin-error", message: "관리자 권한이 없습니다." });
    return true;
  }
  switch (message.type) {
    case "admin:list-users":
      sendAdminUsers(client);
      return true;
    case "admin:set-admin": {
      const result = store.setAdmin(message.userId, message.value);
      if (result.error) {
        send(client, { type: "admin-error", message: result.error });
        return true;
      }
      notifyUserUpdate(message.userId);
      sendAdminUsers(client);
      return true;
    }
    case "admin:set-code": {
      const result = store.setUserCode(message.userId, message.code);
      if (result.error) {
        send(client, { type: "admin-error", message: result.error });
        return true;
      }
      notifyUserUpdate(message.userId);
      sendAdminUsers(client);
      return true;
    }
    case "admin:create-user": {
      const result = store.createUser({ username: message.username, password: message.password, displayName: message.displayName });
      if (result.error) {
        send(client, { type: "admin-error", message: result.error });
        return true;
      }
      // 만들면서 미리 채널에 넣어 둔다.
      for (const id of Array.isArray(message.channelIds) ? message.channelIds : []) {
        if (!store.addMember(String(id), result.user.id).error) notifyChannelMembers(String(id));
      }
      sendAdminUsers(client);
      return true;
    }
    case "admin:delete-user": {
      const userId = String(message.userId || "");
      const result = store.deleteUser(userId);
      if (result.error) {
        send(client, { type: "admin-error", message: result.error });
        return true;
      }
      kickUser(userId);
      for (const id of result.channelIds) notifyChannelMembers(id);
      sendAdminUsers(client);
      return true;
    }
    case "admin:set-member": {
      const channelId = String(message.channelId || "");
      const userId = String(message.userId || "");
      if (!store.findById(userId)) {
        send(client, { type: "admin-error", message: "유저를 찾을 수 없습니다." });
        return true;
      }
      const result = message.value ? store.addMember(channelId, userId) : store.removeMember(channelId, userId);
      if (result.error) {
        send(client, { type: "admin-error", message: result.error });
        return true;
      }
      // channel:kick 과 같이, 빠진 유저는 채널 방에서 내보내고 목록을 갱신한다.
      for (const c of clients.values()) {
        if (c.userId !== userId) continue;
        if (!message.value) forceLeaveChannelRooms(c, channelId);
        sendChannels(c);
      }
      notifyChannelMembers(channelId);
      sendAdminUsers(client);
      return true;
    }
    case "admin:get-ai-prompt":
      send(client, { type: "admin-ai-prompt", prompt: store.getAiGlobalPrompt() });
      return true;
    case "admin:set-ai-prompt": {
      const prompt = store.setAiGlobalPrompt(message.prompt);
      send(client, { type: "admin-ai-prompt", prompt, saved: true });
      return true;
    }
    default:
      return false;
  }
}

function kickUser(userId) {
  for (const c of [...clients.values()]) {
    if (c.userId !== userId) continue;
    send(c, { type: "auth-expired" });
    closeClient(c);
  }
}

// ===== 호스트(서버 앱·CLI) =====
// server-app/core.js 가 띄웠을 때(ACCORD_HOST=1)만 열리는 IPC 채널이다. 네트워크로는 노출되지 않는다.
// 서버 앱은 Electron utilityProcess(process.parentPort), CLI 는 child_process.fork(process.send).
// 관리자보다 약한 "서버 주인" 권한: 계정 목록(IP·접속 기록·이메일 제외)을 보고, 계정을 만들고,
// 관리자가 아닌 계정의 비밀번호 재설정·삭제만 한다. 관리자 지정·코드 변경·관리자 계정 수정은 못 한다.
const HOST_PORT = process.env.ACCORD_HOST === "1" ? process.parentPort || (process.send ? process : null) : null;
function hostSend(msg) {
  if (HOST_PORT === process) process.connected && process.send(msg);
  else HOST_PORT?.postMessage(msg);
}
if (HOST_PORT) {
  HOST_PORT.on("message", (event) => {
    const msg = HOST_PORT === process ? event : event?.data;
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("host:")) return;
    let reply;
    try {
      reply = handleHostRequest(msg);
    } catch (error) {
      reply = { error: error.message };
    }
    hostSend({ ...reply, replyTo: msg.id });
    if (msg.type === "host:shutdown") shutdown();
  });
  // 부모(CLI)가 죽으면 고아로 남지 않게 저장하고 끈다. utilityProcess 는 부모와 함께 정리된다.
  if (HOST_PORT === process) process.on("disconnect", shutdown);
}

function handleHostRequest(msg) {
  const hostUser = (id) => {
    const user = store.findById(String(id || ""));
    return user && !user.isAdmin ? user : null; // 관리자 계정은 호스트가 못 건드린다
  };
  switch (msg.type) {
    case "host:status":
      return { online: onlineUserIds().length };
    case "host:list-users":
      return { users: store.listHostUsers() };
    case "host:create-user": {
      const result = store.createUser({ username: msg.username, password: msg.password, displayName: msg.displayName, hostCreated: true });
      return result.error ? { error: result.error } : { users: store.listHostUsers() };
    }
    case "host:set-password": {
      const user = hostUser(msg.userId);
      if (!user) return { error: "관리자 계정은 여기서 바꿀 수 없습니다." };
      const result = store.resetPassword(user.id, msg.password);
      if (result.error) return { error: result.error };
      kickUser(user.id);
      return { ok: true };
    }
    case "host:delete-user": {
      const user = hostUser(msg.userId);
      if (!user) return { error: "관리자 계정은 여기서 지울 수 없습니다." };
      const result = store.deleteUser(user.id);
      if (result.error) return { error: result.error };
      kickUser(user.id);
      for (const id of result.channelIds) notifyChannelMembers(id);
      return { users: store.listHostUsers() };
    }
    case "host:shutdown":
      return { ok: true };
    default:
      return { error: `알 수 없는 요청: ${msg.type}` };
  }
}

// 디바운스로 미뤄 둔 저장(메모·그림판·화이트보드·통계)을 지금 쓰고 끈다. 그냥 죽이면 마지막 1~2초 편집이 날아간다.
let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const [roomId, s] of statsCache) {
    if (!s.saveTimer) continue;
    clearTimeout(s.saveTimer);
    safePersist("통계", () => store.saveRoomStats(roomId, { totalMs: s.totalMs, users: s.users }));
  }
  for (const [roomId, d] of memoDocs) if (d.saveTimer) flushMemoPersist(roomId, d.saveBy);
  for (const [roomId, d] of drawDocs) if (d.saveTimer) flushDrawPersist(roomId);
  for (const [roomId, d] of tableDocs) {
    if (!d.saveTimer) continue;
    clearTimeout(d.saveTimer);
    safePersist("화이트보드", () => store.saveTable(roomId, d.doc));
  }
  process.exit(code);
}
process.on("SIGTERM", () => shutdown());
process.on("SIGHUP", () => shutdown());
// 마지막 수단: 처리 못 한 예외로 죽기 전에 미뤄 둔 편집을 내리고 실패 코드로 끝낸다(감시 쪽이 다시 띄우게).
process.on("uncaughtException", (error) => {
  console.error(`[${new Date().toISOString()}] 처리하지 못한 예외:`, error);
  shutdown(1);
  process.exit(1); // 이미 종료 중이었다면 shutdown 이 바로 돌아오므로 여기서 끝낸다
});
// 호스트 아래서는 터미널 Ctrl+C 가 자식에게도 가므로 무시하고, 호스트가 IPC 로 끄게 둔다(안 그러면 죽은 줄 알고 재시작한다).
process.on("SIGINT", HOST_PORT ? () => {} : () => shutdown());

// 유휴 연결이 NAT·프록시·OS 타임아웃으로 끊기지 않도록 주기적으로 ping 프레임(opcode 9)을 보낸다.
// 브라우저 WebSocket은 자동으로 pong으로 응답하고, 서버는 pong(opcode 10)을 무시한다.
const PING_FRAME = Buffer.from([0x89, 0x00]);
setInterval(() => {
  for (const client of clients.values()) {
    if (client.closed || !client.socket.writable) continue;
    try {
      client.socket.write(PING_FRAME);
    } catch {
      /* 다음 write 실패는 socket 'error'/'close'에서 정리된다 */
    }
  }
}, 25000).unref();

// 인증 시도 집계(authAttempts)의 만료 항목을 주기적으로 정리해 메모리 누수를 막는다.
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of authAttempts) {
    if (now > rec.resetAt) authAttempts.delete(ip);
  }
}, AUTH_WINDOW_MS).unref();

// ===== 채널 메시지 =====
function handleChannelMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("channel:")) return false;
  if (!client.userId) {
    send(client, { type: "channel-error", message: "로그인이 필요합니다." });
    return true;
  }
  switch (message.type) {
    case "channel:list":
      sendChannels(client);
      return true;
    case "channel:create": {
      const result = store.createChannel(client.userId, message.name, String(message.template || ""));
      if (result.error) return channelError(client, result.error);
      logServer(`channel create name=${result.channel.name} invite=${result.channel.inviteCode}`, client);
      sendChannels(client);
      send(client, { type: "channel-selected", channelId: result.channel.id });
      // 관리자는 모든 채널을 보므로, 접속 중인 다른 관리자에게도 새 채널을 즉시 반영한다.
      notifyAdmins(client.id);
      return true;
    }
    case "channel:join": {
      // 초대 코드(6자리) 무차별 대입 방어: 로그인 시도와 같은 IP당 시도 상한을 쓴다.
      if (authRateLimited(client)) return channelError(client, "시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.");
      // 새로 들어온 경우에만 로그를 남기기 위해 참가 전 멤버 여부를 확인한다.
      const target = store.getChannelByInvite(message.code);
      const wasMember = target ? store.isChannelMember(target.id, client.userId) : false;
      const result = store.joinChannelByCode(client.userId, message.code);
      if (result.error) return channelError(client, result.error);
      logServer(`channel join name=${result.channel.name}`, client);
      notifyChannelMembers(result.channel.id);
      if (!wasMember) logChannelEvent(result.channel.id, client, "member-join", {});
      send(client, { type: "channel-selected", channelId: result.channel.id });
      return true;
    }
    case "channel:leave": {
      const result = store.removeMember(message.channelId, client.userId);
      if (result.error) return channelError(client, result.error);
      forceLeaveChannelRooms(client, message.channelId);
      sendChannels(client);
      notifyChannelMembers(message.channelId);
      return true;
    }
    case "channel:rename":
      return ownerAction(client, message.channelId, () => {
        const r = store.renameChannel(message.channelId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:delete":
      return ownerAction(client, message.channelId, () => {
        const channel = store.getChannel(message.channelId);
        if (!channel) return channelError(client, "채널을 찾을 수 없습니다.");
        // 다른 멤버가 남아 있으면 삭제 불가(창설자 혼자일 때만).
        if (channel.members.length > 1) {
          return channelError(client, "다른 멤버가 있는 채널은 삭제할 수 없습니다. 먼저 모두 내보내세요.");
        }
        const memberIds = channel.members.slice();
        // 채널 방들의 실시간 접속 종료
        for (const room of channel.rooms) { evictRoom(room.id); discardRoomState(room.id); }
        store.deleteChannel(message.channelId);
        for (const c of clients.values()) {
          if (c.userId && memberIds.includes(c.userId)) sendChannels(c);
        }
        // 삭제한 본인(멤버가 아닌 관리자일 수 있음)과 다른 관리자 목록도 갱신
        sendChannels(client);
        notifyAdmins(client.id);
        return true;
      });
    case "channel:add-room":
      return roomManageAction(client, message.channelId, () => {
        const r = store.addRoom(message.channelId, message.name, message.roomType, message.parentGroupId);
        if (r.error) return channelError(client, r.error);
        // 화이트보드 md 파일 "메모방으로 만들기" — 처음 내용을 함께 받는다(길이는 saveMemo 가 자른다).
        if (r.room.type === "memo" && typeof message.text === "string" && message.text) store.saveMemo(r.room.id, normalizeMemoNewlines(message.text), client.userId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:add-room-group":
      return roomManageAction(client, message.channelId, () => {
        const r = store.addRoomGroup(message.channelId, message.name, message.parentGroupId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:rename-room-group":
      return roomManageAction(client, message.channelId, () => {
        const r = store.renameRoomGroup(message.channelId, message.groupId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-room-group":
      return roomManageAction(client, message.channelId, () => {
        const r = store.removeRoomGroup(message.channelId, message.groupId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:reorder-room-layout":
      return roomManageAction(client, message.channelId, () => {
        const r = store.reorderRoomLayout(message.channelId, message.layout);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-room":
      return roomManageAction(client, message.channelId, () => {
        const r = store.removeRoom(message.channelId, message.roomId);
        if (r.error) return channelError(client, r.error);
        evictRoom(message.roomId);
        discardRoomState(message.roomId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:rename-room":
      return renameRoomAction(client, message.channelId, () => {
        const r = store.renameRoom(message.channelId, message.roomId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-room-limit":
      return ownerAction(client, message.channelId, () => {
        const r = store.setRoomLimit(message.channelId, message.roomId, message.limit);
        if (r.error) return channelError(client, r.error);
        // 이미 열려 있는 실시간 방에도 새 정원을 반영한다.
        const live = rooms.get(message.roomId);
        if (live) live.limit = roomLimitOf(r.room);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-room-readonly":
      return ownerAction(client, message.channelId, () => {
        const r = store.setRoomReadOnly(message.channelId, message.roomId, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:room-stats":
      return ownerAction(client, message.channelId, () => {
        const found = store.findRoom(message.roomId);
        if (!found || found.channel.id !== message.channelId) return channelError(client, "방을 찾을 수 없습니다.");
        const snap = roomStatsSnapshot(message.roomId, found.room.type);
        send(client, { type: "channel:room-stats", roomId: message.roomId, roomType: found.room.type, totalMs: snap.totalMs, users: snap.users });
        return true;
      });
    case "channel:kick":
      return ownerAction(client, message.channelId, () => {
        const r = store.removeMember(message.channelId, message.userId);
        if (r.error) return channelError(client, r.error);
        // 쫓겨난 유저를 채널 방에서 강제로 내보내고, 그의 목록을 갱신한다.
        for (const c of clients.values()) {
          if (c.userId === message.userId) {
            forceLeaveChannelRooms(c, message.channelId);
            sendChannels(c);
          }
        }
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-manager":
      return creatorAction(client, message.channelId, () => {
        const r = store.setManager(message.channelId, message.userId, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        refreshRoomAccess(message.channelId, message.userId); // 대표자에서 내려가면 못 보게 된 방에서 내보낸다
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-icon":
      return ownerAction(client, message.channelId, () => {
        const r = store.setChannelIcon(message.channelId, message.icon);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-ai":
      return ownerAction(client, message.channelId, () => {
        store.setAiConfig(message.channelId, { keys: message.keys, model: message.model });
        aiModelCache.delete(message.channelId);
        notifyChannelMembers(message.channelId); // aiConfig 가 channelSummary 로 다시 나감
        // 이 채널 AI방을 보고 있는 사람에게 갱신된 설정을 즉시 반영
        const channel = store.getChannel(message.channelId);
        for (const room of channel?.rooms || []) {
          if (room.type === "ai") broadcastAi(room.id, { type: "ai:config", roomId: room.id, config: store.getAiConfig(message.channelId) });
        }
        return true;
      });
    case "channel:create-role":
      return ownerAction(client, message.channelId, () => {
        const r = store.createRole(message.channelId, message.name);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:update-role":
      return ownerAction(client, message.channelId, () => {
        const r = store.updateRole(message.channelId, message.roleId, {
          name: message.name, color: message.color, manageEmoji: message.manageEmoji,
          addEmoji: message.addEmoji, removeEmoji: message.removeEmoji,
          useEmoji: message.useEmoji, attachFile: message.attachFile,
          renameRoom: message.renameRoom, manageFont: message.manageFont,
          manageRooms: message.manageRooms,
        });
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-perms":
      return ownerAction(client, message.channelId, () => {
        const r = store.setChannelPerms(message.channelId, {
          emojiUseRestricted: message.emojiUseRestricted,
          attachRestricted: message.attachRestricted,
        });
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-user-perm":
      return ownerAction(client, message.channelId, () => {
        const r = store.setUserPerm(message.channelId, message.userId, message.cap, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:delete-role":
      return ownerAction(client, message.channelId, () => {
        const r = store.deleteRole(message.channelId, message.roleId);
        if (r.error) return channelError(client, r.error);
        refreshRoomAccess(message.channelId); // 역할로만 들어갈 수 있던 방에 남은 사람을 내보낸다
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-role-member":
      return ownerAction(client, message.channelId, () => {
        const r = store.setRoleMember(message.channelId, message.roleId, message.userId, Boolean(message.value));
        if (r.error) return channelError(client, r.error);
        // 권한이 바뀐 유저의 방 목록(접근 가능 방)이 달라질 수 있으니 대상 유저도 강제 정리 후 갱신.
        refreshRoomAccess(message.channelId, message.userId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-room-perm":
      return ownerAction(client, message.channelId, () => {
        const value = message.value === null || message.value === undefined ? null : Boolean(message.value);
        const r = store.setRoomPerm(message.channelId, message.roomId, message.kind, message.targetId, message.perm, value);
        if (r.error) return channelError(client, r.error);
        // 접근 권한이 바뀌면 이미 방에 접속 중인, 이제 권한 없는 유저를 내보낸다.
        refreshRoomAccess(message.channelId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:clear-room-perm":
      return ownerAction(client, message.channelId, () => {
        const r = store.clearRoomPerm(message.channelId, message.roomId, message.kind, message.targetId);
        if (r.error) return channelError(client, r.error);
        refreshRoomAccess(message.channelId);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:add-emoji":
      return emojiAddAction(client, message.channelId, () => {
        if (!store.isUploadOwner(message.url, client.userId)) return channelError(client, "직접 올린 이미지만 이모지로 등록할 수 있습니다.");
        const r = store.addEmoji(message.channelId, message.name, message.url);
        if (r.error) return channelError(client, r.error);
        logServer(`emoji add name=:${r.emoji.name}: channel=${message.channelId}`, client);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-emoji":
      return emojiRemoveAction(client, message.channelId, () => {
        const r = store.removeEmoji(message.channelId, message.emojiId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:add-font":
      return fontManageAction(client, message.channelId, () => {
        if (!store.isUploadOwner(message.url, client.userId)) return channelError(client, "직접 올린 파일만 글꼴로 등록할 수 있습니다.");
        const r = store.addFont(message.channelId, message.name, message.url);
        if (r.error) return channelError(client, r.error);
        logServer(`font add name=${r.font.name} channel=${message.channelId}`, client);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:set-font-meta":
      return fontManageAction(client, message.channelId, () => {
        const r = store.setFontMeta(message.channelId, message.fontId, { family: message.family, weightText: message.weightText });
        if (r.error) return channelError(client, r.error);
        logServer(`font meta name=${r.font.name} family=${r.font.family || ""} weight=${r.font.weightText || ""} channel=${message.channelId}`, client);
        notifyChannelMembers(message.channelId);
        return true;
      });
    case "channel:remove-font":
      return fontManageAction(client, message.channelId, () => {
        const r = store.removeFont(message.channelId, message.fontId);
        if (r.error) return channelError(client, r.error);
        notifyChannelMembers(message.channelId);
        return true;
      });
    default:
      return false;
  }
}

// 권한 변경 후, 해당 채널의 방에 접속(통화)해 있으나 이제 접근 권한이 없는 유저를 내보낸다.
// onlyUserId 를 주면 그 유저만 검사한다.
function refreshRoomAccess(channelId, onlyUserId = "") {
  const channel = store.getChannel(channelId);
  if (!channel) return;
  for (const c of clients.values()) {
    if (!c.userId || !c.roomId) continue;
    if (onlyUserId && c.userId !== onlyUserId) continue;
    const room = rooms.get(c.roomId);
    if (!room || room.channelId !== channelId) continue;
    if (!store.canAccessRoom(channelId, c.roomId, c.userId, c.isAdmin)) {
      leaveRoom(c, true);
    }
  }
}

function channelError(client, messageText) {
  send(client, { type: "channel-error", message: messageText });
  return true;
}

function ownerAction(client, channelId, fn) {
  if (!store.isChannelOwner(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "대표자(또는 관리자)만 할 수 있습니다.");
  }
  return fn();
}

function creatorAction(client, channelId, fn) {
  if (!store.isChannelCreator(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "채널 창설자(또는 관리자)만 할 수 있습니다.");
  }
  return fn();
}

// 이모지 추가(업로드): 대표·관리자 또는 addEmoji 역할 보유자만.
function emojiAddAction(client, channelId, fn) {
  if (!store.canAddEmoji(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "이모지를 추가할 권한이 없습니다.");
  }
  return fn();
}
// 이모지 삭제: 대표·관리자 또는 removeEmoji 역할 보유자만.
function emojiRemoveAction(client, channelId, fn) {
  if (!store.canRemoveEmoji(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "이모지를 삭제할 권한이 없습니다.");
  }
  return fn();
}
// 방 이름 변경: 대표·관리자 또는 renameRoom 역할 보유자만.
function renameRoomAction(client, channelId, fn) {
  if (!store.canRenameRoom(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "방 이름을 변경할 권한이 없습니다.");
  }
  return fn();
}
// 방·그룹 추가/삭제/순서 변경: 대표·관리자 또는 manageRooms 권한 보유자만.
function roomManageAction(client, channelId, fn) {
  if (!store.canManageRooms(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "방을 관리할 권한이 없습니다.");
  }
  return fn();
}
// 공유 글꼴 업로드·삭제: 대표·관리자 또는 manageFont 역할 보유자만.
function fontManageAction(client, channelId, fn) {
  if (!store.canManageFont(channelId, client.userId, client.isAdmin)) {
    return channelError(client, "글꼴을 관리할 권한이 없습니다.");
  }
  return fn();
}

function sendChannels(client) {
  const channels = store.listChannelsForUser(client.userId, client.isAdmin).map(expandChannel);
  send(client, { type: "channels", channels, me: client.userId, isAdmin: Boolean(client.isAdmin) });
}

function expandChannel(summary) {
  const managerSet = new Set(summary.managerIds || []);
  return {
    ...summary,
    members: summary.memberIds.map((id) => {
      const u = store.findById(id);
      const base = u
        ? { id: u.id, displayName: u.displayName || u.username || `유저#${u.code}`, code: u.code, avatar: u.avatar, banner: u.banner || "", bannerGradient: u.bannerGradient || "", isAdmin: Boolean(u.isAdmin) }
        : { id, displayName: "(삭제된 계정)", code: "----", avatar: "", banner: "", bannerGradient: "", isAdmin: false };
      base.isManager = managerSet.has(id);
      base.isCreator = id === summary.ownerId;
      return base;
    }),
  };
}

function refreshChannelsForAll() {
  for (const c of clients.values()) if (c.userId) sendChannels(c);
}

// 채널 멤버(및 관리자) 중 접속자에게 채널 목록을 다시 보낸다.
function notifyChannelMembers(channelId) {
  // 멤버·권한이 바뀌었으니 강퇴되거나 권한을 잃은 연결이 보던 방의 실시간 전달부터 끊는다.
  for (const c of clients.values()) dropLostViews(c);
  const channel = store.getChannel(channelId);
  if (!channel) return;
  for (const c of clients.values()) {
    if (!c.userId) continue;
    if (c.isAdmin || channel.members.includes(c.userId)) sendChannels(c);
  }
}

function canViewRoom(client, roomId) {
  const found = client.userId ? store.findRoom(roomId) : null;
  return Boolean(found) &&
    store.isChannelMember(found.channel.id, client.userId, client.isAdmin) &&
    store.canAccessRoom(found.channel.id, roomId, client.userId, client.isAdmin);
}

// 메모·그림판·AI·채팅·로그 실시간 전달은 "지금 보고 있는 방" 기준이라, 강퇴·권한 회수·로그아웃 뒤에도
// 그 상태가 남아 있으면 계속 받게 된다. 볼 권한이 없어진 방에서는 내보낸다.
function dropLostViews(client) {
  const lost = (roomId) => Boolean(roomId) && !canViewRoom(client, roomId);
  if (lost(client.chatRoomId)) leaveChatView(client);
  if (lost(client.aiRoomId)) leaveAiView(client);
  for (const roomId of [...client.memoRooms.keys()]) if (lost(roomId)) leaveMemo(client, roomId);
  if (lost(client.drawRoomId)) leaveDraw(client);
  if (lost(client.tableRoomId)) leaveTable(client);
  if (lost(client.logRoomId)) {
    client.logRoomId = "";
    client.logChannelId = "";
  }
}

// 접속 중인 관리자 전원(선택적으로 한 명 제외)에게 채널 목록을 다시 보낸다.
// 관리자는 모든 채널을 볼 수 있으므로, 채널 생성/삭제 시 목록을 즉시 맞춘다.
function notifyAdmins(exceptClientId = "") {
  for (const c of clients.values()) {
    if (c.userId && c.isAdmin && c.id !== exceptClientId) sendChannels(c);
  }
}

// 특정 통화방의 모든 접속자를 강제로 내보낸다(방 삭제/채널 삭제 시).
// 지운 방을 보던 연결과 메모리 문서를 저장 없이 버린다. 남겨 두면 보기를 정리할 때의 저장·통계가 방금 지운 파일을 다시 만든다.
function discardRoomState(roomId) {
  for (const c of clients.values()) {
    c.memoRooms.delete(roomId);
    if (c.drawRoomId === roomId) { c.drawRoomId = ""; c.drawJoinedAt = 0; }
    if (c.tableRoomId === roomId) { c.tableRoomId = ""; c.tableJoinedAt = 0; c.tableCursor = null; }
    if (c.chatRoomId === roomId) { c.chatRoomId = ""; c.chatJoinedAt = 0; }
    if (c.aiRoomId === roomId) c.aiRoomId = "";
  }
  for (const docs of [memoDocs, drawDocs, tableDocs, statsCache]) {
    const d = docs.get(roomId);
    if (d?.saveTimer) clearTimeout(d.saveTimer);
    docs.delete(roomId);
  }
  aiDrafts.delete(roomId);
}

function evictRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  for (const clientId of [...room.clients]) {
    const c = clients.get(clientId);
    if (c) {
      leaveRoom(c, true);
    }
  }
  rooms.delete(roomId);
}

// 특정 클라이언트가 해당 채널의 통화방에 있으면 내보낸다.
function forceLeaveChannelRooms(client, channelId) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  if (room && room.channelId === channelId) {
    leaveRoom(client, true);
  }
}
