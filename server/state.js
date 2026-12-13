// ===== 서버 공유 상태 · 설정값 (값은 여기서만 내보낸다. 값이라 module.exports 는 맨 아래) =====
const path = require("node:path");
const { cleanHost, cleanPublicUrl } = require("./env");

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
const PUBLIC_DIR = path.join(__dirname, "..", "public");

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
const CERT_FILE = path.resolve(process.env.SSL_CERT_FILE || path.join(__dirname, "..", ".cert", "cert.pem"));
const KEY_FILE = path.resolve(process.env.SSL_KEY_FILE || path.join(__dirname, "..", ".cert", "key.pem"));
const CERT_DIR = path.dirname(CERT_FILE);

const clients = new Map();
const rooms = new Map();
const statsCache = new Map();
const aiDrafts = new Map(); // roomId -> Map(userId -> { text, name, at })
const aiModelCache = new Map(); // channelId -> { until, promise } — 멤버가 방을 열 때마다 공급자를 부르지 않게 한다.
const memoDocs = new Map(); // roomId -> { text, history:[], cursors:Map(clientId->cursor), saveTimer }
const TABLE_NOTE_OT_MAX_CHARS = 40000; // 메모지는 4000자 상한이라 기록도 작게 — 보드당 메모지 500장 × 이 값이 상한
const memoRev = (d) => d.base + d.history.length;
const drawDocs = new Map(); // roomId -> { doc, saveTimer }
const tableDocs = new Map(); // roomId -> { doc, saveTimer, texts } — texts: 메모지 id -> { ops, base } 글 op 기록(메모리에만, OT 용)
module.exports = { PORT, HOST, PUBLIC_HOST, PUBLIC_URL, REQUIRE_HTTPS, TRUST_PROXY, ALLOW_SIGNUP, MAX_ROOM_LIMIT, CALL_RING_INTERVAL_MS, callRingAt, MEMO_SEARCH_PER_SEC, memoSearchWindow, MEMO_MAX_OPEN, PUBLIC_DIR, MAX_MESSAGE_BYTES, MAX_PRE_AUTH_MESSAGE_BYTES, MAX_SIGNAL_BYTES, MAX_MESSAGE_FRAGMENTS, MAX_SEND_BUFFER_BYTES, MAX_UPLOADS_PER_USER, MAX_CONN_PER_IP, MAX_TOTAL_CLIENTS, MSG_BUCKET_CAP, MSG_REFILL_PER_MS, MSG_FLOOD_CLOSE, AUTH_ATTEMPT_MAX, AUTH_WINDOW_MS, LINK_PREVIEW_HOSTS, LINK_PREVIEW_MAX_BYTES, LINK_PREVIEW_TIMEOUT_MS, LINK_PREVIEW_INSECURE, PRE_AUTH_TYPES, EXTRA_WS_ORIGINS, ipConnCounts, authAttempts, activeUploads, CERT_FILE, KEY_FILE, CERT_DIR, clients, rooms, statsCache, aiDrafts, aiModelCache, memoDocs, TABLE_NOTE_OT_MAX_CHARS, memoRev, drawDocs, tableDocs };
