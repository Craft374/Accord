// ===== 저장소 바탕 (데이터 폴더 경로 · 상한값 · 폴더 잠금 · JSON 읽기/쓰기) =====
const fs = require("node:fs");
const path = require("node:path");

// 서버 앱(server-app)은 앱 폴더가 읽기 전용이라 ACCORD_DATA_DIR 로 쓰기 가능한 곳을 넘긴다.
const DATA_DIR = path.resolve(process.env.ACCORD_DATA_DIR || path.join(__dirname, "..", "server-data"));
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const CHANNELS_FILE = path.join(DATA_DIR, "channels.json");
const MESSAGES_DIR = path.join(DATA_DIR, "messages");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const UPLOAD_OWNERS_FILE = path.join(DATA_DIR, "upload-owners.json"); // { [파일명]: userId } — 첨부 시 본인 파일인지 확인용
const MEMO_DIR = path.join(DATA_DIR, "memo");
const AI_DIR = path.join(DATA_DIR, "ai");
const AI_KEYS_FILE = path.join(DATA_DIR, "ai-keys.json"); // { [channelId]: { keys: { gemini, anthropic, openai }, model } } — 클라이언트로 절대 나가지 않음
const AI_GLOBAL_FILE = path.join(DATA_DIR, "ai-global.json"); // { prompt } — 모든 AI방 공통 프롬프트(서버 관리자)
const DRAW_DIR = path.join(DATA_DIR, "draw");
const TABLE_DIR = path.join(DATA_DIR, "table");
const LOG_DIR = path.join(DATA_DIR, "log");
const DM_DIR = path.join(DATA_DIR, "dm");
const DM_INDEX_FILE = path.join(DATA_DIR, "dm-threads.json");
const STATS_DIR = path.join(DATA_DIR, "stats");
const MAX_MESSAGES_PER_ROOM = 1000; // 방별 보관 메시지 상한(초과 시 오래된 것부터 정리)
const MAX_LOG_PER_CHANNEL = 500; // 채널별 보관 로그 상한(초과 시 오래된 것부터 정리)
const MAX_DM_PER_THREAD = 2000; // DM 대화별 보관 메시지 상한
const UPLOAD_MAX_BYTES = 50 * 1024 * 1024; // 파일 업로드 최대 50MB
const MEMO_MAX_LEN = 200000; // 메모장 최대 길이(약 200KB)
const DRAW_MAX_BYTES = 8 * 1024 * 1024; // 그림판 문서 최대 크기(약 8MB, 붙여넣은 이미지 포함)
const DRAW_MIN_SIZE = 200;
const DRAW_MAX_SIZE = 4000;

const CODE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"; // base36
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 혼동 문자 제외
const MAX_CONN_LOG = 40; // 유저별 접속 로그 보관 개수
const AVATAR_MAX_LEN = 400000; // 프로필 이미지 data URL 최대 길이(약 300KB)
const BANNER_MAX_LEN = 900000; // 프로필 배경 이미지 data URL 최대 길이(약 670KB)
const ROOM_TYPES = ["voice", "chat", "memo", "draw", "table", "log", "ai"];
const DEFAULT_AI_MODEL = "gemini-2.5-flash";
const DEFAULT_ROOM_LIMIT = 8; // 통화방 기본 정원
const ROOM_LIMIT_MAX = 99;
const ROOM_LAYOUT_MAX_DEPTH = 32;

// 같은 데이터 폴더를 서버 둘이 동시에 쓰면(서버 앱 + npm run server 등) 서로 덮어써서 데이터가 깨진다.
// 먼저 켠 서버의 PID 를 server.lock 에 적어 두고, 그 프로세스가 살아 있으면 뒤에 켠 서버는 시작하지 않는다.
function lockDataDir() {
  const lockFile = path.join(DATA_DIR, "server.lock");
  const owner = Number(readJson(lockFile, 0));
  if (owner && owner !== process.pid && isProcessAlive(owner)) {
    console.error(`이 데이터 폴더를 다른 Accord 서버(PID ${owner})가 쓰고 있습니다: ${DATA_DIR}`);
    process.exit(1);
  }
  fs.writeFileSync(lockFile, String(process.pid));
  process.on("exit", () => {
    try {
      if (Number(fs.readFileSync(lockFile, "utf8")) === process.pid) fs.rmSync(lockFile);
    } catch {}
  });
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const TABLE_MAX_ITEMS = 500;
const TABLE_NOTE_TEXT_MAX = 4000;
const AI_FILES_MAX = 12;
// 그림 요청으로 자동 전환할 때 쓰는 모델. 접미사 없이 동작하는 안정 이미지 모델.
const AI_AUTO_IMAGE_MODEL = "gemini-2.5-flash-image";
module.exports = { DATA_DIR, USERS_FILE, SESSIONS_FILE, CHANNELS_FILE, MESSAGES_DIR, UPLOADS_DIR, UPLOAD_OWNERS_FILE, MEMO_DIR, AI_DIR, AI_KEYS_FILE, AI_GLOBAL_FILE, DRAW_DIR, TABLE_DIR, LOG_DIR, DM_DIR, DM_INDEX_FILE, STATS_DIR, MAX_MESSAGES_PER_ROOM, MAX_LOG_PER_CHANNEL, MAX_DM_PER_THREAD, UPLOAD_MAX_BYTES, MEMO_MAX_LEN, DRAW_MAX_BYTES, DRAW_MIN_SIZE, DRAW_MAX_SIZE, CODE_ALPHABET, INVITE_ALPHABET, MAX_CONN_LOG, AVATAR_MAX_LEN, BANNER_MAX_LEN, ROOM_TYPES, DEFAULT_AI_MODEL, DEFAULT_ROOM_LIMIT, ROOM_LIMIT_MAX, ROOM_LAYOUT_MAX_DEPTH, lockDataDir, isProcessAlive, readJson, writeJsonAtomic, TABLE_MAX_ITEMS, TABLE_NOTE_TEXT_MAX, AI_AUTO_IMAGE_MODEL, AI_FILES_MAX };
