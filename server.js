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

loadServerEnvFiles();
store.init();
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
const PORT = Number(process.env.PORT || 25565);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_HOST = cleanHost(process.env.PUBLIC_HOST || "");
const PUBLIC_URL = cleanPublicUrl(process.env.PUBLIC_URL || "", PUBLIC_HOST, PORT);
const REQUIRE_HTTPS = process.env.VOICE_CHAT_REQUIRE_HTTPS === "1" || process.env.HTTPS === "1";
// nginx 같은 리버스 프록시 뒤에서만 1 로 둔다: 루프백 연결의 X-Real-IP 를 실제 접속 IP로 쓴다(IP별 제한용).
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
// 0 이면 새 가입을 막는다(서버 주인이 서버 앱/CLI 로 미리 만든 계정만 로그인).
const ALLOW_SIGNUP = process.env.ALLOW_SIGNUP !== "0";
const MAX_ROOM_LIMIT = 8;
const CALL_RING_INTERVAL_MS = 20000; // 같은 사람을 다시 부르기까지 최소 간격
const callRingAt = new Map(); // "부른 사람>받는 사람" → 마지막으로 부른 시각
const MEMO_SEARCH_PER_SEC = 4; // memo:search 는 키 입력 · 미리보기마다 온다(요청마다 채널 메모 파일을 읽는다)
const memoSearchWindow = new Map(); // userId → { start, count }
const MEMO_MAX_OPEN = 2; // 분할보기로 한 연결이 동시에 볼 수 있는 메모 수
const PUBLIC_DIR = path.join(__dirname, "public");

// ─── 보안/남용 방지 상한 ─────────────────────────────────
// 외부 공격(메모리 고갈·연결/메시지 폭주·브루트포스)에 대한 서버측 방어값.
const MAX_MESSAGE_BYTES = 12 * 1024 * 1024; // WebSocket 단일 메시지 최대 크기(그림판 문서 8MB 여유 포함)
const MAX_PRE_AUTH_MESSAGE_BYTES = 512 * 1024; // 로그인 전 메시지 최대 크기(가입 시 프로필 이미지 400KB 포함)
const MAX_SIGNAL_BYTES = 1024 * 1024; // 통화 시그널(SDP·ICE) 본문 최대 크기 — 공유를 껐다 켤 때마다 m-section 이 쌓여 SDP 가 수백 KB 까지 커질 수 있다
const MAX_MESSAGE_FRAGMENTS = 4096; // 한 메시지를 이루는 조각 프레임 수 상한(브라우저는 큰 메시지도 이보다 훨씬 적게 쪼갠다)
const MAX_SEND_BUFFER_BYTES = 64 * 1024 * 1024; // 안 읽고 쌓아두는 클라이언트의 송신 대기 상한(메모리 고갈 방어, 멤버 프로필 이미지가 큰 채널 목록 여유 포함)
const MAX_UPLOADS_PER_USER = 3;             // 사용자당 동시 업로드 수(업로드는 메모리에 모았다 저장한다)
const MAX_CONN_PER_IP = 24;                 // 같은 IP 동시 연결 상한(여러 탭/기기 허용, 폭주는 차단)
const MAX_TOTAL_CLIENTS = 500;              // 전체 동시 연결 상한(백스톱)
const MSG_BUCKET_CAP = 600;                 // 메시지 토큰버킷 용량(순간 폭주 허용치)
const MSG_REFILL_PER_MS = 0.3;              // 초당 300개 리필(정상 실시간 사용은 최대 ~80/s)
const MSG_FLOOD_CLOSE = 1500;              // 이 수치를 넘게 초과 전송하면 연결을 끊는다
const AUTH_ATTEMPT_MAX = 20;               // IP당 창(window) 내 로그인/회원가입 시도 상한
const AUTH_WINDOW_MS = 60 * 1000;          // 인증 시도 집계 창
// 채팅에 gif 사이트 페이지 링크(확장자 없음, 예: klipy.com/gifs/...)를 붙였을 때 썸네일을 보여주기 위해
// og:image 메타를 대신 가져와주는 프록시. 임의 URL을 서버가 fetch하면 SSRF(내부망 접근)로 악용될 수 있어
// 알려진 gif 사이트 호스트만 https로 허용한다.
const LINK_PREVIEW_HOSTS = new Set(["klipy.com", "www.klipy.com", "tenor.com", "www.tenor.com", "giphy.com", "www.giphy.com"]);
const LINK_PREVIEW_MAX_BYTES = 512 * 1024;
const LINK_PREVIEW_TIMEOUT_MS = 4000;
// 학교·회사망 모드: 링크 미리보기 요청만 인증서 검사를 끈다(전역 NODE_TLS_REJECT_UNAUTHORIZED=0 은 AI 호출의 API 키까지 노출시킨다).
const LINK_PREVIEW_INSECURE = process.env.ACCORD_INSECURE_LINK_PREVIEW === "1";
// 로그인 전(pre-auth)에 허용하는 메시지 타입. 그 외는 로그인해야 처리한다.
const PRE_AUTH_TYPES = new Set(["register", "login", "auth-token", "logout", "client-log"]);
// 로그인 브라우저 연결의 Origin 검증에 추가로 허용할 오리진(쉼표 구분, 예: 리버스 프록시 도메인).
const EXTRA_WS_ORIGINS = new Set(
  String(process.env.ALLOW_WS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);
const ipConnCounts = new Map(); // ip -> 동시 연결 수
const authAttempts = new Map(); // ip -> { count, resetAt }
const activeUploads = new Map(); // userId -> 진행 중인 업로드 수
const CERT_FILE = path.resolve(process.env.SSL_CERT_FILE || path.join(__dirname, ".cert", "cert.pem"));
const KEY_FILE = path.resolve(process.env.SSL_KEY_FILE || path.join(__dirname, ".cert", "key.pem"));
const CERT_DIR = path.dirname(CERT_FILE);

const clients = new Map();
const rooms = new Map();

// ===== 방 통계 =====
// memoDocs/drawDocs와 같은 패턴: roomId -> { totalMs, users, saveTimer } 메모리 캐시 + 디바운스 저장.
const statsCache = new Map();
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

function sendAdminUsers(client) {
  const channels = store.listChannelsForUser("", true).map(({ id, name, ownerId, memberIds }) => ({ id, name, ownerId, memberIds }));
  send(client, { type: "admin-users", users: store.listUsers(), online: onlineUserIds(), channels });
}

function onlineUserIds() {
  const ids = new Set();
  for (const c of clients.values()) if (c.userId) ids.add(c.userId);
  return [...ids];
}

// 관리자 지정/코드 변경 등으로 계정이 바뀌면, 접속 중인 해당 유저 클라이언트에 즉시 반영한다.
function notifyUserUpdate(userId) {
  const user = store.findById(userId);
  if (!user) return;
  const payload = { type: "account-updated", user: store.sanitizeUser(user) };
  for (const c of clients.values()) {
    if (c.userId !== userId) continue;
    c.name = user.displayName;
    c.isAdmin = Boolean(user.isAdmin);
    dropLostViews(c);
    send(c, payload);
    // 관리자 승격/해제 시 볼 수 있는 채널이 달라지므로 목록도 갱신한다.
    sendChannels(c);
  }
  broadcastPresence();
}

function seedAdminAccount() {
  const username = process.env.ADMIN_SEED_USERNAME || "craft374";
  const password = process.env.ADMIN_SEED_PASSWORD || "";
  const displayName = process.env.ADMIN_SEED_DISPLAYNAME || username;
  const result = store.seedAdmin({ username, password, displayName });
  if (result.created) console.log(`관리자 계정 생성됨: ${username} (#0000)`);
  else if (result.promoted) console.log(`기존 계정을 관리자(#0000)로 승격: ${username} (비밀번호는 ADMIN_SEED_PASSWORD 로 재설정)`);
  else if (result.skipped === "no-password") {
    console.log("관리자 시드 건너뜀: ADMIN_SEED_PASSWORD 미설정. server.env에 추가하면 첫 실행 시 생성됩니다.");
  }
}

function cleanIp(value) {
  return String(value || "").replace(/^::ffff:/, "");
}

function clientIpOf(req) {
  const ip = cleanIp(req.socket.remoteAddress);
  if (ip !== "127.0.0.1" && ip !== "::1") return ip;
  // 인터넷 링크 모드(서버 앱): 루프백으로만 열려 있고 모든 접속이 cloudflared 를 거치므로 Cloudflare 가 붙인 실제 IP 를 쓴다.
  if (process.env.ACCORD_TUNNEL === "1") return cleanIp(String(req.headers["cf-connecting-ip"] || "").trim()) || ip;
  if (!TRUST_PROXY) return ip;
  return cleanIp(String(req.headers["x-real-ip"] || "").trim()) || ip;
}

function getSignalKind(data) {
  if (data?.description?.type) return data.description.type;
  if (data?.candidate) return "candidate";
  if (data?.trackInfo) return `trackInfo:${data.trackInfo.role || ""}`;
  if (data?.mediaStatus) return "mediaStatus";
  if (data?.repairRequest) return `repair:${data.repairRequest.role || ""}`;
  return "unknown";
}

// 채널 안의 통화방(voice)에 입장. 방 메타데이터는 채널에 영속되고, 여기서는 실시간 접속(presence)만 관리한다.
function joinVoiceRoom(client, roomId) {
  if (!client.userId) {
    send(client, { type: "error", message: "로그인이 필요합니다." });
    return;
  }
  const found = store.findRoom(roomId);
  if (!found || found.room.type !== "voice") {
    send(client, { type: "error", message: "통화방을 찾지 못했습니다." });
    return;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "error", message: "채널 멤버만 입장할 수 있습니다." });
    return;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "error", message: "이 방에 접근할 권한이 없습니다." });
    return;
  }

  const limit = roomLimitOf(found.room);
  // 정원 초과 검사(이미 이 방에 있던 경우는 제외).
  const existing = rooms.get(roomId);
  const alreadyIn = existing && existing.clients.has(client.id);
  if (existing && !alreadyIn && existing.clients.size >= limit) {
    send(client, { type: "error", message: `통화방이 가득 찼습니다 (최대 ${limit}명).` });
    return;
  }

  leaveRoom(client, false);

  let room = rooms.get(roomId);
  if (!room) {
    room = { id: roomId, name: found.room.name, channelId: found.channel.id, clients: new Set(), startedAt: Date.now() };
    rooms.set(roomId, room);
  }
  room.limit = limit;
  room.clients.add(client.id);
  client.roomId = roomId;
  client.roomJoinedAt = Date.now();
  logServer(`joined room=${room.name} peers=${room.clients.size - 1}`, client);

  const peers = [...room.clients]
    .filter((id) => id !== client.id)
    .map((id) => {
      const peer = clients.get(id);
      return { id, name: peer?.name || "Guest", userId: peer?.userId || "" };
    });

  send(client, { type: "joined", id: client.id, room: liveRoomInfo(room), peers });

  for (const peerId of room.clients) {
    if (peerId === client.id) continue;
    send(clients.get(peerId), {
      type: "peer-joined",
      peer: { id: client.id, name: client.name, userId: client.userId },
      room: liveRoomInfo(room),
    });
  }

  logChannelEvent(found.channel.id, client, "voice-join", { roomName: room.name });
  broadcastPresence();
}

