// ===== 계정 · 세션 저장 =====
module.exports = { loadUsers, persistUsers, persistSessions, hashPassword, verifyPassword, codeFromCounter, hasLetterAndDigit, isCodeTaken, nextCode, normalizeUsername, validateUsername, validatePassword, cleanDisplayName, cleanAvatar, cleanBanner, cleanBannerGradient, findByUsername, findByCode, findById, createUser, authenticate, changePassword, updateProfile, recordConnection, createSession, getUserByToken, destroySession, destroyUserSessions, seedAdmin, listUsers, listHostUsers, resetPassword, setAdmin, setUserCode, removeUserRecord, sanitizeUser, sanitizeUserAdmin };
const crypto = require("node:crypto");
const { AVATAR_MAX_LEN, BANNER_MAX_LEN, CODE_ALPHABET, MAX_CONN_LOG, SESSIONS_FILE, USERS_FILE, readJson, writeJsonAtomic } = require("./base");

let db = { users: [], codeCounter: 0 };
let sessions = Object.create(null); // token -> { userId, createdAt }. 상속 속성(constructor 등)이 토큰으로 잡히지 않게 프로토타입 없음

function loadUsers() {
  db = readJson(USERS_FILE, { users: [], codeCounter: 0 });
  if (!Array.isArray(db.users)) db.users = [];
  if (!Number.isFinite(db.codeCounter)) db.codeCounter = 0;
  const savedSessions = readJson(SESSIONS_FILE, {});
  sessions = Object.assign(Object.create(null), savedSessions && typeof savedSessions === "object" ? savedSessions : {});
}

function persistUsers() {
  writeJsonAtomic(USERS_FILE, db);
}

function persistSessions() {
  writeJsonAtomic(SESSIONS_FILE, sessions);
}

