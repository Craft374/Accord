// ===== 서버 네트워크 도우미 (링크 미리보기 · HTTP 응답 · ICE · 인증서 · LAN 주소) =====
module.exports = { fetchLinkPreviewImage, extractOgImage, sendJson, sendText, sendCors, getContentType, getIceServers, hasTurnServer, hasStunServer, splitUrlList, printTurnStatus, loadTlsOptions, createCertificate, getLanIp, getLanUrl };
const crypto = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const { CERT_DIR, CERT_FILE, KEY_FILE, LINK_PREVIEW_HOSTS, LINK_PREVIEW_INSECURE, LINK_PREVIEW_MAX_BYTES, LINK_PREVIEW_TIMEOUT_MS } = require("./state");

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