function leaveRoom(client, notify) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  const roomId = client.roomId;
  const joinedAt = client.roomJoinedAt;
  client.roomId = "";
  client.roomJoinedAt = 0;
  finalizeMediaStats(client, roomId);
  if (client.userId && joinedAt) addStat(roomId, client.userId, client.name, "joinMs", Date.now() - joinedAt);
  if (!room) return;

  room.clients.delete(client.id);
  logServer(`left room=${room.name} remaining=${room.clients.size}`, client);
  logChannelEvent(room.channelId, client, "voice-leave", { roomName: room.name });
  if (room.clients.size === 0) {
    const s = getRoomStatsMut(room.id);
    s.totalMs += Date.now() - (room.startedAt || Date.now());
    scheduleStatsPersist(room.id);
    rooms.delete(room.id); // 실시간 접속 항목만 정리(방 메타데이터는 채널에 영속).
  } else {
    for (const peerId of room.clients) {
      send(clients.get(peerId), {
        type: "peer-left",
        peerId: client.id,
        room: liveRoomInfo(room),
      });
    }
  }

  if (notify) send(client, { type: "left" });
  broadcastPresence();
}

// 통화방 대표자의 강제 음소거 / 내보내기. 대표자(창설자·공동대표·관리자)만 가능하고,
// 다른 대표자는 대상이 될 수 없다. 결과는 전역 로그에도 기록된다.
function handleRoomModeration(client, message) {
  if (!client.userId) {
    send(client, { type: "error", message: "로그인이 필요합니다." });
    return;
  }
  const roomId = String(message.roomId || "");
  const found = store.findRoom(roomId);
  if (!found || found.room.type !== "voice") return;
  if (!store.isChannelOwner(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "error", message: "대표자만 사용할 수 있습니다." });
    return;
  }
  const target = clients.get(String(message.targetId || ""));
  if (!target || target.roomId !== roomId || target.id === client.id) return;
  // 다른 대표자(창설자·공동대표)는 강제 대상에서 제외해 서로 못 건드리게 한다.
  if (target.userId && store.isChannelOwner(found.channel.id, target.userId, target.isAdmin)) {
    send(client, { type: "error", message: "다른 대표자에게는 사용할 수 없습니다." });
    return;
  }

  if (message.type === "room:force-mute") {
    send(target, { type: "force-muted", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "force-mute", { roomName: found.room.name, byName: client.name });
  } else if (message.type === "room:force-screen-off") {
    send(target, { type: "force-screen-off", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "force-screen-off", { roomName: found.room.name, byName: client.name });
  } else if (message.type === "room:force-sound-off") {
    send(target, { type: "force-sound-off", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "force-sound-off", { roomName: found.room.name, byName: client.name });
  } else {
    send(target, { type: "kicked-from-room", roomId, roomName: found.room.name, byName: client.name });
    logChannelEvent(found.channel.id, target, "voice-kick", { roomName: found.room.name, byName: client.name });
    leaveRoom(target, true); // 강제 퇴장(target 에겐 'left' 가 전달됨)
  }
}

function removeClient(client) {
  if (client.closed) return;
  client.closed = true;
  // IP 동시 연결 카운트 감소(폭주 방어용).
  const ipCount = ipConnCounts.get(client.ip) || 0;
  if (ipCount <= 1) ipConnCounts.delete(client.ip);
  else ipConnCounts.set(client.ip, ipCount - 1);
  logServer("client disconnected", client);
  if (client.userId) safePersist("접속 기록", () => store.recordConnection(client.userId, client.ip, "disconnect"));
  const wasInVoice = !!client.roomId;
  leaveAllViews(client);
  clients.delete(client.id);
  // 통화방엔 없고 채팅·메모 등만 보던 사람이 나갈 때도 방 옆 표시가 사라지도록 알린다.
  if (!wasInVoice) broadcastPresence();
  client.socket.destroy();
}

// 연결이 보던 방·통화방을 모두 정리한다(연결 종료, 같은 연결에서 다른 계정으로 다시 로그인할 때).
function leaveAllViews(client) {
  leaveMemo(client);
  leaveDraw(client);
  leaveTable(client);
  leaveChatView(client);
  leaveAiView(client);
  client.logRoomId = "";
  client.logChannelId = "";
  client.dmUserId = "";
  leaveRoom(client, false); // 통화방에 있었다면 여기서 presence 재전송
}

function closeClient(client) {
  client.socket.end();
  removeClient(client);
}

function logServer(message, client = null) {
  const stamp = new Date().toISOString();
  const who = client ? ` id=${client.id} name=${client.name || "Guest"}` : "";
  console.log(`[${stamp}] ${message}${who}`);
}

function logClientEvent(client, message) {
  const event = String(message.event || "").slice(0, 80).replace(/\s+/g, " ");
  const session = String(message.session || "").slice(0, 32).replace(/\s+/g, " ");
  const detail = String(message.detail || "").slice(0, 500).replace(/\s+/g, " ");
  const room = client.roomId ? ` room=${client.roomId}` : "";
  const sessionText = session ? ` sid=${session}` : "";
  logServer(`client-log event=${event}${sessionText}${room} detail=${detail}`, client);
}

function send(client, data) {
  if (!client || client.closed || !client.socket.writable) return;
  // 소켓을 읽지 않으면서 큰 응답(그림판 문서 등)을 반복 요청하면 송신 버퍼가 끝없이 쌓인다.
  if (client.socket.writableLength > MAX_SEND_BUFFER_BYTES) {
    logServer(`send buffer overflow: ${client.socket.writableLength} bytes`, client);
    closeClient(client);
    return;
  }
  const payload = Buffer.from(JSON.stringify(data));
  const header = makeFrameHeader(payload.length);
  client.socket.write(Buffer.concat([header, payload]));
}

function makeFrameHeader(length) {
  if (length < 126) return Buffer.from([0x81, length]);
  if (length < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
    return header;
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(length), 2);
  return header;
}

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

// 실시간 통화방 접속 현황 + 온라인 유저를 모든 로그인 클라이언트에 알린다.
function broadcastPresence() {
  const presence = {};
  const roomsMeta = {};
  for (const room of rooms.values()) {
    presence[room.id] = [...room.clients].map((id) => {
      const c = clients.get(id);
      return { clientId: id, userId: c?.userId || "", name: c?.name || "Guest" };
    });
    roomsMeta[room.id] = { startedAt: room.startedAt || 0 };
  }
  // 통화방 외에 채팅·메모·그림판·로그방을 지금 열어 보고 있는 사람도 함께 알려,
  // 다른 사람이 어느 방에 있는지 방 옆에 표시할 수 있게 한다. (방 id는 전역 고유라 통화방과 겹치지 않음)
  for (const client of clients.values()) {
    if (!client.userId) continue;
    for (const rid of [client.chatRoomId, client.aiRoomId, ...client.memoRooms.keys(), client.drawRoomId, client.tableRoomId, client.logRoomId]) {
      if (!rid) continue;
      if (!presence[rid]) presence[rid] = [];
      presence[rid].push({ clientId: client.id, userId: client.userId, name: client.name || "Guest" });
    }
  }
  const online = onlineUserIds();
  // 누가 어느 방에 있는지는 그 방을 볼 수 있는 사람에게만 알린다(다른 채널의 접속 현황·clientId 유출 방지).
  for (const client of clients.values()) {
    if (!client.userId) continue;
    const visible = {};
    for (const [rid, list] of Object.entries(presence)) if (canViewRoom(client, rid)) visible[rid] = list;
    send(client, { type: "presence", rooms: visible, roomsMeta, online });
  }
}

function liveRoomInfo(room) {
  return {
    id: room.id,
    name: room.name,
    channelId: room.channelId || "",
    limit: room.limit || MAX_ROOM_LIMIT,
    count: room.clients.size,
    startedAt: room.startedAt || 0,
    participants: [...room.clients].map((id) => clients.get(id)?.name || "Guest"),
  };
}

// 방 메타의 정원(없으면 기본값). 1~99로 제한.
function roomLimitOf(room) {
  const n = Number(room && room.limit);
  if (!Number.isFinite(n) || n < 1) return MAX_ROOM_LIMIT;
  return Math.min(99, Math.floor(n));
}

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

// ===== 채팅 메시지 =====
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

// ===== AI방 (다같이 쓰는 AI 대화방) =====
// 각 사용자는 자기 입력창을 쓰고, 입력 중인 내용은 방의 다른 사람에게 미리보기로만 보인다(입력창을 공유하지 않음).
// 보낸 프롬프트와 AI 응답은 방 전원이 함께 본다.
// 세션(대화 스레드) + 방 메모리는 server-data/ai/<roomId>.json 에 저장되고, 입력 미리보기(draft)는 메모리에만 둔다.
const AI_TEXT_MAX = 4000;
const AI_CONTEXT_TURNS = 20; // 모델에 함께 보내는 최근 메시지 수(활성 세션)
const AI_TIMEOUT_MS = 60000;
// Claude·GPT 는 스트리밍 없이 생각까지 끝나야 응답이 와서 더 기다린다. undici 헤더 타임아웃(5분)보다는 짧아야 한다.
const AI_THINKING_TIMEOUT_MS = 240000;
const AI_LIST_TIMEOUT_MS = 15000;
const AI_MAX_TOKENS = 16000; // Claude 필수값. 비스트리밍이라 이보다 크면 응답이 타임아웃에 걸린다.
const AI_MODEL_TTL_MS = 10 * 60 * 1000;
const AI_MODEL_RETRY_MS = 30000; // 목록을 못 가져왔을 때는 금방 다시 시도한다.
const AI_PROVIDER_LABEL = { gemini: "Gemini", anthropic: "Claude", openai: "GPT" };
const AI_IMG_MIME = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };
const AI_REF_MAX = 5; // 한 메시지에서 처리하는 #방 참조 최대 개수
const AI_REF_IMG_BUDGET = 8 * 1024 * 1024; // 한 번의 요청(읽기 라운드 포함)에 붙이는 그림판 이미지 base64 총량 — 넘치면 빼고 그렇다고 적는다
const AI_REQ_IMG_MAX = 17 * 1024 * 1024; // 첨부 파일 + 그림판 이미지 base64 합 상한 — Gemini 인라인 요청 20MB 아래로(글 몫 여유)
const AI_REF_DRAW_WORK = 40e6; // 한 번의 요청(읽기 라운드 포함)에서 그림판 래스터화에 쓰는 픽셀 검사 총량 — 그림판 여러 개가 나눠 쓴다(이벤트 루프를 오래 안 붙잡게)
const AI_ATTACH_MAX = 3; // 메시지 하나에 첨부 가능한 파일 수(클라 상한과 동일)
const AI_ATTACH_IMG_MAX = 4 * 1024 * 1024; // 이미지 첨부 원본 용량 상한 — base64 인플레이션(~33%) 감안해 요청이 안 커지게
const AI_ATTACH_TEXT_MAX = 8000; // 첨부 텍스트 파일에서 프롬프트에 끼워 넣는 글자 수 상한
// 모델이 채널의 방을 다룰 때 쓰는 지시 블록: ```accord:<종류> <인자> \n 내용 ``` (종류·인자는 store.buildAiChannelBlock 안내 참고)
// 인자의 #방이름은 공백이 있을 수 있으므로 줄 끝까지 받고, 아는 방 이름과 앞머리 매칭으로 실제 이름을 가려낸다.
const AI_ACTION_RE = /```accord:([a-z-]+)[ \t]*([^\n]*)\n([\s\S]*?)```/g;
const AI_READ_ROUNDS = 2; // 방을 읽어 다시 묻는 최대 횟수
const AI_ACTIONS_MAX = 20; // 한 답에서 실행하는 지시 블록 수 상한
const AI_ROOMS_MAX = 5; // 한 답에서 만들 수 있는 방 수 상한
const AI_ROOM_TYPES = { chat: "채팅방", memo: "메모장", table: "화이트보드", draw: "그림판", voice: "음성방", ai: "AI방", log: "로그방" };
const AI_ECHO_LINES = 12; // 적용한 내용을 채팅에 그대로 남길 줄 수 상한(문서 전체 교체면 통째로 쏟아지므로 자른다)

// 지시 블록을 지우기만 하면 "다음 내용을 추가했습니다." 뒤가 비어 답변이 잘린 것처럼 보인다.
// 실제로 쓴 내용을 그 자리에 남겨서 방 사람들이 무엇이 들어갔는지 바로 본다.
function echoAiBody(body) {
  const lines = String(body).split("\n");
  return lines.length > AI_ECHO_LINES ? `${lines.slice(0, AI_ECHO_LINES).join("\n")}\n…` : body;
}

const aiDrafts = new Map(); // roomId -> Map(userId -> { text, name, at })
const aiBusy = new Set();   // 응답 생성 중인 roomId (동시 요청/비용 방어)
const aiBusyUsers = new Set(); // 응답을 기다리는 요청자 userId (사용자당 동시 1건)
const AI_SESSIONS_MAX = 100; // AI방 하나에 만들 수 있는 대화 수(요청마다 파일 전체를 읽고 쓰므로 상한)

// 이 방에서 나(byId 제외) 말고 입력 중인 사람들의 미리보기 목록.
function aiDraftList(roomId, exceptId) {
  const m = aiDrafts.get(roomId);
  if (!m) return [];
  const out = [];
  for (const [uid, d] of m) {
    if (uid === exceptId || !d.text) continue;
    out.push({ byId: uid, byName: d.name || "", text: d.text });
  }
  return out;
}

function leaveAiView(client) {
  const roomId = client.aiRoomId;
  if (!roomId) return;
  client.aiRoomId = "";
  const m = aiDrafts.get(roomId);
  if (m && m.delete(client.userId)) {
    if (!m.size) aiDrafts.delete(roomId);
    // 자리를 뜬 사람의 "입력 중" 잔상을 즉시 지운다.
    broadcastAi(roomId, { type: "ai:draft", roomId, byId: client.userId, byName: client.name || "", text: "" });
  }
}

function resolveAiRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "ai") {
    send(client, { type: "ai:error", message: "AI방을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "ai:error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "ai:error", message: "이 방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}

function broadcastAi(roomId, payload) {
  for (const c of clients.values()) {
    if (c.aiRoomId === roomId && canViewRoom(c, roomId)) send(c, payload);
  }
}

// ai:state 를 방 전원에게, 각자 관점(writable·본인 제외 draft 목록)으로 보낸다.
function broadcastAiState(ctx, doc, messages) {
  for (const c of clients.values()) {
    if (c.aiRoomId === ctx.room.id && canViewRoom(c, ctx.room.id)) send(c, aiStatePayload(ctx, c, doc, messages));
  }
}

function aiSessionMetas(doc) {
  return doc.sessions.map((s) => ({ id: s.id, title: s.title || "새 대화", createdAt: s.createdAt || 0, count: (s.messages || []).length }));
}

function aiActiveSession(doc) {
  return doc.sessions.find((s) => s.id === doc.activeSessionId) || null;
}

// ai:state 공통 페이로드. messages 를 주면 그 목록을, 아니면 활성 세션 메시지를 담는다.
function aiStatePayload(ctx, client, doc, messages) {
  return {
    type: "ai:state",
    roomId: ctx.room.id,
    config: store.getAiConfig(ctx.channel.id),
    memory: doc.memory,
    settings: doc.settings,
    sessions: aiSessionMetas(doc),
    activeSessionId: doc.activeSessionId || "",
    messages: messages || (aiActiveSession(doc)?.messages ?? []),
    thinking: aiBusy.has(ctx.room.id),
    writable: isRoomWritable(ctx, client),
    drafts: aiDraftList(ctx.room.id, client.userId),
    files: aiFilesForClient(doc.files),
  };
}

// 추출된 본문(text)은 클라에 보내지 않는다(용량·정보 노출 방지) — 목록 표시에 필요한 메타데이터만.
function aiFilesForClient(files) {
  return (Array.isArray(files) ? files : []).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: f.url, addedAt: f.addedAt }));
}