// ---- 비밀번호 해시(scrypt) ----
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  const test = crypto.scryptSync(String(password), salt, 64).toString("hex");
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(test, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- 고유 코드(#AD19: 영문+숫자 혼합, 순서대로) ----
function codeFromCounter(n) {
  let s = "";
  let x = n;
  for (let i = 0; i < 4; i++) {
    s = CODE_ALPHABET[x % 36] + s;
    x = Math.floor(x / 36);
  }
  return s;
}

function hasLetterAndDigit(code) {
  return /[0-9]/.test(code) && /[A-Z]/.test(code);
}

function isCodeTaken(code) {
  return db.users.some((u) => u.code === code);
}

function nextCode() {
  // 카운터를 올리며 영문+숫자가 모두 있고, 예약(#0000)이 아니며, 중복 없는 코드를 찾는다.
  for (let guard = 0; guard < 36 * 36 * 36 * 36; guard++) {
    db.codeCounter += 1;
    const code = codeFromCounter(db.codeCounter);
    if (code === "0000") continue;
    if (!hasLetterAndDigit(code)) continue;
    if (isCodeTaken(code)) continue;
    return code;
  }
  throw new Error("사용 가능한 고유 코드가 없습니다.");
}

// ---- 유효성 검사 ----
function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function validateUsername(username) {
  if (!/^[a-z0-9_.-]{3,20}$/.test(username)) {
    return "아이디는 영문/숫자/._- 3~20자여야 합니다.";
  }
  return "";
}

function validatePassword(password) {
  if (String(password || "").length < 6) return "비밀번호는 6자 이상이어야 합니다.";
  return "";
}

function cleanDisplayName(value, fallback) {
  const name = String(value || "").trim().slice(0, 24);
  return name || fallback || "이름없음";
}

function cleanAvatar(value) {
  const v = String(value || "");
  if (!v) return "";
  if (!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/.test(v)) return "";
  if (v.length > AVATAR_MAX_LEN) return "";
  return v;
}

// 프로필 배경(배너)은 가로로 긴 이미지라 아바타보다 여유를 둔다.
function cleanBanner(value) {
  const v = String(value || "");
  if (!v) return "";
  if (!/^data:image\/(png|jpeg|jpg|gif|webp);base64,/.test(v)) return "";
  if (v.length > BANNER_MAX_LEN) return "";
  return v;
}

// 배경 그라데이션 템플릿 키. 실제 그라데이션 CSS는 클라이언트가 키로 매핑한다.
function cleanBannerGradient(value) {
  const v = String(value || "").trim();
  if (!v) return "";
  return /^[a-z0-9]{1,20}$/.test(v) ? v : "";
}

// ---- 유저 조회/생성 ----
function findByUsername(username) {
  const u = normalizeUsername(username);
  return db.users.find((x) => x.username === u) || null;
}

function findByCode(code) {
  const c = String(code || "").replace(/^#/, "").toUpperCase();
  return db.users.find((x) => x.code === c) || null;
}

function findById(id) {
  return db.users.find((x) => x.id === id) || null;
}

function createUser({ username, password, displayName, email, avatar, hostCreated }) {
  const uname = normalizeUsername(username);
  const unameError = validateUsername(uname);
  if (unameError) return { error: unameError };
  const pwError = validatePassword(password);
  if (pwError) return { error: pwError };
  if (findByUsername(uname)) return { error: "이미 사용 중인 아이디입니다." };

  const user = {
    id: crypto.randomBytes(8).toString("hex"),
    username: uname,
    displayName: cleanDisplayName(displayName, uname),
    code: nextCode(),
    passwordHash: hashPassword(password),
    email: String(email || "").trim().slice(0, 120),
    emailVerified: false,
    avatar: cleanAvatar(avatar),
    banner: "",
    bannerGradient: "",
    isAdmin: false,
    ...(hostCreated ? { hostCreated: true } : {}), // 서버 앱/CLI 에서 미리 만든 계정(목록에 '미리 만듦'으로 표시)
    createdAt: Date.now(),
    lastLoginAt: 0,
    lastIp: "",
    connLog: [],
  };
  db.users.push(user);
  persistUsers();
  return { user };
}

// 없는 아이디도 같은 시간이 걸리게 버리는 해시로 한 번 검사한다(응답 시간으로 아이디 존재를 알 수 없게).
let dummyPasswordHash = "";
function authenticate(username, password) {
  const user = findByUsername(username);
  if (!user) {
    if (!dummyPasswordHash) dummyPasswordHash = hashPassword(crypto.randomBytes(16).toString("hex"));
    verifyPassword(password, dummyPasswordHash);
    return { error: "아이디 또는 비밀번호가 올바르지 않습니다." };
  }
  if (!verifyPassword(password, user.passwordHash)) {
    return { error: "아이디 또는 비밀번호가 올바르지 않습니다." };
  }
  return { user };
}

function changePassword(userId, oldPassword, newPassword, keepToken = "") {
  const user = findById(userId);
  if (!user) return { error: "계정을 찾을 수 없습니다." };
  if (!verifyPassword(oldPassword, user.passwordHash)) {
    return { error: "현재 비밀번호가 올바르지 않습니다." };
  }
  const pwError = validatePassword(newPassword);
  if (pwError) return { error: pwError };
  user.passwordHash = hashPassword(newPassword);
  persistUsers();
  // 비밀번호를 바꾸면 지금 쓰는 세션만 남기고 다른 기기(탈취됐을 수 있는) 로그인은 끊는다.
  destroyUserSessions(userId, keepToken);
  return { user };
}

function updateProfile(userId, { displayName, avatar, banner, bannerGradient, email } = {}) {
  const user = findById(userId);
  if (!user) return { error: "계정을 찾을 수 없습니다." };
  if (displayName !== undefined) user.displayName = cleanDisplayName(displayName, user.username);
  if (avatar !== undefined) user.avatar = cleanAvatar(avatar);
  if (banner !== undefined) user.banner = cleanBanner(banner);
  if (bannerGradient !== undefined) user.bannerGradient = cleanBannerGradient(bannerGradient);
  if (email !== undefined) user.email = String(email || "").trim().slice(0, 120);
  persistUsers();
  return { user };
}

function recordConnection(userId, ip, event = "connect") {
  const user = findById(userId);
  if (!user) return;
  user.lastIp = String(ip || "");
  if (event === "login" || event === "register") user.lastLoginAt = Date.now();
  user.connLog = user.connLog || [];
  user.connLog.push({ at: Date.now(), ip: String(ip || ""), event });
  if (user.connLog.length > MAX_CONN_LOG) user.connLog = user.connLog.slice(-MAX_CONN_LOG);
  persistUsers();
}

// ---- 세션 토큰 ----
function createSession(userId) {
  const token = crypto.randomBytes(24).toString("hex");
  sessions[token] = { userId, createdAt: Date.now() };
  persistSessions();
  return token;
}

function getUserByToken(token) {
  const s = sessions[String(token || "")];
  if (!s) return null;
  return findById(s.userId);
}

function destroySession(token) {
  if (sessions[token]) {
    delete sessions[token];
    persistSessions();
  }
}

function destroyUserSessions(userId, keepToken = "") {
  let changed = false;
  for (const [token, s] of Object.entries(sessions)) {
    if (s.userId !== userId || token === keepToken) continue;
    delete sessions[token];
    changed = true;
  }
  if (changed) persistSessions();
}

// ---- 관리자 기능 ----
function seedAdmin({ username, password, displayName }) {
  if (!password) return { skipped: "no-password" };
  // 이미 #0000(관리자)가 있으면 건너뛴다.
  if (findByCode("0000")) return { skipped: "exists" };
  const uname = normalizeUsername(username || "admin");
  if (findByUsername(uname)) {
    // 같은 아이디가 있으면 관리자로 승격한다. 시드 비밀번호가 없던 동안 누군가 이 아이디로 먼저 가입해 뒀을 수
    // 있으므로, 비밀번호를 시드 비밀번호로 바꾸고 기존 로그인을 모두 끊는다(그 사람은 관리자 권한을 못 얻음).
    const existing = findByUsername(uname);
    existing.isAdmin = true;
    existing.code = "0000";
    existing.passwordHash = hashPassword(password);
    persistUsers();
    destroyUserSessions(existing.id);
    return { user: existing, promoted: true };
  }
  const user = {
    id: crypto.randomBytes(8).toString("hex"),
    username: uname,
    displayName: cleanDisplayName(displayName, uname),
    code: "0000",
    passwordHash: hashPassword(password),
    email: "",
    emailVerified: false,
    avatar: "",
    banner: "",
    bannerGradient: "",
    isAdmin: true,
    createdAt: Date.now(),
    lastLoginAt: 0,
    lastIp: "",
    connLog: [],
  };
  db.users.push(user);
  persistUsers();
  return { user, created: true };
}

function listUsers() {
  return db.users.map(sanitizeUserAdmin);
}

// 호스트(서버 주인)용 계정 목록: 자체 호스팅 메신저의 서버 운영자 수준.
// 계정 자체는 다 보이지만 개인정보(IP·접속 기록·이메일)는 빼고 준다.
function listHostUsers() {
  return db.users.map(({ id, username, displayName, code, createdAt, isAdmin, hostCreated }) => ({
    id, username, displayName, code, createdAt, isAdmin: Boolean(isAdmin), hostCreated: Boolean(hostCreated),
  }));
}

// 이전 비밀번호 없이 재설정(호스트용). 모든 기기 로그인을 끊는다.
function resetPassword(userId, newPassword) {
  const user = findById(userId);
  if (!user) return { error: "계정을 찾을 수 없습니다." };
  const pwError = validatePassword(newPassword);
  if (pwError) return { error: pwError };
  user.passwordHash = hashPassword(newPassword);
  persistUsers();
  destroyUserSessions(userId);
  return { user };
}

function setAdmin(userId, value) {
  const user = findById(userId);
  if (!user) return { error: "계정을 찾을 수 없습니다." };
  user.isAdmin = Boolean(value);
  persistUsers();
  return { user };
}

function setUserCode(userId, newCode) {
  const user = findById(userId);
  if (!user) return { error: "계정을 찾을 수 없습니다." };
  const code = String(newCode || "").replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-Z]{4}$/.test(code)) return { error: "코드는 영문/숫자 4자여야 합니다." };
  const owner = findByCode(code);
  if (owner && owner.id !== userId) return { error: "이미 사용 중인 코드입니다." };
  user.code = code;
  persistUsers();
  return { user };
}

// deleteUser(channels.js)가 부른다. db 는 이 파일 밖에서 못 보므로 계정 레코드를 지우는 두 줄만 여기 둔다.
function removeUserRecord(userId) {
  db.users = db.users.filter((u) => u.id !== userId);
  persistUsers();
}

// ---- 직렬화(비밀번호 해시 제거) ----
function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    code: user.code,
    email: user.email,
    emailVerified: user.emailVerified,
    avatar: user.avatar,
    banner: user.banner || "",
    bannerGradient: user.bannerGradient || "",
    isAdmin: Boolean(user.isAdmin),
    createdAt: user.createdAt,
  };
}

// 관리자용: 접속 IP/로그 포함(비밀번호 해시는 제외)
function sanitizeUserAdmin(user) {
  if (!user) return null;
  return {
    ...sanitizeUser(user),
    lastLoginAt: user.lastLoginAt || 0,
    lastIp: user.lastIp || "",
    connLog: user.connLog || [],
  };
}