function aiEnsureSession(doc) {
  let s = aiActiveSession(doc);
  if (!s) {
    s = { id: crypto.randomBytes(8).toString("hex"), title: "새 대화", createdAt: Date.now(), messages: [] };
    doc.sessions.push(s);
    doc.activeSessionId = s.id;
  }
  return s;
}

// AI 공급자 공통 호출. body 가 없으면 GET. 세 공급자 모두 오류를 { error: { message } } 로 준다.
// 이미지 생성처럼 오래 걸리는 요청에서 DEADLINE_EXCEEDED(504)·5xx·429 가 간헐적으로 나온다 — 1회 재시도.
// ponytail: 재시도 1번 고정. 최악의 경우 대기 시간이 timeoutMs 의 2배(+백오프)까지 늘고 그동안 방이 aiBusy 로 잠긴다.
async function aiFetchJson(label, url, headers, body, timeoutMs = AI_TIMEOUT_MS) {
  if (typeof fetch !== "function") throw new Error("이 서버의 Node 버전이 낮습니다. Node 18 이상이 필요합니다.");
  const payload = body ? JSON.stringify(body) : undefined;
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 1500));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(url, {
        method: payload ? "POST" : "GET",
        headers: { "content-type": "application/json", ...headers },
        body: payload,
        signal: ctrl.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err.name === "AbortError") throw new Error("AI 응답이 시간 내에 오지 않았습니다.");
      const detail = err?.cause?.code || err?.cause?.message || err?.code || err?.message || "unknown";
      console.error("[ai] fetch 실패:", detail, err?.cause || err);
      throw new Error(`AI 서버에 연결하지 못했습니다 (${detail})`);
    }
    // 본문을 받는 동안에도 타임아웃이 걸려 있어야 업스트림이 멈췄을 때 방이 aiBusy 로 영영 잠기지 않는다.
    const data = await res.json().catch(() => ({}));
    clearTimeout(timer);
    if (ctrl.signal.aborted) throw new Error("AI 응답이 시간 내에 오지 않았습니다.");
    if (res.ok) return data;
    const msg = data?.error?.message ? `${label} 오류: ${data.error.message}` : `${label} 오류 (HTTP ${res.status})`;
    if ((res.status >= 500 || res.status === 429) && attempt < 2) {
      console.warn(`[ai] ${msg} — 재시도`);
      continue;
    }
    throw new Error(msg);
  }
}

// Gemini generateContent 호출. { text, images:[{mime,dataB64}] } 반환.
// ponytail: 이미지 생성은 모델 ID 에 "image" 가 들어가면 responseModalities 로 IMAGE 를 요청하는 휴리스틱.
//           전용 토글이 필요해지면 그때 만든다.
async function callGemini({ apiKey, model, contents, system, thinking }) {
  // 키는 URL(프록시·에러 로그에 남기 쉬움) 대신 헤더로 보낸다.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = { contents };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const gen = {};
  const isImageModel = /image/i.test(model);
  if (isImageModel) gen.responseModalities = ["TEXT", "IMAGE"];
  // 생각 수준: Gemini 2.5 계열(이미지 모델 제외)만 thinkingConfig 지원. auto = 모델 자동(미지정).
  if (/2\.5/.test(model) && !isImageModel && thinking && thinking !== "auto") {
    gen.thinkingConfig = { thinkingBudget: thinking === "off" ? 0 : 24576 };
  }
  if (Object.keys(gen).length) body.generationConfig = gen;
  const data = await aiFetchJson("Gemini", url, { "x-goog-api-key": apiKey }, body);
  const cand = data?.candidates?.[0];
  const parts = cand?.content?.parts || [];
  const text = parts.map((p) => p.text || "").join("").trim();
  const images = [];
  for (const p of parts) {
    const d = p.inlineData || p.inline_data;
    // mime 화이트리스트(png/jpeg/webp)로 좁히면 모델이 다른 mime(예: 파라미터 붙은 image/png;...)을 돌려줄 때
    // 조용히 걸러져 "이미지가 아예 안 왔다"처럼 보인다 — image/* 전체를 받고 저장 시 확장자만 기본값(.png)으로.
    if (d && d.data && /^image\//i.test(d.mimeType || d.mime_type || "")) {
      images.push({ mime: d.mimeType || d.mime_type, dataB64: d.data });
    }
  }
  const reason = data?.promptFeedback?.blockReason || cand?.finishReason;
  if (!text && !images.length) {
    throw new Error(reason ? `응답이 비어 있습니다 (${reason}).` : "빈 응답을 받았습니다.");
  }
  const imageMissing = isImageModel && !images.length;
  if (imageMissing) {
    // 이미지 모델인데 이미지가 안 왔을 때 원인 진단(실 키로만 재현 가능 — 사용자 테스트 시 로그 확인용).
    console.error("[ai] 이미지 모델 응답에 이미지 없음:", { reason, parts: parts.map((p) => Object.keys(p)) });
  }
  return { text, images, imageBlockReason: imageMissing ? reason : "" };
}

// thinking·temperature 는 모델마다 거부 규칙이 달라 보내지 않는다(모델 기본값 사용).
async function callClaude({ apiKey, model, contents, system, channelId }) {
  const { models } = await listAiModels(channelId);
  const cap = models.find((m) => m.id === model)?.maxTokens || AI_MAX_TOKENS;
  const body = { model, max_tokens: Math.min(AI_MAX_TOKENS, cap), messages: store.toClaudeMessages(contents) };
  if (system) body.system = system;
  return store.parseClaudeReply(await aiFetchJson("Claude", "https://api.anthropic.com/v1/messages", aiClaudeHeaders(apiKey), body, AI_THINKING_TIMEOUT_MS));
}

function aiClaudeHeaders(apiKey) {
  return { "x-api-key": apiKey, "anthropic-version": "2026-10-21" };
}

// 추론 토큰도 출력 상한을 쓰므로 상한을 두지 않는다. 대화는 서버가 보관하니 store 는 끈다.
async function callOpenAi({ apiKey, model, contents, system }) {
  const body = { model, input: store.toOpenAiInput(contents), store: false };
  if (system) body.instructions = system;
  return store.parseOpenAiReply(await aiFetchJson("GPT", "https://api.openai.com/v1/responses", { authorization: `Bearer ${apiKey}` }, body, AI_THINKING_TIMEOUT_MS));
}

async function listGeminiModels(apiKey) {
  const data = await aiFetchJson("Gemini", "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": apiKey }, null, AI_LIST_TIMEOUT_MS);
  return (data.models || [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => ({ id: String(m.name).replace(/^models\//, "") }))
    .filter((m) => !/embedding|aqa|tts|audio|live|robotics|computer-use|gemma/i.test(m.id));
}

async function listClaudeModels(apiKey) {
  const data = await aiFetchJson("Claude", "https://api.anthropic.com/v1/models?limit=1000", aiClaudeHeaders(apiKey), null, AI_LIST_TIMEOUT_MS);
  return (data.data || []).map((m) => ({ id: m.id, maxTokens: m.max_tokens }));
}

// ponytail: OpenAI 목록에는 대화 모델 표시가 없어 ID 로 거른다. 빠진 모델은 채널 기본 모델에 직접 입력하면 쓸 수 있다.
async function listOpenAiModels(apiKey) {
  const data = await aiFetchJson("GPT", "https://api.openai.com/v1/models", { authorization: `Bearer ${apiKey}` }, null, AI_LIST_TIMEOUT_MS);
  return (data.data || [])
    .filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/audio|realtime|transcribe|tts|embedding|moderation|image|search|instruct|research|-\d{4}-\d{2}-\d{2}$/.test(m.id))
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .map((m) => ({ id: m.id }));
}

const AI_MODEL_LISTERS = { gemini: listGeminiModels, anthropic: listClaudeModels, openai: listOpenAiModels };
const aiModelCache = new Map(); // channelId -> { until, promise } — 멤버가 방을 열 때마다 공급자를 부르지 않게 한다.

// 키가 있는 공급자의 모델 목록. 키가 바뀌면 channel:set-ai 가 캐시를 지운다.
function listAiModels(channelId) {
  const hit = aiModelCache.get(channelId);
  if (hit && Date.now() < hit.until) return hit.promise;
  const { keys } = store.getAiSecret(channelId);
  const entry = { until: Date.now() + AI_MODEL_TTL_MS, promise: null };
  const errors = [];
  entry.promise = Promise.all(Object.keys(AI_MODEL_LISTERS).filter((p) => keys[p]).map((provider) =>
    AI_MODEL_LISTERS[provider](keys[provider])
      .then((models) => models.map((m) => ({ ...m, provider })))
      .catch((err) => {
        // 공급자 오류 문구는 서버 로그에만 남기고, 멤버에게는 어느 키를 확인할지만 알린다.
        console.warn("[ai] 모델 목록 실패:", provider, err?.message || err);
        entry.until = Date.now() + AI_MODEL_RETRY_MS;
        errors.push(`${AI_PROVIDER_LABEL[provider]} 모델 목록을 불러오지 못했습니다. 키를 확인하세요.`);
        return [];
      }))).then((lists) => ({ models: lists.flat(), errors }));
  aiModelCache.set(channelId, entry);
  return entry.promise;
}

// 메시지에 첨부된 파일을 Gemini 콘텐츠에 태울 형태로 바꾼다. toGeminiContents(순수함수)는 안 건드리고
// 여기서 디스크를 읽어(이미지 base64 inlineData / 텍스트류는 프롬프트에 인용) contents 마지막 파트에 덧붙인다.
function buildAiAttachmentParts(files) {
  const imageParts = [];
  let extraText = "";
  for (const f of Array.isArray(files) ? files : []) {
    const filePath = store.getUploadPath(String(f.url || "").slice("/uploads/".length));
    if (!filePath) continue;
    if (/^image\//i.test(f.mime || "")) {
      try {
        // 크기부터 보고 읽는다(50MB 업로드를 통째로 메모리에 올리지 않게).
        if (fs.statSync(filePath).size <= AI_ATTACH_IMG_MAX) imageParts.push({ inlineData: { mimeType: f.mime, data: fs.readFileSync(filePath).toString("base64") } });
        else extraText += `\n[첨부 이미지 "${f.name}"는 용량이 커서 전달하지 못했습니다]`;
      } catch { /* 무시 */ }
    } else if (store.isAiTextyFile(f.mime, f.name)) {
      try {
        const text = fs.readFileSync(filePath, "utf8").slice(0, AI_ATTACH_TEXT_MAX);
        extraText += `\n\n[첨부 파일 "${f.name}"]\n${text}`;
      } catch { /* 무시 */ }
    } else {
      extraText += `\n[첨부 파일 "${f.name}"은 이 형식은 읽을 수 없어 이름만 전달합니다]`;
    }
  }
  return { imageParts, extraText };
}

// groupId 가 속한 최상위(맨 바깥) 그룹 id. 그룹 밖(채널 루트)이면 "".
// 순환 참조(있으면 안 되지만 방어적으로)는 만나는 즉시 "" 로 끊는다.
function topRoomGroupId(channel, groupId) {
  const groups = channel.roomGroups || [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const seen = new Set();
  let cur = String(groupId || "");
  while (cur) {
    if (seen.has(cur)) return "";
    seen.add(cur);
    const g = byId.get(cur);
    if (!g) return "";
    const parent = String(g.parentGroupId || "");
    if (!parent) return cur;
    cur = parent;
  }
  return "";
}

// 참조 후보: 이 채널의 방(음성방 제외)을 { 소문자 이름, 방 }으로, 긴 이름부터.
// 긴 것부터 봐야 "일반"과 "일반 공지"가 같이 있을 때 "#일반 공지"가 제대로 잡힌다.
// scoped=true(방 설정 기본값)면 AI방이 속한 최상위 그룹 밑의 방만 — 안 그러면 채널 전체에서
// 같은 이름의 방이 여러 그룹에 있을 때 엉뚱한 그룹의 방이 섞인다. scoped=false면 채널 전체 대상(끄면).
function aiRefCandidates(ctx, scoped) {
  const scopeRoot = scoped ? topRoomGroupId(ctx.channel, ctx.room.groupId) : "";
  return (ctx.channel.rooms || [])
    .filter((r) => r.type !== "voice"
      && (!scopeRoot || topRoomGroupId(ctx.channel, r.groupId) === scopeRoot))
    .map((r) => ({ key: String(r.name || "").trim().toLowerCase(), room: r }))
    .filter((c) => c.key) // 빈 이름은 모든 #에 걸려버리므로 제외
    .sort((a, b) => b.key.length - a.key.length);
}

// str 앞머리와 일치하는 가장 긴 방 이름을 고른다. 정규식을 만들지 않으므로 "C++" 같은 이름도 안전.
function matchAiRefName(str, cands) {
  const low = String(str).toLowerCase();
  return cands.find((c) => low.startsWith(c.key)) || null;
}

// 텍스트 안의 #방이름 들을 읽어 온다(사용자 메시지의 #참조, 모델의 accord:read 블록 공용).
// 토큰을 잘라 이름과 맞추는 대신 아는 방 이름을 텍스트에 대조한다 —
// 그래야 "#자유 질문"처럼 공백 있는 이름도, "#회의록에"처럼 조사가 붙은 경우도 잡힌다.
// turn = 이번 ai:send 전체가 같이 쓰는 { bytes, max, work, done } — 그림판 이미지 총량·래스터화 작업량과 같은 그림판 중복 첨부를 막는다.
function resolveAiRefs(text, ctx, client, scoped, turn) {
  const cands = aiRefCandidates(ctx, scoped);
  const src = String(text);
  const seen = new Set();
  const refs = [];
  for (let i = src.indexOf("#"); i >= 0 && refs.length < AI_REF_MAX; i = src.indexOf("#", i + 1)) {
    const hit = matchAiRefName(src.slice(i + 1), cands);
    if (!hit || seen.has(hit.key)) continue;
    seen.add(hit.key);
    const room = hit.room;
    if (!store.canAccessRoom(ctx.channel.id, room.id, client.userId, client.isAdmin)) continue;
    refs.push(room.type === "draw" ? { name: room.name, type: room.type, ...aiReadDraw(room, turn) }
      : { name: room.name, type: room.type, content: aiReadRoom(ctx.channel, room) });
  }
  return refs;
}

// 그림판은 PNG 로 그려 이미지 파트(앞에 어느 그림인지 이름표)로 넘기고, 글로는 크기·개수·붙인 이미지 위치만 적는다.
function aiReadDraw(room, turn) {
  if (turn.done.has(room.id)) return { content: "(이 그림판은 앞에서 이미 이미지로 첨부했습니다)", images: [] };
  turn.done.add(room.id);
  const doc = drawDocs.get(room.id)?.doc || store.getDraw(room.id);
  let r;
  try { r = store.rasterizeDrawDoc(doc, turn.work); turn.work -= r.spent; } catch (e) {
    console.error("[ai] 그림판 이미지 변환 실패:", e?.message || e);
    return { content: "(그림을 이미지로 만들지 못했습니다)", images: [] };
  }
  const strokes = doc.layers.flatMap((l) => l.strokes || []);
  const pasted = strokes.filter((st) => st?.tool === "image").length;
  const hidden = doc.layers.filter((l) => l.visible === false).length;
  const label = `그림판 #${room.name}`;
  const cands = [{ label, mimeType: "image/png", data: r.png.toString("base64") },
    ...r.images.map((im, i) => ({ label: `${label} · 붙인 이미지 ${i + 1}`, mimeType: im.mimeType, data: im.data }))];
  const images = [];
  let over = 0;
  let sent = false; // 본 그림이 용량 때문에 빠졌을 수도 있다
  for (const c of cands) {
    if (turn.bytes + c.data.length > turn.max) { over++; continue; }
    if (c === cands[0]) sent = true;
    turn.bytes += c.data.length;
    images.push({ text: `[${c.label}]` }, { inlineData: { mimeType: c.mimeType, data: c.data } });
  }
  const lines = [`그림판 ${doc.width}×${doc.height} · 레이어 ${doc.layers.length}개 · 획 ${strokes.length - pasted}개 · 붙인 이미지 ${pasted}개`
    + (sent ? ` — 그림은 이미지로 함께 첨부했습니다${r.width !== doc.width ? `(${r.width}×${r.height}로 줄임)` : ""}` : "")];
  if (r.images.length) lines.push("아래 붙인 이미지는 그림 이미지에 그려 넣지 못해 따로 첨부했습니다. 좌표는 그림판 기준입니다.");
  r.images.forEach((im, i) => lines.push(`붙인 이미지 ${i + 1}: 위치 (${Math.round(im.x)},${Math.round(im.y)}) 크기 ${Math.round(im.w)}×${Math.round(im.h)}`));
  if (hidden) lines.push(`(숨긴 레이어 ${hidden}개는 그리지 않았습니다)`);
  if (r.truncated) lines.push(`(일부 획 생략 — 그림이 복잡해 획 ${r.truncated}개는 그리지 않았습니다)`);
  if (r.skipped) lines.push(`(붙인 이미지 ${r.skipped}개는 형식·용량·개수 제한으로 첨부하지 못했습니다)`);
  if (over) lines.push(`(이미지 ${over}개는 한 번에 보낼 수 있는 용량을 넘어 첨부하지 못했습니다)`);
  return { content: lines.join("\n"), images };
}

// AI가 읽는 방 내용(종류별 글로). 지금 열려 있는 실시간 문서가 있으면 그쪽이 최신이다.
function aiReadRoom(channel, room) {
  if (room.type === "memo") return memoDocs.get(room.id)?.text ?? (store.getMemo(room.id).text || "");
  if (room.type === "chat") return store.getMessages(room.id, 60).map((m) => `${m.name || "?"}: ${m.text || ""}`).join("\n");
  if (room.type === "table") {
    const items = (tableDocs.get(room.id)?.doc || store.getTable(room.id)).items;
    const label = (end) => {
      const it = end?.id && items.find((x) => x.id === end.id);
      if (!it) return "빈 곳";
      return it.kind === "note" ? `메모지 "${String(it.text || "").split("\n")[0].slice(0, 30)}"` : `파일 ${it.name}`;
    };
    return items.map((it) => (it.kind === "note" ? `- 메모지: ${it.text || "(비어 있음)"}`
      : it.kind === "arrow" ? `- 화살표: ${label(it.from)} → ${label(it.to)}`
        : `- 파일(${it.kind}): ${it.name}`)).join("\n");
  }
  if (room.type === "log") {
    return store.getChannelLog(channel.id, 60)
      .map((e) => `${new Date(e.at).toISOString()} ${e.name || "?"} ${e.type}${e.roomName ? ` (${e.roomName})` : ""}`).join("\n");
  }
  return "(이 종류의 방은 내용을 읽을 수 없습니다)";
}

// 이 채널에서 요청한 사람이 볼 수 있는 방 목록(AI 안내용).
function aiChannelRooms(ctx, client, scoped) {
  return aiRefCandidates(ctx, scoped)
    .filter((c) => store.canAccessRoom(ctx.channel.id, c.room.id, client.userId, client.isAdmin))
    .map((c) => ({ name: c.room.name, label: AI_ROOM_TYPES[c.room.type] || c.room.type }));
}

// 방 구조·통계용 후보: 범위 설정과 상관없이 채널 전체(음성방 포함), 요청한 사람이 볼 수 있는 방만. 긴 이름부터.
function aiAllRoomCandidates(channel, client) {
  return (channel.rooms || [])
    .filter((r) => String(r.name || "").trim() && store.canAccessRoom(channel.id, r.id, client.userId, client.isAdmin))
    .map((r) => ({ key: String(r.name).trim().toLowerCase(), room: r }))
    .sort((a, b) => b.key.length - a.key.length);
}

// AI에게 보여 줄 방 구조 — 사이드바 순서 그대로, 그룹 안은 들여쓰기. 요청한 사람이 못 보는 방은 뺀다.
function aiRoomTree(channel, client) {
  const roomById = new Map(channel.rooms.map((r) => [r.id, r]));
  const groupById = new Map((channel.roomGroups || []).map((g) => [g.id, g]));
  const lines = [];
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      const pad = "  ".repeat(depth);
      if (n.kind === "group") {
        lines.push(`${pad}- 📁 ${groupById.get(n.id)?.name || "그룹"}`);
        walk(n.children, depth + 1);
      } else if (store.canAccessRoom(channel.id, n.id, client.userId, client.isAdmin)) {
        const r = roomById.get(n.id);
        lines.push(`${pad}- #${r.name} (${AI_ROOM_TYPES[r.type] || r.type})`);
      }
    }
  };
  walk(store.canonicalRoomLayout(channel), 0);
  return lines.join("\n") || "(없음)";
}

// "📁 이름" / "이름" → 그룹. ponytail: 이름이 같은 그룹이 여럿이면 사이드바에서 먼저 나오는 것.
function aiFindGroup(channel, raw) {
  const name = String(raw || "").replace(/^\s*📁\s*/, "").trim().toLowerCase();
  return name ? (channel.roomGroups || []).find((g) => String(g.name || "").trim().toLowerCase() === name) || null : null;
}

const AI_STAT_LABELS = {
  joinMs: "접속", viewMs: "접속", micOnMs: "마이크 켠 시간", screenOnMs: "화면공유", soundOnMs: "소리공유",
  charsTyped: "입력한 글자", charsDeleted: "지운 글자", linesTyped: "입력한 줄", messages: "메시지", emojis: "이모지", files: "파일", links: "링크",
};
function aiDuration(ms) {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min}분`;
}

// 텍스트 안의 #방이름 들의 통계(통계 창과 같은 값). 통계는 대표·관리자만 보므로 아니면 그렇다고만 알린다.
function resolveAiStats(text, ctx, client) {
  const allowed = store.isChannelOwner(ctx.channel.id, client.userId, client.isAdmin);
  const cands = aiAllRoomCandidates(ctx.channel, client);
  const src = String(text);
  const seen = new Set();
  const out = [];
  for (let i = src.indexOf("#"); i >= 0 && out.length < AI_REF_MAX; i = src.indexOf("#", i + 1)) {
    const hit = matchAiRefName(src.slice(i + 1), cands);
    if (!hit || seen.has(hit.room.id)) continue;
    seen.add(hit.room.id);
    const room = hit.room;
    let content = "(통계는 채널 대표·관리자만 볼 수 있습니다)";
    if (allowed) {
      const snap = roomStatsSnapshot(room.id, room.type);
      const fmt = (k, v) => `${AI_STAT_LABELS[k] || k} ${k.endsWith("Ms") ? aiDuration(v) : v}`;
      const users = snap.users.map((u) => `- ${u.name || "?"}: ${Object.entries(u).filter(([k, v]) => typeof v === "number" && k !== "userId").map(([k, v]) => fmt(k, v)).join(", ") || "기록 없음"}`);
      content = `${room.type === "voice" ? `방 전체 통화 시간 ${aiDuration(snap.totalMs)}\n` : ""}${users.join("\n") || "(기록 없음)"}`;
    }
    out.push({ name: room.name, type: "stats", content });
  }
  return out;
}

// AI가 채팅방에 쓰는 글 — 요청한 사람을 사칭하지 않게 "AI" 라는 따로 된 멤버로 올린다(by = 요청한 사람).
function aiChatMessage(roomId, text, client) {
  const cu = store.findById(client.userId);
  return {
    id: crypto.randomBytes(8).toString("hex"), roomId, userId: "ai", name: "AI", code: "", ai: true,
    by: cu ? cu.displayName : client.name || "", text: String(text).slice(0, 4000), mentions: [], files: [], at: Date.now(),
  };
}

// AI가 화이트보드에 메모지를 붙인다 — 지금 올라 있는 것들 오른쪽에 이어 놓는다. 모델 글은 신뢰하지 않으므로 cleanTableItem 을 거친다.
function aiAddTableNote(roomId, text) {
  const d = getTableDoc(roomId);
  if (d.doc.items.length >= store.TABLE_MAX_ITEMS) throw new Error(`화이트보드에는 최대 ${store.TABLE_MAX_ITEMS}개까지 올릴 수 있습니다`);
  const boxes = d.doc.items.filter((it) => it.kind !== "arrow");
  const x = boxes.length ? Math.max(...boxes.map((it) => it.x + it.w)) + 40 : -110;
  const y = boxes.length ? Math.min(...boxes.map((it) => it.y)) : -110;
  const h = Math.min(600, 100 + 24 * String(text).split("\n").length);
  const base = { id: crypto.randomBytes(6).toString("hex"), kind: "note", x: 0, y: 0, w: 240, h, page: 1, text: "", color: 0, size: 16 };
  const item = { ...store.cleanTableItem(base, { x, y, text }), z: ++d.doc.seq };
  d.doc.items.push(item);
  if ([...clients.values()].some((c) => c.tableRoomId === roomId)) {
    broadcastTable(roomId, { type: "table:item", roomId, item });
    scheduleTablePersist(roomId);
  } else {
    store.saveTable(roomId, d.doc); // 아무도 안 보고 있으면 바로 저장하고 메모리에서 내린다
    tableDocs.delete(roomId);
  }
}

// 라이브 메모(편집자 있음)면 OT op 로 반영, 아니면 파일에 직접 저장.
function applyAiMemoWrite(roomId, mode, rawBody, client) {
  const body = normalizeMemoNewlines(rawBody);
  const live = memoDocs.get(roomId);
  const cur = live ? live.text : (store.getMemo(roomId).text || "");
  const addition = mode === "append" ? ((cur ? "\n" : "") + body) : body;
  const next = mode === "append" ? cur + addition : body;
  if (live) {
    const op = mode === "append"
      ? (cur.length ? [cur.length, addition] : [addition])
      : (cur.length ? [-cur.length, body] : [body]);
    commitMemoOp(live, op, "");
    const rev = memoRev(live);
    for (const c of clients.values()) if (c.memoRooms.has(roomId)) send(c, { type: "memo:op", roomId, rev, ops: op, by: "" });
    scheduleMemoPersist(roomId, client.userId);
  } else {
    store.saveMemo(roomId, next, client.userId); // font 인자 생략 = 기존 글꼴 유지
  }
}

// 방 순서·그룹 지시(move·group·group-rename·group-remove). 결과 메모 한 줄을 돌려준다.
// 방은 범위 설정과 상관없이 채널 전체에서 찾는다(구조는 채널 하나라서). 요청자가 못 보는 방은 못 옮기고 자리 셈에서도 뺀다.
function applyAiLayoutAction(kind, arg, body, channel, client) {
  if (!store.canManageRooms(channel.id, client.userId, client.isAdmin)) return `⚠️ ${arg || kind}: 방·그룹을 정리할 권한이 없어 건너뜀`;
  const first = body.split("\n")[0].trim();
  let r;
  let done;
  if (kind === "move") {
    const isGroup = arg.startsWith("📁");
    const room = !isGroup && arg.startsWith("#") && matchAiRefName(arg.slice(1), aiAllRoomCandidates(channel, client))?.room;
    const group = isGroup && aiFindGroup(channel, arg);
    if (!room && !group) return `⚠️ ${arg || "옮기기"}: 이 채널에서 찾지 못해 건너뜀`;
    const dest = !first || first === "/" ? null : aiFindGroup(channel, first);
    if (first && first !== "/" && !dest) return `⚠️ ${arg}: 넣을 그룹 ${first}을(를) 찾지 못해 건너뜀`;
    const position = Math.max(0, parseInt(body.split("\n")[1], 10) || 0);
    const visible = (n) => n.kind === "group" || store.canAccessRoom(channel.id, n.id, client.userId, client.isAdmin);
    r = store.moveRoomLayoutNode(channel.id, room ? "room" : "group", (room || group).id, dest?.id || "", position, visible);
    done = `✅ ${arg} → ${dest ? `📁 ${dest.name}` : "채널 맨 바깥"}${position ? ` ${position}번째` : " 맨 끝"}으로 옮겼습니다.`;
  } else if (kind === "group") {
    const parent = arg ? aiFindGroup(channel, arg) : null;
    if (arg && !parent) return `⚠️ 그룹 만들기: 상위 그룹 ${arg}을(를) 찾지 못해 건너뜀`;
    if (!first) return "⚠️ 그룹 만들기: 이름이 비어 있음";
    r = store.addRoomGroup(channel.id, first, parent?.id || "");
    done = `✅ 📁 ${r.group?.name} 그룹을 만들었습니다.`;
  } else {
    const group = aiFindGroup(channel, arg);
    if (!group) return `⚠️ ${arg || kind}: 그룹을 찾지 못해 건너뜀`;
    if (kind === "group-rename") {
      if (!first) return `⚠️ ${arg}: 새 이름이 비어 있음`;
      r = store.renameRoomGroup(channel.id, group.id, first);
      done = `✅ 📁 ${group.name} → 📁 ${r.group?.name} 이름을 바꿨습니다.`;
    } else if (kind === "group-remove") {
      r = store.removeRoomGroup(channel.id, group.id);
      done = `✅ 📁 ${group.name} 그룹을 지웠습니다(안의 방은 바깥으로 꺼냈습니다).`;
    } else {
      return `⚠️ accord:${kind}: 모르는 지시라 건너뜀`;
    }
  }
  if (r.error) return `⚠️ ${arg || kind}: ${r.error}`;
  notifyChannelMembers(channel.id);
  return done;
}

// 모델 응답의 accord: 지시 블록을 요청한 사람(client)의 권한으로 실행하고, 블록을 뺀 표시용 텍스트 + 결과 메모를 돌려준다.
// ponytail: 채널의 모든 방을 다룰 수 있어서, 방 내용에 심어 둔 지시를 모델이 따르면 요청자 권한으로 실행된다.
//           읽은 내용은 "지시 아님"으로 감싸고, 실행 수를 묶고, 삭제는 막고, 한 일은 전부 결과 메모로 남긴다.
function applyAiActions(replyText, ctx, client, scoped) {
  const notes = [];
  let count = 0;
  let created = 0;
  const display = String(replyText || "").replace(AI_ACTION_RE, (_m, kind, rawArg, payload) => {
    const body = String(payload).replace(/\s+$/, "");
    const arg = String(rawArg).trim();
    if (++count > AI_ACTIONS_MAX) {
      if (count === AI_ACTIONS_MAX + 1) notes.push(`⚠️ 한 번에 ${AI_ACTIONS_MAX}개까지만 실행해서 나머지는 건너뛰었습니다.`);
      return "";
    }
    if (kind === "read" || kind === "stats") { notes.push(`⚠️ ${arg}: 읽기 횟수(${AI_READ_ROUNDS}번)를 넘어 더 읽지 못했습니다.`); return ""; }
    const channel = store.getChannel(ctx.channel.id) || ctx.channel; // 같은 답에서 방금 만든 방도 찾게 매번 새로
    if (kind === "move" || kind.startsWith("group")) {
      const note = applyAiLayoutAction(kind, arg, body, channel, client);
      if (note) notes.push(note);
      return "";
    }
    if (kind === "room") {
      const type = Object.keys(AI_ROOM_TYPES).find((k) => k === arg.toLowerCase() || AI_ROOM_TYPES[k] === arg);
      const name = body.split("\n")[0].replace(/#/g, "").trim();
      if (!type || !name) { notes.push(`⚠️ 방 만들기: 종류(${arg || "없음"})나 이름이 잘못됐습니다.`); return ""; }
      if (!store.canManageRooms(channel.id, client.userId, client.isAdmin)) { notes.push(`⚠️ #${name}: 방을 만들 권한이 없어 건너뜀`); return ""; }
      if (++created > AI_ROOMS_MAX) { notes.push(`⚠️ #${name}: 한 번에 방은 ${AI_ROOMS_MAX}개까지만 만듭니다.`); return ""; }
      const r = store.addRoom(channel.id, name, type, ctx.room.groupId || "");
      if (r.error) { notes.push(`⚠️ #${name}: ${r.error}`); return ""; }
      notifyChannelMembers(channel.id);
      notes.push(`✅ ${AI_ROOM_TYPES[type]} #${r.room.name} 을(를) 만들었습니다.`);
      return "";
    }
    const target = arg.startsWith("#") && matchAiRefName(arg.slice(1), aiRefCandidates({ channel, room: ctx.room }, scoped));
    if (!target) { notes.push(`⚠️ ${arg || kind}: 이 채널에서 찾지 못한 방이라 건너뜀`); return ""; }
    const room = target.room;
    const tctx = { channel, room };
    if (!store.canAccessRoom(channel.id, room.id, client.userId, client.isAdmin)) { notes.push(`⚠️ #${room.name}: 접근 권한이 없어 건너뜀`); return ""; }
    try {
      if (kind === "rename") {
        const name = body.split("\n")[0].replace(/#/g, "").trim();
        if (!name) { notes.push(`⚠️ #${room.name}: 새 이름이 비어 있음`); return ""; }
        if (!store.canRenameRoom(channel.id, client.userId, client.isAdmin)) { notes.push(`⚠️ #${room.name}: 이름을 바꿀 권한이 없어 건너뜀`); return ""; }
        const before = room.name;
        const r = store.renameRoom(channel.id, room.id, name);
        if (r.error) { notes.push(`⚠️ #${before}: ${r.error}`); return ""; }
        notifyChannelMembers(channel.id);
        notes.push(`✅ #${before} → #${r.room.name} 이름을 바꿨습니다.`);
        return "";
      }
      if (!isRoomWritable(tctx, client)) { notes.push(`⚠️ #${room.name}: 쓰기 권한이 없어 건너뜀`); return ""; }
      if (kind === "chat") {
        if (room.type !== "chat") { notes.push(`⚠️ #${room.name}: 채팅방이 아님`); return ""; }
        const cmsg = aiChatMessage(room.id, body, client);
        store.addMessage(room.id, cmsg);
        broadcastChat(channel, room.id, { type: "chat:message", message: cmsg });
        notes.push(`✅ #${room.name} 채팅에 메시지를 보냈습니다.`);
      } else if (kind === "memo" || kind === "memo-append") {
        if (room.type !== "memo") { notes.push(`⚠️ #${room.name}: 메모장이 아님`); return ""; }
        applyAiMemoWrite(room.id, kind === "memo-append" ? "append" : "replace", body, client);
        notes.push(`✅ #${room.name} 메모장을 ${kind === "memo-append" ? "이어썼" : "수정했"}습니다.`);
      } else if (kind === "note") {
        if (room.type !== "table") { notes.push(`⚠️ #${room.name}: 화이트보드가 아님`); return ""; }
        aiAddTableNote(room.id, body);
        notes.push(`✅ #${room.name} 화이트보드에 메모지를 붙였습니다.`);
      } else {
        notes.push(`⚠️ accord:${kind}: 모르는 지시라 건너뜀`);
        return "";
      }
    } catch (e) {
      notes.push(`⚠️ #${room.name}: 적용 실패 (${(e && e.message) || e})`);
      return "";
    }
    return echoAiBody(body);
  }).trim();
  return { display, notes };
}

function handleAiMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("ai:")) return false;
  switch (message.type) {
    case "ai:open": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (client.aiRoomId && client.aiRoomId !== ctx.room.id) leaveAiView(client);
      client.aiRoomId = ctx.room.id;
      const doc = store.getAiDoc(ctx.room.id);
      send(client, aiStatePayload(ctx, client, doc));
      broadcastPresence();
      return true;
    }
    case "ai:close": {
      leaveAiView(client);
      broadcastPresence();
      return true;
    }
    case "ai:models": {
      const channelId = String(message.channelId || "");
      if (!store.isChannelMember(channelId, client.userId, client.isAdmin)) return true;
      listAiModels(channelId).then((list) => send(client, { type: "ai:models", channelId, ...list }));
      return true;
    }
    case "ai:draft": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      const text = String(message.text || "").slice(0, AI_TEXT_MAX);
      let m = aiDrafts.get(ctx.room.id);
      if (text) {
        if (!m) { m = new Map(); aiDrafts.set(ctx.room.id, m); }
        m.set(client.userId, { text, name: client.name || "", at: Date.now() });
      } else if (m) {
        m.delete(client.userId);
        if (!m.size) aiDrafts.delete(ctx.room.id);
      }
      // 다른 사람에게만 내 입력 미리보기를 보낸다(입력창은 공유하지 않음).
      for (const c of clients.values()) {
        if (c.userId && c.userId !== client.userId && c.aiRoomId === ctx.room.id) {
          send(c, { type: "ai:draft", roomId: ctx.room.id, byId: client.userId, byName: client.name || "", text });
        }
      }
      return true;
    }
    case "ai:set-memory": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const memory = store.setAiMemory(ctx.room.id, { prompt: message.prompt, notes: message.notes });
      broadcastAi(ctx.room.id, { type: "ai:memory", roomId: ctx.room.id, memory });
      return true;
    }
    case "ai:set-settings": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const settings = store.setAiSettings(ctx.room.id, { model: message.model, thinking: message.thinking, refScope: message.refScope });
      broadcastAi(ctx.room.id, { type: "ai:settings", roomId: ctx.room.id, settings });
      return true;
    }
    case "ai:delete": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      if (aiBusy.has(ctx.room.id)) { send(client, { type: "ai:error", message: "AI 응답 중에는 대화를 삭제할 수 없습니다." }); return true; }
      const doc = store.getAiDoc(ctx.room.id);
      const idx = doc.sessions.findIndex((s) => s.id === String(message.sessionId || ""));
      if (idx < 0) { send(client, { type: "ai:error", message: "대화를 찾지 못했습니다." }); return true; }
      const [removed] = doc.sessions.splice(idx, 1);
      if (doc.activeSessionId === removed.id) {
        doc.activeSessionId = doc.sessions.length ? doc.sessions[doc.sessions.length - 1].id : "";
      }
      store.saveAiDoc(ctx.room.id, doc);
      broadcastAiState(ctx, doc);
      return true;
    }
    case "ai:new": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const doc = store.getAiDoc(ctx.room.id);
      if (doc.sessions.length >= AI_SESSIONS_MAX) {
        send(client, { type: "ai:error", message: `대화는 최대 ${AI_SESSIONS_MAX}개까지 만들 수 있습니다. 안 쓰는 대화를 지워주세요.` });
        return true;
      }
      const s = { id: crypto.randomBytes(8).toString("hex"), title: "새 대화", createdAt: Date.now(), messages: [] };
      doc.sessions.push(s);
      doc.activeSessionId = s.id;
      store.saveAiDoc(ctx.room.id, doc);
      broadcastAiState(ctx, doc, []);
      return true;
    }
    case "ai:switch": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      // 활성 대화는 방 전원이 공유하므로 읽기 전용 사용자가 바꾸지 못하게 한다.
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const doc = store.getAiDoc(ctx.room.id);
      const target = doc.sessions.find((s) => s.id === String(message.sessionId || ""));
      if (!target) { send(client, { type: "ai:error", message: "대화를 찾지 못했습니다." }); return true; }
      doc.activeSessionId = target.id;
      store.saveAiDoc(ctx.room.id, doc);
      broadcastAiState(ctx, doc, target.messages);
      return true;
    }
    case "ai:add-file": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      if (!store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
        send(client, { type: "ai:error", message: "파일을 첨부할 권한이 없습니다." });
        return true;
      }
      const url = String(message.url || "");
      if (!/^\/uploads\/[a-f0-9]{24}_[A-Za-z0-9._-]+$/.test(url) || !store.isUploadOwner(url, client.userId)) {
        send(client, { type: "ai:error", message: "잘못된 파일입니다." });
        return true;
      }
      const files = store.addAiFile(ctx.room.id, {
        url,
        name: String(message.name || "file").slice(0, 200),
        mime: String(message.mime || "").slice(0, 100),
        size: Number(message.size) || 0,
        addedBy: client.userId,
      });
      if (!files) {
        send(client, { type: "ai:error", message: `파일은 최대 ${store.AI_FILES_MAX}개까지 추가할 수 있습니다. 먼저 하나를 지워주세요.` });
        return true;
      }
      broadcastAi(ctx.room.id, { type: "ai:files", roomId: ctx.room.id, files: aiFilesForClient(files) });
      return true;
    }
    case "ai:remove-file": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const files = store.removeAiFile(ctx.room.id, message.fileId);
      if (!files) { send(client, { type: "ai:error", message: "파일을 찾지 못했습니다." }); return true; }
      broadcastAi(ctx.room.id, { type: "ai:files", roomId: ctx.room.id, files: aiFilesForClient(files) });
      return true;
    }
    case "ai:send": {
      const ctx = resolveAiRoom(client, message.roomId);
      if (!ctx) return true;
      if (!isRoomWritable(ctx, client)) { send(client, { type: "ai:error", message: "읽기 전용 방입니다." }); return true; }
      const text = String(message.text || "").replace(/\s+$/, "").slice(0, AI_TEXT_MAX);
      const files = cleanChatFiles(message.files, client.userId).slice(0, AI_ATTACH_MAX);
      if (!text && !files.length) { send(client, { type: "ai:error", message: "빈 메시지는 보낼 수 없습니다." }); return true; }
      const { keys } = store.getAiSecret(ctx.channel.id);
      const doc = store.getAiDoc(ctx.room.id);
      let model = doc.settings.model || store.getAiConfig(ctx.channel.id).model;
      if (!model) {
        send(client, { type: "ai:error", message: Object.keys(keys).length ? "사용할 모델을 먼저 고르세요." : "AI API 키가 없습니다. 채널 관리 → AI방 설정에서 Gemini, Claude, GPT 키 중 하나를 등록하세요." });
        return true;
      }
      if (!keys[store.aiProviderOf(model)]) {
        send(client, { type: "ai:error", message: `${model} 모델을 쓰려면 ${AI_PROVIDER_LABEL[store.aiProviderOf(model)]} 키가 필요합니다. 채널 관리 → AI방 설정에서 등록하거나 다른 모델을 고르세요.` });
        return true;
      }
      if (files.length && !store.canAttach(ctx.channel.id, client.userId, client.isAdmin)) {
        send(client, { type: "ai:error", message: "파일을 첨부할 권한이 없습니다." });
        return true;
      }
      if (aiBusy.has(ctx.room.id)) { send(client, { type: "ai:error", message: "AI가 이미 응답 중입니다. 잠시 후 다시 시도하세요." }); return true; }
      // 한 사람이 여러 AI방에 동시에 요청을 걸어 채널 키 비용을 불리지 못하게 사용자당 1건만 허용한다.
      if (aiBusyUsers.has(client.userId)) { send(client, { type: "ai:error", message: "보낸 요청의 응답이 끝난 뒤 다시 시도하세요." }); return true; }

      const session = aiEnsureSession(doc);
      const user = store.findById(client.userId);
      const userMsg = { role: "user", text, at: Date.now(), userId: client.userId, name: user ? user.displayName : client.name };
      if (files.length) userMsg.files = files;
      session.messages.push(userMsg);
      if (session.title === "새 대화") session.title = (text || files[0]?.name || "새 대화").slice(0, 40);
      store.saveAiDoc(ctx.room.id, doc);
      // 보낸 사람 본인의 입력 미리보기만 지운다.
      const dm = aiDrafts.get(ctx.room.id);
      if (dm) { dm.delete(client.userId); if (!dm.size) aiDrafts.delete(ctx.room.id); }
      broadcastAi(ctx.room.id, { type: "ai:message", roomId: ctx.room.id, sessionId: session.id, message: userMsg });
      broadcastAi(ctx.room.id, { type: "ai:draft", roomId: ctx.room.id, byId: client.userId, byName: client.name || "", text: "" });

      // 사용자가 #으로 지정한 방은 미리 읽어 문맥에 넣는다. 그 밖의 방은 모델이 accord:read 로 읽어 간다.
      const scoped = doc.settings.refScope;
      // 첨부 파일을 먼저 읽어 그 용량만큼 그림판 이미지 몫을 줄인다(합쳐서 요청 상한을 넘지 않게).
      const attach = files.length ? buildAiAttachmentParts(files) : { imageParts: [], extraText: "" };
      const attachBytes = attach.imageParts.reduce((n, p) => n + p.inlineData.data.length, 0);
      const turn = { bytes: 0, max: Math.max(0, Math.min(AI_REF_IMG_BUDGET, AI_REQ_IMG_MAX - attachBytes)), work: AI_REF_DRAW_WORK, done: new Set() };
      const refs = resolveAiRefs(text, ctx, client, scoped, turn);

      aiBusy.add(ctx.room.id);
      aiBusyUsers.add(client.userId);
      broadcastAi(ctx.room.id, { type: "ai:thinking", roomId: ctx.room.id, on: true });
      // 자동 모델 선택: 그림 요청 같으면 이번 턴만 이미지 모델로. 방 설정(doc.settings.model)은 그대로 둔다.
      let autoNote = "";
      if (keys.gemini && text && !/image/i.test(model) && store.aiWantsImage(text)) {
        model = store.AI_AUTO_IMAGE_MODEL;
        autoNote = `🎨 그림 요청으로 보고 ${model} 모델로 답합니다`;
      }
      let system = store.buildAiSystemInstruction(doc, store.getAiGlobalPrompt());
      system += `\n\n${store.buildAiChannelBlock(aiChannelRooms(ctx, client, scoped), {
        tree: store.canManageRooms(ctx.channel.id, client.userId, client.isAdmin) ? aiRoomTree(ctx.channel, client) : "",
        stats: store.isChannelOwner(ctx.channel.id, client.userId, client.isAdmin),
      })}`;
      if (refs.length) system += `\n\n${store.buildAiReferenceBlock(refs)}`;
      const contents = store.toGeminiContents(session.messages, AI_CONTEXT_TURNS);
      if (files.length) {
        // 방금 보낸 메시지(마지막 항목)에만 실제 파일 내용을 실어 보낸다(디스크 I/O라 순수함수 밖에서 처리).
        const { imageParts, extraText } = attach;
        const last = contents[contents.length - 1];
        if (last) {
          if (extraText) last.parts.push({ text: extraText.trim() });
          last.parts.push(...imageParts);
        }
      }
      // #으로 지정한 그림판의 그림도 방금 보낸 메시지에 이미지로 싣는다.
      const refImages = refs.flatMap((r) => r.images || []);
      if (refImages.length) contents[contents.length - 1]?.parts.push(...refImages);
      const provider = store.aiProviderOf(model);
      const call = { gemini: callGemini, anthropic: callClaude, openai: callOpenAi }[provider];
      const ask = () => call({ apiKey: keys[provider], model, system, thinking: doc.settings.thinking, contents, channelId: ctx.channel.id });
      // 모델이 accord:read 를 담아 답하면 그 방들을 읽어 붙이고 다시 묻는다(그 답의 다른 블록은 버린다 — 다음 답에서 또 나와 두 번 실행되지 않게).
      const read = [];
      const run = async () => {
        let reply = await ask();
        for (let round = 0; round < AI_READ_ROUNDS && !autoNote; round++) {
          const blocks = [...String(reply.text || "").matchAll(AI_ACTION_RE)];
          const asked = (kind) => blocks.filter((m) => m[1] === kind).map((m) => m[2]).join(" ");
          const got = [...resolveAiRefs(asked("read"), ctx, client, scoped, turn), ...resolveAiStats(asked("stats"), ctx, client)];
          if (!got.length) break;
          read.push(...got.map((r) => `#${r.name}${r.type === "stats" ? " 통계" : ""}`));
          contents.push({ role: "model", parts: [{ text: reply.text }] });
          contents.push({ role: "user", parts: [{ text: `${store.buildAiReferenceBlock(got)}\n\n위 내용을 바탕으로 원래 요청에 이어서 답하세요.` }, ...got.flatMap((r) => r.images || [])] });
          reply = await ask();
        }
        return reply;
      };
      run()
        .then((reply) => {
          const fresh = store.getAiDoc(ctx.room.id);
          const s = fresh.sessions.find((x) => x.id === session.id);
          if (!s) return;
          // 생성된 이미지는 세션 JSON 이 아니라 업로드 저장소에 두고, 메시지에는 URL 만 남긴다.
          const urls = [];
          for (const img of reply.images || []) {
            try {
              const saved = store.saveUpload({ buffer: Buffer.from(img.dataB64, "base64"), name: `ai${AI_IMG_MIME[img.mime] || ".png"}`, mime: img.mime });
              urls.push(`/uploads/${saved.fileName}`);
            } catch (e) { console.error("[ai] 이미지 저장 실패:", e?.message || e); }
          }
          // accord: 지시 블록 실행(#으로 지정한 방만) 후, 블록을 뺀 텍스트 + 결과 요약을 남긴다.
          const { display, notes } = applyAiActions(reply.text, ctx, client, scoped);
          if (read.length) notes.unshift(`📖 ${read.join(", ")} 읽음`);
          let outText = display;
          if (autoNote) notes.unshift(autoNote);
          if (reply.imageBlockReason) notes.push(`⚠️ 이미지가 생성되지 않았습니다 (사유: ${reply.imageBlockReason})`);
          if (reply.truncated) notes.push("⚠️ 답변이 길어 중간에 잘렸습니다.");
          if (notes.length) outText += `${outText ? "\n\n" : ""}> ${notes.join("\n> ")}`;
          const aiMsg = { role: "model", text: outText, at: Date.now(), model };
          if (urls.length) aiMsg.images = urls;
          s.messages.push(aiMsg);
          store.saveAiDoc(ctx.room.id, fresh);
          broadcastAi(ctx.room.id, { type: "ai:message", roomId: ctx.room.id, sessionId: s.id, message: aiMsg });
          broadcastAi(ctx.room.id, { type: "ai:sessions", roomId: ctx.room.id, sessions: aiSessionMetas(fresh), activeSessionId: fresh.activeSessionId });
        })
        .catch((err) => {
          broadcastAi(ctx.room.id, { type: "ai:error", roomId: ctx.room.id, message: String(err && err.message || err || "AI 응답 실패") });
        })
        .finally(() => {
          aiBusy.delete(ctx.room.id);
          aiBusyUsers.delete(client.userId);
          broadcastAi(ctx.room.id, { type: "ai:thinking", roomId: ctx.room.id, on: false });
        });
      return true;
    }
    default:
      return false;
  }
}

// ===== 공동 메모장 (OT 실시간 협업) =====
// 방별 메모 문서를 메모리에 두고 OT로 동시편집을 병합한다. history는 서버 실행 중에만 유지되고
// 텍스트는 디바운스로 파일에 저장된다(서버 재시작 시 파일에서 재적재, rev는 0부터).
const memoDocs = new Map(); // roomId -> { text, history:[], cursors:Map(clientId->cursor), saveTimer }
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
const TABLE_NOTE_OT_MAX_CHARS = 40000; // 메모지는 4000자 상한이라 기록도 작게 — 보드당 메모지 500장 × 이 값이 상한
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

const memoRev = (d) => d.base + d.history.length;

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

// ===== 공동 그림판 =====
// 방별 캔버스 문서를 메모리에 두고, stroke/레이어 변경을 그리는 사람 전원에게 브로드캐스트한다.
// 텍스트 메모(OT)와 달리 그림은 append-only(획 추가) + 레이어 조작이라 last-write 병합이 필요 없다.
// 늦게 들어온 사람은 draw:open 시 전체 문서를 받아 그대로 리플레이한다.
const drawDocs = new Map(); // roomId -> { doc, saveTimer }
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

// ===== 화이트보드 방 (내부 타입은 "table") =====
// 파일 카드·메모지·화살표를 함께 보는 공유 작업대. 배치는 마지막에 보낸 값이 이긴다(서버 순서 = 정답).
const tableDocs = new Map(); // roomId -> { doc, saveTimer, texts } — texts: 메모지 id -> { ops, base } 글 op 기록(메모리에만, OT 용)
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

// ===== 전역 로그 =====
// 채널 단위 이벤트 타임라인(통화 입/퇴장·그림판 참여·메모 편집·채널 참여). 방이 아니라 채널에 종속되므로
// 로그방이 여러 개여도 같은 피드를 본다. 이벤트마다 파일에 append 하고, 그 채널의 로그방을 보고 있는
// 클라이언트에게만 실시간 전달한다(안 보는 사람은 다음에 열 때 전체 history 를 받는다).
const LOG_THROTTLE = new Map(); // key -> lastTs. 연속 이벤트(편집·재접속) 도배 방지.

// windowMs 안에 같은 key 이벤트가 또 오면 false(기록 생략), 아니면 true 로 통과시키고 시각을 갱신.
function logThrottleOk(key, windowMs) {
  const now = Date.now();
  const last = LOG_THROTTLE.get(key) || 0;
  if (now - last < windowMs) return false;
  LOG_THROTTLE.set(key, now);
  return true;
}

function logChannelEvent(channelId, actor, type, extra = {}) {
  if (!channelId || !type) return;
  const user = actor && actor.userId ? store.findById(actor.userId) : null;
  const entry = {
    id: crypto.randomBytes(6).toString("hex"),
    type,
    at: Date.now(),
    userId: actor ? actor.userId : "",
    name: user ? (user.displayName || user.username || "") : (actor ? actor.name : ""),
    ...extra,
  };
  store.appendChannelLog(channelId, entry);
  for (const c of clients.values()) {
    if (c.logChannelId === channelId) send(c, { type: "log:entry", channelId, entry });
  }
}

function resolveLogRoom(client, roomId) {
  const found = store.findRoom(String(roomId || ""));
  if (!found || found.room.type !== "log") {
    send(client, { type: "log-error", message: "로그방을 찾지 못했습니다." });
    return null;
  }
  if (!store.isChannelMember(found.channel.id, client.userId, client.isAdmin)) {
    send(client, { type: "log-error", message: "채널 멤버만 이용할 수 있습니다." });
    return null;
  }
  if (!store.canAccessRoom(found.channel.id, found.room.id, client.userId, client.isAdmin)) {
    send(client, { type: "log-error", message: "로그방에 접근할 권한이 없습니다." });
    return null;
  }
  return found;
}

function handleLogMessage(client, message) {
  if (typeof message.type !== "string" || !message.type.startsWith("log:")) return false;
  if (!client.userId) {
    send(client, { type: "log-error", message: "로그인이 필요합니다." });
    return true;
  }
  switch (message.type) {
    case "log:open": {
      const ctx = resolveLogRoom(client, message.roomId);
      if (!ctx) return true;
      client.logRoomId = ctx.room.id;
      client.logChannelId = ctx.channel.id;
      send(client, {
        type: "log:history",
        roomId: ctx.room.id,
        channelId: ctx.channel.id,
        entries: store.getChannelLog(ctx.channel.id),
      });
      broadcastPresence(); // 이 방을 보고 있다고 다른 사람에게 알림
      return true;
    }
    case "log:close": {
      client.logRoomId = "";
      client.logChannelId = "";
      broadcastPresence();
      return true;
    }
    default:
      return false;
  }
}

// ===== 다이렉트 메시지(1:1 DM) =====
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

// klipy/tenor/giphy 같은 gif 페이지 링크의 og:image를 대신 가져와 클라이언트에 알려준다.
// 리다이렉트는 SSRF 우회에 쓰일 수 있어 따라가지 않고, 응답 크기·시간도 제한한다.
function fetchLinkPreviewImage(res, rawUrl) {
  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    sendJson(res, 400, { error: "invalid url" });
    return;
  }
  if (target.protocol !== "https:" || target.port || !LINK_PREVIEW_HOSTS.has(target.hostname.toLowerCase())) {
    sendJson(res, 400, { error: "unsupported host" });
    return;
  }
  const upstreamReq = https.get(
    target,
    { timeout: LINK_PREVIEW_TIMEOUT_MS, rejectUnauthorized: !LINK_PREVIEW_INSECURE, headers: { "user-agent": "Mozilla/5.0 (compatible; AccordLinkPreview/1.0)" } },
    (upstream) => {
      if (upstream.statusCode !== 200) {
        upstream.resume();
        sendJson(res, 502, { error: "upstream error" });
        return;
      }
      let body = "";
      let bytes = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        sendJson(res, 200, { image: extractOgImage(body) });
      };
      upstream.setEncoding("utf8");
      upstream.on("data", (chunk) => {
        if (done) return;
        bytes += Buffer.byteLength(chunk);
        if (bytes > LINK_PREVIEW_MAX_BYTES) {
          upstream.destroy();
          finish();
          return;
        }
        body += chunk;
      });
      upstream.on("end", finish);
      upstream.on("error", () => {
        if (!done) sendJson(res, 502, { error: "fetch failed" });
      });
    }
  );
  upstreamReq.on("timeout", () => upstreamReq.destroy());
  upstreamReq.on("error", () => {
    if (!res.headersSent) sendJson(res, 502, { error: "fetch failed" });
  });
}

function extractOgImage(html) {
  const match =
    html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i);
  const image = match ? match[1] : "";
  return /^https?:\/\//i.test(image) ? image : "";
}

function sendJson(res, status, payload) {
  sendCors(res, status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, text) {
  sendCors(res, status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

function sendCors(res, status, headers = {}) {
  res.writeHead(status, {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-file-name, x-auth-token",
    // 기본 보안 헤더: MIME 스니핑 방지 · 클릭재킹(iframe 삽입) 방지 · 리퍼러 미전송.
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    // 스크립트는 우리 서버 파일만 실행한다(렌더러에 XSS 구멍이 생겨도 인라인 스크립트·javascript: 링크는 막힘).
    "content-security-policy": "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    ...headers,
  });
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    // 업로드 파일용
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
    ".zip": "application/zip",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  }[ext] || "application/octet-stream";
}

function getIceServers() {
  const servers = [];
  const stunUrls = splitUrlList(process.env.STUN_URLS || "stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478");
  if (stunUrls.length) servers.push({ urls: stunUrls.length === 1 ? stunUrls[0] : stunUrls });

  const turnUrls = splitUrlList(process.env.TURN_URLS || process.env.TURN_URL || process.env.TURNS_URL || "");
  if (turnUrls.length) {
    servers.push({
      urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
      username: process.env.TURN_USERNAME || "",
      credential: process.env.TURN_CREDENTIAL || "",
    });
  }
  return servers;
}

function hasTurnServer() {
  return splitUrlList(process.env.TURN_URLS || process.env.TURN_URL || process.env.TURNS_URL || "").length > 0;
}

function hasStunServer() {
  return splitUrlList(process.env.STUN_URLS || "stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478").length > 0;
}

function splitUrlList(value) {
  return String(value || "")
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function printTurnStatus() {
  const stunUrls = splitUrlList(process.env.STUN_URLS || "stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478");
  const turnUrls = splitUrlList(process.env.TURN_URLS || process.env.TURN_URL || process.env.TURNS_URL || "");
  console.log(`ICE: STUN ${stunUrls.length ? stunUrls.join(", ") : "none"}`);
  if (turnUrls.length) {
    console.log(`ICE: TURN ${turnUrls.join(", ")} username=${process.env.TURN_USERNAME ? "set" : "empty"} credential=${process.env.TURN_CREDENTIAL ? "set" : "empty"}`);
    const privateTurn = turnUrls.filter((url) => /(?:^|[:/@])(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(url));
    if (privateTurn.length) {
      console.log("경고: TURN 주소가 사설 IP입니다. 외부(친구) 클라이언트는 relay 후보를 만들 수 없어 연결이 실패합니다.");
      console.log("  공인 IP로 재설정: TURN_HOST=<공인IP> ./scripts/mac/setup-turn-mac.sh 실행 후 서버 재시작");
      console.log("  공유기 포트포워딩 필요: 3478/TCP+UDP, relay 49160-49200/TCP+UDP → Mac");
    }
    return;
  }
  console.log("ICE: TURN not configured.");
  console.log("Windows/Parallels/external clients can fail without TURN.");
  console.log("Run start-server-mac.command on the Mac server, or create server.env with:");
  console.log("  TURN_URLS=turn:YOUR_MAC_HOST:3478?transport=udp,turn:YOUR_MAC_HOST:3478?transport=tcp");
  console.log("  TURN_USERNAME=your-user");
  console.log("  TURN_CREDENTIAL=your-password");
  console.log("  STUN_URLS=stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478");
}

function loadServerEnvFiles() {
  for (const fileName of ["server.env", ".env"]) {
    const filePath = path.join(__dirname, fileName);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!match || Object.prototype.hasOwnProperty.call(process.env, match[1])) continue;
      process.env[match[1]] = unquoteEnvValue(match[2].trim());
    }
  }
}

function unquoteEnvValue(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function loadTlsOptions() {
  try {
    if (!fs.existsSync(CERT_FILE) || !fs.existsSync(KEY_FILE)) createCertificate();
    return {
      cert: fs.readFileSync(CERT_FILE),
      key: fs.readFileSync(KEY_FILE),
    };
  } catch {
    return null;
  }
}

// 자체서명 인증서를 Node 만으로 만든다(openssl 이 없는 윈도우에서도 HTTPS 가 되게).
// X.509 v3, RSA 2048 + SHA-256, SAN 에 localhost·127.0.0.1·LAN IP, 10년.
function createCertificate() {
  fs.mkdirSync(CERT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts);
    const len = [];
    for (let n = body.length; n > 0; n >>= 8) len.unshift(n & 0xff);
    const head = body.length < 0x80 ? [body.length] : [0x80 | len.length, ...len];
    return Buffer.concat([Buffer.from([tag, ...head]), body]);
  };
  const oid = (dotted) => {
    const [a, b, ...rest] = dotted.split(".").map(Number);
    const bytes = [a * 40 + b];
    for (const v of rest) {
      const chunk = [v & 0x7f];
      for (let x = v >> 7; x > 0; x >>= 7) chunk.unshift(0x80 | (x & 0x7f));
      bytes.push(...chunk);
    }
    return der(0x06, Buffer.from(bytes));
  };
  const seq = (...parts) => der(0x30, ...parts);
  const utcTime = (date) => der(0x17, Buffer.from(date.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"));
  const name = seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, Buffer.from("Accord Local")))));
  const sha256WithRsa = seq(oid("1.2.840.113549.1.1.11"), der(0x05));
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // 양수 + 첫 바이트 0 아님
  const lanIp = getLanIp();
  const altNames = [der(0x82, Buffer.from("localhost")), der(0x87, Buffer.from([127, 0, 0, 1]))];
  if (lanIp) altNames.push(der(0x87, Buffer.from(lanIp.split(".").map(Number))));
  const now = new Date();
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // v3
    der(0x02, serial),
    sha256WithRsa,
    name,
    seq(utcTime(new Date(now.getTime() - 86400000)), utcTime(new Date(now.getTime() + 3650 * 86400000))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, seq(seq(oid("2.5.29.17"), der(0x04, seq(...altNames))))),
  );
  const cert = seq(tbs, sha256WithRsa, der(0x03, Buffer.from([0]), crypto.sign("sha256", tbs, privateKey)));
  const pem = cert.toString("base64").match(/.{1,64}/g).join("\n");
  fs.writeFileSync(KEY_FILE, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  fs.writeFileSync(CERT_FILE, `-----BEGIN CERTIFICATE-----\n${pem}\n-----END CERTIFICATE-----\n`);
}

function getLanIp() {
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const item of interfaces || []) {
      if (item.family === "IPv4" && !item.internal) return item.address;
    }
  }
  return "";
}

function getLanUrl(protocol, port) {
  const ip = getLanIp();
  return ip ? `${protocol}://${ip}:${port}` : "";
}

function cleanHost(value) {
  return String(value || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
}

function cleanPublicUrl(value, host, port) {
  const raw = String(value || "").trim();
  if (raw) return raw.replace(/\/$/, "");
  if (!host) return "";
  return `https://${host.replace(/:\d+$/, "")}:${port}`;
}
