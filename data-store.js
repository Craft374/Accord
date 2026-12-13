// Accord 영속 데이터 스토어 (계정/세션).
// - 순수 node:crypto + JSON 파일. 외부 의존성 없음.
// - server-data/ 폴더에 저장되며 .gitignore 로 커밋 금지(비밀번호 해시 포함).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { AI_AUTO_IMAGE_MODEL, AI_FILES_MAX, AI_KEYS_FILE, AVATAR_MAX_LEN, BANNER_MAX_LEN, CHANNELS_FILE, CODE_ALPHABET, DATA_DIR, DEFAULT_AI_MODEL, DEFAULT_ROOM_LIMIT, DRAW_MAX_BYTES, INVITE_ALPHABET, MAX_CONN_LOG, MEMO_MAX_LEN, ROOM_LAYOUT_MAX_DEPTH, ROOM_LIMIT_MAX, ROOM_TYPES, SESSIONS_FILE, TABLE_MAX_ITEMS, TABLE_NOTE_TEXT_MAX, UPLOAD_MAX_BYTES, USERS_FILE, lockDataDir, readJson, writeJsonAtomic } = require("./store/base");
const { addAiFile, aiProviderOf, aiWantsImage, buildAiChannelBlock, buildAiReferenceBlock, buildAiSystemInstruction, deleteRoomAi, getAiConfig, getAiDoc, getAiGlobalPrompt, getAiSecret, isAiTextyFile, loadAiKeys, parseClaudeReply, parseOpenAiReply, removeAiFile, saveAiDoc, setAiConfig, setAiGlobalPrompt, setAiMemory, setAiSettings, toClaudeMessages, toGeminiContents, toOpenAiInput } = require("./store/ai");
const { addDmMessage, deleteDmMessage, dmConvId, getDmMessages, listDmThreads, loadDmThreads, markDmRead } = require("./store/dm");
const { addMessage, appendChannelLog, cleanTableItem, deleteChannelLog, deleteMessage, deleteRoomDraw, deleteRoomMemo, deleteRoomMessages, deleteRoomStats, deleteRoomTable, deleteUpload, editMessage, getChannelLog, getDraw, getMemo, getMessages, getRoomStats, getTable, getUploadPath, isUploadOwner, loadUploadOwners, saveDraw, saveMemo, saveRoomStats, saveTable, saveUpload } = require("./store/rooms-data");
const { rasterizeDrawDoc } = require("./store/raster");

let db = { users: [], codeCounter: 0 };
let sessions = Object.create(null); // token -> { userId, createdAt }. 상속 속성(constructor 등)이 토큰으로 잡히지 않게 프로토타입 없음
let channelsDb = { channels: [] };

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  // 비밀번호 해시·세션 토큰·API 키가 든 폴더라 같은 PC 의 다른 사용자가 못 읽게 한다(윈도우에선 무시된다).
  try { fs.chmodSync(DATA_DIR, 0o700); } catch {}
  lockDataDir();
  db = readJson(USERS_FILE, { users: [], codeCounter: 0 });
  if (!Array.isArray(db.users)) db.users = [];
  if (!Number.isFinite(db.codeCounter)) db.codeCounter = 0;
  const savedSessions = readJson(SESSIONS_FILE, {});
  sessions = Object.assign(Object.create(null), savedSessions && typeof savedSessions === "object" ? savedSessions : {});
  channelsDb = readJson(CHANNELS_FILE, { channels: [] });
  if (!Array.isArray(channelsDb.channels)) channelsDb.channels = [];
  stripStaleMemberPerms();
  loadDmThreads();
  loadUploadOwners();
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

// 계정 삭제. 관리자·채널 창설자는 막는다(채널이 주인을 잃음). 남은 메시지·DM은 "(삭제된 계정)"으로 보인다.
function deleteUser(userId) {
  const user = findById(userId);
  if (!user) return { error: "유저를 찾을 수 없습니다." };
  if (user.isAdmin) return { error: "관리자 계정은 삭제할 수 없습니다." };
  const owned = channelsDb.channels.filter((c) => c.ownerId === userId);
  if (owned.length) return { error: `창설한 채널이 있어 삭제할 수 없습니다: ${owned.map((c) => c.name).join(", ")}` };
  const channelIds = channelsDb.channels.filter((c) => c.members.includes(userId)).map((c) => c.id);
  for (const id of channelIds) removeMember(id, userId);
  destroyUserSessions(userId);
  db.users = db.users.filter((u) => u.id !== userId);
  persistUsers();
  return { channelIds };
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

// ===== 채널 · 방 =====
function persistChannels() {
  writeJsonAtomic(CHANNELS_FILE, channelsDb);
}

function cleanChannelName(value) {
  return String(value || "").trim().slice(0, 32) || "새 채널";
}

function cleanRoomTypeName(value, type) {
  const fallback = { voice: "통화방", chat: "채팅방", memo: "메모장", draw: "그림판", table: "화이트보드", log: "전역 로그", ai: "AI방" }[type] || "새 방";
  return String(value || "").trim().slice(0, 32) || fallback;
}

function makeInviteCode() {
  for (let guard = 0; guard < 10000; guard++) {
    let code = "";
    for (let i = 0; i < 6; i++) code += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
    if (!channelsDb.channels.some((c) => c.inviteCode === code)) return code;
  }
  return crypto.randomBytes(4).toString("hex").toUpperCase().slice(0, 6);
}

function newId() {
  return crypto.randomBytes(8).toString("hex");
}

// 새 채널에 처음 만들어 둘 방. template 이 없으면(옛 클라이언트) 예전처럼 일반 통화 + 공지.
const CHANNEL_TEMPLATES = {
  solo: [["첫 메모", "memo"], ["할 일", "memo"]],
  team: [["첫 메모", "memo"], ["일반", "voice"], ["잡담", "chat"]],
  default: [["일반", "voice"], ["공지", "chat"]],
};

function createChannel(ownerId, name, template) {
  if (!ownerId) return { error: "로그인이 필요합니다." };
  const rooms = (Object.hasOwn(CHANNEL_TEMPLATES, template) ? CHANNEL_TEMPLATES[template] : CHANNEL_TEMPLATES.default).map(([roomName, type]) => (
    type === "voice" ? { id: newId(), name: roomName, type, limit: DEFAULT_ROOM_LIMIT } : { id: newId(), name: roomName, type }
  ));
  const channel = {
    id: newId(),
    name: cleanChannelName(name),
    ownerId,
    managers: [], // 추가 대표자(공동 관리자) 목록
    icon: "", // 채널 아이콘 이미지(data URL)
    inviteCode: makeInviteCode(),
    members: [ownerId],
    roles: [], // 권한 역할 목록 [{ id, name, color, memberIds:[], manageEmoji }]
    emojis: [], // 커스텀 이모지 [{ id, name, url, by, at }]
    fonts: [], // 업로드한 공유 글꼴 [{ id, name, url, by, at }]
    roomGroups: [], // 방 목록 그룹 메타데이터. 중첩·혼합 순서는 roomLayout에 저장한다.
    rooms,
    roomLayout: rooms.map((room) => ({ kind: "room", id: room.id })),
    createdAt: Date.now(),
  };
  channelsDb.channels.push(channel);
  persistChannels();
  return { channel };
}

function getChannel(channelId) {
  return channelsDb.channels.find((c) => c.id === channelId) || null;
}

function getChannelByInvite(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!c) return null;
  return channelsDb.channels.find((x) => x.inviteCode === c) || null;
}

// 대표자 권한(방 추가/삭제, 강퇴, 이름변경 등). 창설자 + 공동대표 + 관리자.
function isChannelOwner(channelId, userId, isAdmin = false) {
  if (isAdmin) return true;
  const channel = getChannel(channelId);
  if (!channel) return false;
  return channel.ownerId === userId || (channel.managers || []).includes(userId);
}

// 창설자 전용(채널 삭제, 공동대표 지정/해제). 창설자 + 관리자만.
function isChannelCreator(channelId, userId, isAdmin = false) {
  if (isAdmin) return true;
  const channel = getChannel(channelId);
  return Boolean(channel && channel.ownerId === userId);
}

function setManager(channelId, userId, value) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (channel.ownerId === userId) return { error: "창설자는 항상 대표자입니다." };
  if (!channel.members.includes(userId)) return { error: "채널 멤버만 대표자로 지정할 수 있습니다." };
  channel.managers = channel.managers || [];
  if (value) {
    if (!channel.managers.includes(userId)) channel.managers.push(userId);
  } else {
    channel.managers = channel.managers.filter((id) => id !== userId);
  }
  persistChannels();
  return { channel };
}

function setChannelIcon(channelId, icon) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  channel.icon = cleanAvatar(icon); // 아바타와 동일한 data URL 검증 재사용
  persistChannels();
  return { channel };
}

function isChannelMember(channelId, userId, isAdmin = false) {
  if (isAdmin) return true;
  const channel = getChannel(channelId);
  return Boolean(channel && channel.members.includes(userId));
}

function listChannelsForUser(userId, isAdmin = false) {
  const list = isAdmin
    ? channelsDb.channels
    : channelsDb.channels.filter((c) => c.members.includes(userId));
  return list.map(channelSummary);
}

function joinChannelByCode(userId, code) {
  const channel = getChannelByInvite(code);
  if (!channel) return { error: "코드에 해당하는 채널을 찾지 못했습니다." };
  if (!channel.members.includes(userId)) {
    channel.members.push(userId);
    persistChannels();
  }
  return { channel };
}

function addMember(channelId, userId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (!channel.members.includes(userId)) {
    channel.members.push(userId);
    persistChannels();
  }
  return { channel };
}

function removeMember(channelId, userId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (channel.ownerId === userId) return { error: "창설자는 내보낼 수 없습니다." };
  channel.members = channel.members.filter((id) => id !== userId);
  channel.managers = (channel.managers || []).filter((id) => id !== userId);
  stripUserPerms(channel, userId);
  persistChannels();
  return { channel };
}

// 채널을 떠난 사용자의 역할 소속·개별 권한·방별 허용을 지운다(남겨 두면 다시 들어올 때 되살아나고 강퇴 뒤에도 쓰인다).
// 거부(false)는 남긴다 — 지우면 제한받던 사람이 나갔다 다시 들어와 차단을 풀 수 있다.
// 역할로 실제 거부되던 방 권한은 역할 소속을 지우기 전에 개인 거부로 옮긴다(역할의 허용·채널 권한은 되살아나지 않게).
function stripUserPerms(channel, userId) {
  let changed = false;
  const heldRoleIds = rolesOf(channel).filter((r) => (r.memberIds || []).includes(userId)).map((r) => r.id);
  if (heldRoleIds.length) {
    for (const room of channel.rooms || []) {
      const byRoles = resolveWithRoles(room, heldRoleIds, null); // 개인 오버라이드 없이 역할만으로 본 결과
      for (const [perm, value] of Object.entries(byRoles)) {
        if (value !== false || defaultRoomPerm(room.type, perm) === false) continue;
        room.perms = room.perms || {};
        room.perms.users = room.perms.users || {};
        const uo = (room.perms.users[userId] = room.perms.users[userId] || {});
        if (uo[perm] === undefined) { uo[perm] = false; changed = true; }
      }
    }
  }
  for (const role of rolesOf(channel)) {
    if ((role.memberIds || []).includes(userId)) { role.memberIds = role.memberIds.filter((id) => id !== userId); changed = true; }
  }
  if (channel.userPerms && Object.hasOwn(channel.userPerms, userId)) { delete channel.userPerms[userId]; changed = true; }
  for (const room of channel.rooms || []) {
    const uo = room.perms && room.perms.users && Object.hasOwn(room.perms.users, userId) ? room.perms.users[userId] : null;
    if (!uo) continue;
    for (const k of Object.keys(uo)) if (uo[k] !== false) { delete uo[k]; changed = true; }
    if (!Object.keys(uo).length) delete room.perms.users[userId];
  }
  return changed;
}

// 예전 버전이 강퇴 때 남긴 비멤버 권한 항목을 시작할 때 한 번 정리한다.
function stripStaleMemberPerms() {
  let changed = false;
  for (const channel of channelsDb.channels) {
    const members = new Set(channel.members || []);
    const ids = new Set();
    for (const role of rolesOf(channel)) for (const id of role.memberIds || []) ids.add(id);
    for (const id of Object.keys(channel.userPerms || {})) ids.add(id);
    for (const room of channel.rooms || []) for (const id of Object.keys((room.perms && room.perms.users) || {})) ids.add(id);
    for (const id of ids) if (!members.has(id) && stripUserPerms(channel, id)) changed = true;
  }
  if (changed) persistChannels();
}

function cleanRoomGroupName(value) {
  return String(value || "").trim().slice(0, 32) || "새 그룹";
}

function roomGroupsOf(channel) {
  return Array.isArray(channel?.roomGroups) ? channel.roomGroups : [];
}

// 기존 평면 데이터는 현재 화면 순서(루트 방 -> 그룹별 방) 그대로 트리로 해석한다.
// 새 형식의 layout만 손상된 경우에는 legacy 부모 필드라도 살려 중첩 구조를 최대한 보존한다.
function legacyRoomLayout(channel) {
  const rooms = Array.isArray(channel?.rooms) ? channel.rooms : [];
  const groups = roomGroupsOf(channel);
  const validGroupIds = new Set(groups.map((group) => group.id));
  // 이미 손상돼 ID가 중복된 데이터에서는 같은 객체를 여러 부모에 연결하지 않는다.
  if (validGroupIds.size !== groups.length) {
    const flat = rooms
      .filter((room) => !validGroupIds.has(room.groupId))
      .map((room) => ({ kind: "room", id: room.id }));
    for (const group of groups) {
      flat.push({
        kind: "group",
        id: group.id,
        children: rooms
          .filter((room) => room.groupId === group.id)
          .map((room) => ({ kind: "room", id: room.id })),
      });
    }
    return flat;
  }
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const groupNodes = new Map(groups.map((group) => [group.id, { kind: "group", id: group.id, children: [] }]));
  const layout = rooms
    .filter((room) => !validGroupIds.has(room.groupId))
    .map((room) => ({ kind: "room", id: room.id }));

  for (const group of groups) {
    const node = groupNodes.get(group.id);
    node.children.push(...rooms
      .filter((room) => room.groupId === group.id)
      .map((room) => ({ kind: "room", id: room.id })));
  }

  const safeParentId = (group) => {
    const parentId = String(group?.parentGroupId || "");
    if (!validGroupIds.has(parentId) || parentId === group.id) return "";
    const seen = new Set([group.id]);
    let currentId = parentId;
    while (currentId) {
      if (seen.has(currentId)) return "";
      seen.add(currentId);
      const nextId = String(groupsById.get(currentId)?.parentGroupId || "");
      currentId = validGroupIds.has(nextId) ? nextId : "";
    }
    return parentId;
  };

  for (const group of groups) {
    const parentId = safeParentId(group);
    const target = parentId ? groupNodes.get(parentId)?.children : layout;
    (target || layout).push(groupNodes.get(group.id));
  }
  return layout;
}

// 클라이언트가 보낸 구조는 기존 방과 그룹을 정확히 한 번씩 포함해야 한다.
// 검증 중에는 원본이나 채널 데이터를 건드리지 않고 정규화된 새 배열만 만든다.
function validateRoomLayout(channel, value) {
  if (!Array.isArray(value)) return { error: "방 목록 구조가 올바르지 않습니다." };
  const rooms = Array.isArray(channel?.rooms) ? channel.rooms : [];
  const groups = roomGroupsOf(channel);
  const roomIds = new Set(rooms.map((room) => room.id));
  const groupIds = new Set(groups.map((group) => group.id));
  if (roomIds.size !== rooms.length || groupIds.size !== groups.length) {
    return { error: "방 또는 그룹 ID가 중복되어 있습니다." };
  }
  const seenRooms = new Set();
  const seenGroups = new Set();

  const walk = (nodes, depth, ancestors) => {
    if (!Array.isArray(nodes)) return { error: "그룹의 하위 목록이 올바르지 않습니다." };
    if (depth > ROOM_LAYOUT_MAX_DEPTH) {
      return { error: `그룹은 최대 ${ROOM_LAYOUT_MAX_DEPTH}단계까지 중첩할 수 있습니다.` };
    }
    const normalized = [];
    for (const raw of nodes) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { error: "방 목록 항목이 올바르지 않습니다." };
      }
      const id = String(raw.id || "");
      if (raw.kind === "room") {
        if (!roomIds.has(id)) return { error: "존재하지 않는 방이 포함되어 있습니다." };
        if (seenRooms.has(id)) return { error: "같은 방이 두 번 이상 포함되어 있습니다." };
        if (raw.children !== undefined) return { error: "방에는 하위 항목을 둘 수 없습니다." };
        seenRooms.add(id);
        normalized.push({ kind: "room", id });
        continue;
      }
      if (raw.kind !== "group") return { error: "방 목록 항목 종류가 올바르지 않습니다." };
      if (!groupIds.has(id)) return { error: "존재하지 않는 그룹이 포함되어 있습니다." };
      if (ancestors.has(id)) return { error: "그룹을 자기 하위에 둘 수 없습니다." };
      if (seenGroups.has(id)) return { error: "같은 그룹이 두 번 이상 포함되어 있습니다." };
      if (!Array.isArray(raw.children)) return { error: "그룹의 하위 목록이 올바르지 않습니다." };
      seenGroups.add(id);
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(id);
      const children = walk(raw.children, depth + 1, nextAncestors);
      if (children.error) return children;
      normalized.push({ kind: "group", id, children: children.layout });
    }
    return { layout: normalized };
  };

  const result = walk(value, 0, new Set());
  if (result.error) return result;
  if (seenRooms.size !== roomIds.size || seenGroups.size !== groupIds.size) {
    return { error: "방 목록에 누락된 방 또는 그룹이 있습니다." };
  }
  return result;
}

function canonicalRoomLayout(channel) {
  if (Array.isArray(channel?.roomLayout)) {
    const current = validateRoomLayout(channel, channel.roomLayout);
    if (!current.error) return current.layout;
  }
  return legacyRoomLayout(channel);
}

function findRoomLayoutGroupChildren(nodes, groupId) {
  for (const node of nodes) {
    if (node.kind !== "group") continue;
    if (node.id === groupId) return node.children;
    const nested = findRoomLayoutGroupChildren(node.children, groupId);
    if (nested) return nested;
  }
  return null;
}

function removeRoomLayoutNode(nodes, kind, id, promoteChildren = false) {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node.kind === kind && node.id === id) {
      const replacement = promoteChildren && node.kind === "group" ? node.children : [];
      nodes.splice(index, 1, ...replacement);
      return true;
    }
    if (node.kind === "group" && removeRoomLayoutNode(node.children, kind, id, promoteChildren)) return true;
  }
  return false;
}

function indexRoomLayout(layout) {
  const roomIds = [];
  const groupIds = [];
  const roomParents = new Map();
  const groupParents = new Map();
  const walk = (nodes, parentGroupId) => {
    for (const node of nodes) {
      if (node.kind === "room") {
        roomIds.push(node.id);
        roomParents.set(node.id, parentGroupId);
      } else {
        groupIds.push(node.id);
        groupParents.set(node.id, parentGroupId);
        walk(node.children, node.id);
      }
    }
  };
  walk(layout, "");
  return { roomIds, groupIds, roomParents, groupParents };
}

// canonical 트리를 저장할 때 legacy 배열과 부모 필드도 같은 preorder로 맞춘다.
function syncRoomLayout(channel, layout) {
  const indexed = indexRoomLayout(layout);
  const roomById = new Map(channel.rooms.map((room) => [room.id, room]));
  const groupById = new Map(roomGroupsOf(channel).map((group) => [group.id, group]));
  channel.rooms = indexed.roomIds.map((id) => {
    const room = roomById.get(id);
    const parentGroupId = indexed.roomParents.get(id);
    if (parentGroupId) room.groupId = parentGroupId;
    else delete room.groupId;
    return room;
  });
  channel.roomGroups = indexed.groupIds.map((id) => {
    const group = groupById.get(id);
    const parentGroupId = indexed.groupParents.get(id);
    if (parentGroupId) group.parentGroupId = parentGroupId;
    else delete group.parentGroupId;
    return group;
  });
  channel.roomLayout = layout;
}

function applyRoomLayout(channel, layout) {
  const checked = validateRoomLayout(channel, layout);
  if (checked.error) return checked;
  syncRoomLayout(channel, checked.layout);
  return { layout: checked.layout };
}

function addRoom(channelId, name, type, parentGroupId = "") {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const layout = canonicalRoomLayout(channel);
  const parentId = String(parentGroupId || "");
  const target = parentId ? findRoomLayoutGroupChildren(layout, parentId) : layout;
  if (!target) return { error: "상위 그룹을 찾을 수 없습니다." };
  const roomType = ROOM_TYPES.includes(type) ? type : "voice";
  const room = { id: newId(), name: cleanRoomTypeName(name, roomType), type: roomType };
  if (roomType === "voice") room.limit = DEFAULT_ROOM_LIMIT;
  const previousRooms = channel.rooms;
  channel.rooms = [...channel.rooms, room];
  target.push({ kind: "room", id: room.id });
  const applied = applyRoomLayout(channel, layout);
  if (applied.error) {
    channel.rooms = previousRooms;
    return applied;
  }
  persistChannels();
  return { channel, room };
}

function removeRoom(channelId, roomId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (!channel.rooms.some((room) => room.id === roomId)) return { error: "방을 찾을 수 없습니다." };
  const layout = canonicalRoomLayout(channel);
  if (!removeRoomLayoutNode(layout, "room", roomId)) return { error: "방 목록에서 방을 찾을 수 없습니다." };
  const previousRooms = channel.rooms;
  channel.rooms = channel.rooms.filter((room) => room.id !== roomId);
  const applied = applyRoomLayout(channel, layout);
  if (applied.error) {
    channel.rooms = previousRooms;
    return applied;
  }
  persistChannels();
  deleteRoomMessages(roomId); // 방 삭제 시 저장된 채팅도 정리
  deleteRoomMemo(roomId);
  deleteRoomDraw(roomId);
  deleteRoomTable(roomId);
  deleteRoomAi(roomId);
  deleteRoomStats(roomId);
  return { channel };
}

function renameRoom(channelId, roomId, name) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return { error: "방을 찾을 수 없습니다." };
  room.name = cleanRoomTypeName(name, room.type);
  persistChannels();
  return { channel, room };
}

function addRoomGroup(channelId, name, parentGroupId = "") {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const layout = canonicalRoomLayout(channel);
  const parentId = String(parentGroupId || "");
  const target = parentId ? findRoomLayoutGroupChildren(layout, parentId) : layout;
  if (!target) return { error: "상위 그룹을 찾을 수 없습니다." };
  const group = { id: newId(), name: cleanRoomGroupName(name) };
  const previousGroups = channel.roomGroups;
  channel.roomGroups = [...roomGroupsOf(channel), group];
  target.push({ kind: "group", id: group.id, children: [] });
  const applied = applyRoomLayout(channel, layout);
  if (applied.error) {
    channel.roomGroups = previousGroups;
    return applied;
  }
  persistChannels();
  return { channel, group };
}

function renameRoomGroup(channelId, groupId, name) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const group = roomGroupsOf(channel).find((g) => g.id === groupId);
  if (!group) return { error: "그룹을 찾을 수 없습니다." };
  group.name = cleanRoomGroupName(name);
  persistChannels();
  return { channel, group };
}

function removeRoomGroup(channelId, groupId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (!roomGroupsOf(channel).some((group) => group.id === groupId)) return { error: "그룹을 찾을 수 없습니다." };
  const layout = canonicalRoomLayout(channel);
  if (!removeRoomLayoutNode(layout, "group", groupId, true)) return { error: "방 목록에서 그룹을 찾을 수 없습니다." };
  const previousGroups = channel.roomGroups;
  channel.roomGroups = roomGroupsOf(channel).filter((group) => group.id !== groupId);
  const applied = applyRoomLayout(channel, layout);
  if (applied.error) {
    channel.roomGroups = previousGroups;
    return applied;
  }
  persistChannels();
  return { channel };
}

function reorderRoomLayout(channelId, layout) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const applied = applyRoomLayout(channel, layout);
  if (applied.error) return applied;
  persistChannels();
  return { channel };
}

// 읽기 전용 토글(채팅/메모/그림만). 통화방은 P2P라 서버가 발언을 막을 수 없어 제외.
// 방·그룹 하나를 parentGroupId 그룹(""=채널 맨 바깥)으로 옮긴다(AI방 정리용). position 은 그 안에서
// isVisible 을 통과하는 것들 중 몇 번째(1부터)인지 — 요청자가 못 보는 방은 세지 않는다. 0 이면 맨 끝.
// 그룹을 자기 하위로 옮기려 하면 떼어 낸 뒤 대상 그룹을 못 찾으므로 그대로 오류가 된다.
function moveRoomLayoutNode(channelId, kind, id, parentGroupId = "", position = 0, isVisible = () => true) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const layout = canonicalRoomLayout(channel);
  let node = null;
  const find = (nodes) => nodes.some((n) => ((n.kind === kind && n.id === id) ? (node = n) : n.kind === "group" && find(n.children)));
  if (!find(layout)) return { error: kind === "group" ? "그룹을 찾을 수 없습니다." : "방을 찾을 수 없습니다." };
  removeRoomLayoutNode(layout, kind, id);
  const target = parentGroupId ? findRoomLayoutGroupChildren(layout, parentGroupId) : layout;
  if (!target) return { error: "옮길 그룹을 찾을 수 없습니다(그룹은 자기 안으로 옮길 수 없습니다)." };
  const anchor = position > 0 ? target.filter(isVisible)[position - 1] : null;
  target.splice(anchor ? target.indexOf(anchor) : target.length, 0, node);
  return reorderRoomLayout(channelId, layout);
}

function setRoomReadOnly(channelId, roomId, value) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return { error: "방을 찾을 수 없습니다." };
  if (!["chat", "memo", "draw", "table"].includes(room.type)) {
    return { error: "채팅·메모·그림 방만 읽기 전용으로 설정할 수 있습니다." };
  }
  if (value) room.readOnly = true;
  else delete room.readOnly;
  persistChannels();
  return { channel, room };
}

// ===== 권한 역할(Role) =====
const ROLE_COLORS = ["#5865f2", "#3ba55d", "#faa61a", "#ed4245", "#eb459e", "#9b59b6", "#1abc9c", "#e67e22"];
// 방별 권한: 접근 / 사용(채팅·그리기·메모편집) / 통화방 세부(마이크·스피커·소리공유·화면공유)
const ROOM_PERM_KEYS = ["access", "use", "voice", "sound", "screen"];

function cleanRoleName(value) {
  return String(value || "").trim().slice(0, 24) || "새 역할";
}

function cleanColor(value, fallback) {
  const v = String(value || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : (fallback || ROLE_COLORS[0]);
}

// 채널의 역할 배열을 항상 배열로 보장(레거시 채널 마이그레이션).
function rolesOf(channel) {
  if (!Array.isArray(channel.roles)) channel.roles = [];
  return channel.roles;
}

function createRole(channelId, name) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const roles = rolesOf(channel);
  if (roles.length >= 30) return { error: "역할은 최대 30개까지 만들 수 있습니다." };
  const role = { id: newId(), name: cleanRoleName(name), color: ROLE_COLORS[roles.length % ROLE_COLORS.length], memberIds: [] };
  roles.push(role);
  persistChannels();
  return { channel, role };
}

function updateRole(channelId, roleId, { name, color, manageEmoji, addEmoji, removeEmoji, useEmoji, attachFile, renameRoom, manageFont, manageRooms } = {}) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const role = rolesOf(channel).find((r) => r.id === roleId);
  if (!role) return { error: "역할을 찾을 수 없습니다." };
  if (name !== undefined) role.name = cleanRoleName(name);
  if (color !== undefined) role.color = cleanColor(color, role.color);
  if (manageEmoji !== undefined) role.manageEmoji = Boolean(manageEmoji);
  // 세분화된 이모지/첨부 권한. 하나라도 명시되면 레거시 manageEmoji는 정리한다.
  if (addEmoji !== undefined) role.addEmoji = Boolean(addEmoji);
  if (removeEmoji !== undefined) role.removeEmoji = Boolean(removeEmoji);
  if (useEmoji !== undefined) role.useEmoji = Boolean(useEmoji);
  if (attachFile !== undefined) role.attachFile = Boolean(attachFile);
  if (renameRoom !== undefined) role.renameRoom = Boolean(renameRoom);
  if (manageFont !== undefined) role.manageFont = Boolean(manageFont);
  if (manageRooms !== undefined) role.manageRooms = Boolean(manageRooms);
  if ((addEmoji !== undefined || removeEmoji !== undefined) && role.manageEmoji !== undefined) delete role.manageEmoji;
  persistChannels();
  return { channel, role };
}

// 채널 단위 사용 제한 플래그(대표자 전용): 커스텀 이모지 사용/파일 첨부를 역할 보유자로 제한할지.
function setChannelPerms(channelId, { emojiUseRestricted, attachRestricted } = {}) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (emojiUseRestricted !== undefined) channel.emojiUseRestricted = Boolean(emojiUseRestricted);
  if (attachRestricted !== undefined) channel.attachRestricted = Boolean(attachRestricted);
  persistChannels();
  return { channel };
}

function deleteRole(channelId, roleId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  channel.roles = rolesOf(channel).filter((r) => r.id !== roleId);
  // 각 방의 권한 오버라이드에서도 해당 역할을 제거한다.
  for (const room of channel.rooms) {
    if (room.perms && room.perms.roles) delete room.perms.roles[roleId];
  }
  persistChannels();
  return { channel };
}

// 역할에 유저를 추가/제거한다(채널 멤버만 가능).
function setRoleMember(channelId, roleId, userId, value) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const role = rolesOf(channel).find((r) => r.id === roleId);
  if (!role) return { error: "역할을 찾을 수 없습니다." };
  if (value && !channel.members.includes(userId)) return { error: "채널 멤버만 역할을 부여할 수 있습니다." };
  role.memberIds = Array.isArray(role.memberIds) ? role.memberIds : [];
  if (value) {
    if (!role.memberIds.includes(userId)) role.memberIds.push(userId);
  } else {
    role.memberIds = role.memberIds.filter((id) => id !== userId);
  }
  persistChannels();
  return { channel, role };
}

// 방별 권한 오버라이드를 설정한다. kind: "role" | "user", value: true(허용)/false(거부)/null(상속).
function setRoomPerm(channelId, roomId, kind, targetId, perm, value) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return { error: "방을 찾을 수 없습니다." };
  if (!ROOM_PERM_KEYS.includes(perm)) return { error: "알 수 없는 권한입니다." };
  const bucket = kind === "user" ? "users" : "roles";
  // 대상은 실제 채널 멤버/역할만 허용한다("__proto__" 같은 키로 Object.prototype 을 오염시키는 것 차단).
  const validTarget = kind === "user"
    ? channel.members.includes(targetId)
    : rolesOf(channel).some((r) => r.id === targetId);
  if (!validTarget) return { error: "대상을 찾을 수 없습니다." };
  if (!room.perms) room.perms = {};
  if (!room.perms[bucket]) room.perms[bucket] = {};
  if (!room.perms[bucket][targetId]) room.perms[bucket][targetId] = {};
  const entry = room.perms[bucket][targetId];
  if (value === null || value === undefined) delete entry[perm];
  else entry[perm] = Boolean(value);
  if (Object.keys(entry).length === 0) delete room.perms[bucket][targetId];
  persistChannels();
  return { channel, room };
}

// 특정 역할/유저의 방 권한 오버라이드를 통째로 제거한다(권한 표에서 "삭제" 버튼).
function clearRoomPerm(channelId, roomId, kind, targetId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return { error: "방을 찾을 수 없습니다." };
  const bucket = kind === "user" ? "users" : "roles";
  if (room.perms && room.perms[bucket] && Object.hasOwn(room.perms[bucket], targetId)) delete room.perms[bucket][targetId];
  persistChannels();
  return { channel, room };
}

// 방 타입별 권한 기본값. 로그방만 접근이 기본 비공개, 나머지는 모두 허용.
function defaultRoomPerm(roomType, perm) {
  if (perm === "access") return roomType !== "log";
  return true;
}

// 특정 유저의 방 권한을 해석한다. 반환: { access, use }.
// 우선순위: 관리자/대표 > 유저 오버라이드 > 역할 오버라이드(허용이 거부보다 우선) > 기본값.
function resolveRoomPerms(channel, room, userId, isAdmin = false) {
  if (isAdmin || channel.ownerId === userId || (channel.managers || []).includes(userId)) {
    return { access: true, use: true };
  }
  const roleIds = rolesOf(channel).filter((r) => (r.memberIds || []).includes(userId)).map((r) => r.id);
  return resolveWithRoles(room, roleIds, userId);
}

// 명시적 역할 집합/유저로 권한을 계산한다(미리보기·해석 공용).
function resolveWithRoles(room, roleIds, userId) {
  const perms = room.perms || {};
  const resolveOne = (perm) => {
    if (userId) {
      const uo = perms.users && perms.users[userId];
      if (uo && uo[perm] !== undefined) return Boolean(uo[perm]);
    }
    let allow = false, deny = false;
    for (const rid of roleIds) {
      const ro = perms.roles && perms.roles[rid];
      if (ro && ro[perm] !== undefined) { if (ro[perm]) allow = true; else deny = true; }
    }
    if (allow) return true;
    if (deny) return false;
    return defaultRoomPerm(room.type, perm);
  };
  return {
    access: resolveOne("access"),
    use: resolveOne("use"),
    voice: resolveOne("voice"),
    sound: resolveOne("sound"),
    screen: resolveOne("screen"),
  };
}

function canAccessRoom(channelId, roomId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return false;
  return resolveRoomPerms(channel, room, userId, isAdmin).access;
}

function canUseRoom(channelId, roomId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return false;
  const p = resolveRoomPerms(channel, room, userId, isAdmin);
  return p.access && p.use;
}

// ===== 커스텀 이모지 =====
const EMOJI_MAX_PER_CHANNEL = 100;

function emojisOf(channel) {
  if (!Array.isArray(channel.emojis)) channel.emojis = [];
  return channel.emojis;
}

// 역할별 능력 판정(레거시 manageEmoji=추가·삭제 겸용을 addEmoji/removeEmoji 미설정 시 폴백).
const roleCanAdd = (r) => Boolean(r.addEmoji ?? r.manageEmoji);
const roleCanRemove = (r) => Boolean(r.removeEmoji ?? r.manageEmoji);
const roleHasMember = (r, userId) => (r.memberIds || []).includes(userId);
// 유저별 개별 허용(역할과 별개). channel.userPerms[userId][cap] === true.
const userPermGranted = (channel, userId, cap) => Boolean(channel.userPerms && channel.userPerms[userId] && channel.userPerms[userId][cap]);

// 이모지 추가(업로드) 권한: 관리자·대표 또는 addEmoji 역할 보유자·개별허용 유저.
function canAddEmoji(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "addEmoji")) return true;
  return rolesOf(channel).some((r) => roleCanAdd(r) && roleHasMember(r, userId));
}
// 이모지 삭제 권한: 관리자·대표 또는 removeEmoji 역할 보유자·개별허용 유저.
function canRemoveEmoji(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "removeEmoji")) return true;
  return rolesOf(channel).some((r) => roleCanRemove(r) && roleHasMember(r, userId));
}
// 이모지 사용 권한: 제한 안 걸려있으면 전원 허용, 걸려있으면 대표·useEmoji 역할·개별허용 유저만.
function canUseEmoji(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (!channel.emojiUseRestricted) return true;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "useEmoji")) return true;
  return rolesOf(channel).some((r) => Boolean(r.useEmoji) && roleHasMember(r, userId));
}
// 파일(이미지 포함) 첨부 권한: 제한 안 걸려있으면 전원 허용, 걸려있으면 대표·attachFile 역할·개별허용 유저만.
function canAttach(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (!channel.attachRestricted) return true;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "attachFile")) return true;
  return rolesOf(channel).some((r) => Boolean(r.attachFile) && roleHasMember(r, userId));
}

const USER_PERM_CAPS = ["addEmoji", "removeEmoji", "useEmoji", "attachFile", "renameRoom", "manageFont", "manageRooms"];

// 방 이름 변경 권한: 관리자·대표 또는 renameRoom 역할 보유자·개별허용 유저.
function canRenameRoom(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "renameRoom")) return true;
  return rolesOf(channel).some((r) => Boolean(r.renameRoom) && roleHasMember(r, userId));
}
// 방·그룹 추가/삭제/순서 변경 권한: 관리자·대표 또는 manageRooms 역할 보유자·개별허용 유저.
function canManageRooms(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "manageRooms")) return true;
  return rolesOf(channel).some((r) => Boolean(r.manageRooms) && roleHasMember(r, userId));
}
// 공유 글꼴 업로드·삭제 권한: 관리자·대표 또는 manageFont 역할 보유자·개별허용 유저.
function canManageFont(channelId, userId, isAdmin = false) {
  const channel = getChannel(channelId);
  if (!channel) return false;
  if (isChannelOwner(channelId, userId, isAdmin)) return true;
  if (!channel.members.includes(userId)) return false; // 강퇴·탈퇴한 사람에게 남은 역할·개별 권한은 무효
  if (userPermGranted(channel, userId, "manageFont")) return true;
  return rolesOf(channel).some((r) => Boolean(r.manageFont) && roleHasMember(r, userId));
}
// 유저 개별 권한 오버라이드 설정(대표자 전용). value=true면 허용, false면 제거.
function setUserPerm(channelId, userId, cap, value) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (!USER_PERM_CAPS.includes(cap)) return { error: "알 수 없는 권한입니다." };
  if (!channel.members.includes(userId)) return { error: "채널 멤버만 설정할 수 있습니다." };
  if (!channel.userPerms) channel.userPerms = {};
  if (!channel.userPerms[userId]) channel.userPerms[userId] = {};
  if (value) channel.userPerms[userId][cap] = true;
  else delete channel.userPerms[userId][cap];
  if (Object.keys(channel.userPerms[userId]).length === 0) delete channel.userPerms[userId];
  persistChannels();
  return { channel };
}

// 이모지 이름 정리: 소문자 영문/숫자/밑줄 2~32자. 앞뒤 콜론은 제거.
function cleanEmojiName(value) {
  return String(value || "").trim().replace(/^:+|:+$/g, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);
}

function addEmoji(channelId, name, url) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const list = emojisOf(channel);
  if (list.length >= EMOJI_MAX_PER_CHANNEL) return { error: `이모지는 최대 ${EMOJI_MAX_PER_CHANNEL}개까지 만들 수 있습니다.` };
  const clean = cleanEmojiName(name);
  if (clean.length < 2) return { error: "이모지 이름은 영문/숫자/밑줄 2자 이상이어야 합니다." };
  if (list.some((e) => e.name === clean)) return { error: "이미 같은 이름의 이모지가 있습니다." };
  const safeUrl = String(url || "");
  if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(safeUrl)) return { error: "이모지 이미지가 올바르지 않습니다." };
  const emoji = { id: newId(), name: clean, url: safeUrl, by: "", at: Date.now() };
  list.push(emoji);
  persistChannels();
  return { channel, emoji };
}

function removeEmoji(channelId, emojiId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const removed = emojisOf(channel).find((e) => e.id === emojiId);
  if (!removed) return { error: "이모지를 찾을 수 없습니다." };
  channel.emojis = emojisOf(channel).filter((e) => e.id !== emojiId);
  persistChannels();
  deleteUpload(removed.url); // 삭제한 이모지 이미지는 서버 저장소에서도 지운다(용량 확보)
  return { channel, emoji: removed };
}

// ===== 공유 글꼴(업로드) =====
const FONT_MAX_PER_CHANNEL = 30;
const FONT_URL_RE = /^\/uploads\/[a-f0-9]{24}_[A-Za-z0-9._-]+\.(ttf|otf|woff|woff2)$/i;

function fontsOf(channel) {
  if (!Array.isArray(channel.fonts)) channel.fonts = [];
  return channel.fonts;
}

function cleanFontName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 40);
}

function addFont(channelId, name, url) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const list = fontsOf(channel);
  if (list.length >= FONT_MAX_PER_CHANNEL) return { error: `글꼴은 최대 ${FONT_MAX_PER_CHANNEL}개까지 올릴 수 있습니다.` };
  const clean = cleanFontName(name) || "글꼴";
  const safeUrl = String(url || "");
  if (!FONT_URL_RE.test(safeUrl)) return { error: "글꼴 파일 형식이 올바르지 않습니다(ttf·otf·woff·woff2)." };
  const font = { id: newId(), name: clean, url: safeUrl, by: "", at: Date.now() };
  list.push(font);
  persistChannels();
  return { channel, font };
}

// 글꼴 관리창에서 사용자가 직접 지정한 family(묶음 이름)·weightText(굵기 문자열)를 저장한다.
// 빈 문자열이면 지정 해제(파일 이름 자동 인식으로 되돌림). 렌더용 CSS 굵기 계산은 클라이언트가 한다.
function setFontMeta(channelId, fontId, patch) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const font = fontsOf(channel).find((f) => f.id === fontId);
  if (!font) return { error: "글꼴을 찾을 수 없습니다." };
  if (patch && typeof patch.family === "string") font.family = cleanFontName(patch.family);
  if (patch && typeof patch.weightText === "string") font.weightText = String(patch.weightText).trim().replace(/\s+/g, " ").slice(0, 20);
  persistChannels();
  return { channel, font };
}

function removeFont(channelId, fontId) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const removed = fontsOf(channel).find((f) => f.id === fontId);
  if (!removed) return { error: "글꼴을 찾을 수 없습니다." };
  channel.fonts = fontsOf(channel).filter((f) => f.id !== fontId);
  persistChannels();
  deleteUpload(removed.url); // 삭제한 글꼴 파일도 서버 저장소에서 제거
  return { channel, font: removed };
}

function setRoomLimit(channelId, roomId, limit) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const room = channel.rooms.find((r) => r.id === roomId);
  if (!room) return { error: "방을 찾을 수 없습니다." };
  if (room.type !== "voice") return { error: "통화방만 인원을 설정할 수 있습니다." };
  const n = Math.floor(Number(limit));
  if (!Number.isFinite(n) || n < 1 || n > ROOM_LIMIT_MAX) {
    return { error: `인원은 1~${ROOM_LIMIT_MAX}명이어야 합니다.` };
  }
  room.limit = n;
  persistChannels();
  return { channel, room };
}

function renameChannel(channelId, name) {
  const channel = getChannel(channelId);
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  channel.name = cleanChannelName(name);
  persistChannels();
  return { channel };
}

function deleteChannel(channelId) {
  const channel = getChannel(channelId);
  if (channel) {
    for (const room of channel.rooms) { deleteRoomMessages(room.id); deleteRoomMemo(room.id); deleteRoomDraw(room.id); deleteRoomTable(room.id); deleteRoomAi(room.id); deleteRoomStats(room.id); }
    // 채널의 커스텀 이모지·공유 글꼴 파일도 서버 저장소에서 정리한다.
    for (const e of emojisOf(channel)) deleteUpload(e.url);
    for (const f of fontsOf(channel)) deleteUpload(f.url);
  }
  deleteChannelLog(channelId);
  const keys = loadAiKeys(); // 채널 AI API 키도 함께 지운다
  if (Object.hasOwn(keys, channelId)) { delete keys[channelId]; writeJsonAtomic(AI_KEYS_FILE, keys); }
  const before = channelsDb.channels.length;
  channelsDb.channels = channelsDb.channels.filter((c) => c.id !== channelId);
  if (channelsDb.channels.length !== before) persistChannels();
  return { ok: true };
}

// roomId 로 소속 채널과 방을 찾는다(시그널링 권한 확인용).
function findRoom(roomId) {
  for (const channel of channelsDb.channels) {
    const room = channel.rooms.find((r) => r.id === roomId);
    if (room) return { channel, room };
  }
  return null;
}

function channelSummary(channel) {
  const roomLayout = canonicalRoomLayout(channel);
  const layoutIndex = indexRoomLayout(roomLayout);
  const groupById = new Map(roomGroupsOf(channel).map((group) => [group.id, group]));
  const roomById = new Map(channel.rooms.map((room) => [room.id, room]));
  const orderedGroups = layoutIndex.groupIds.map((id) => groupById.get(id));
  const orderedRooms = layoutIndex.roomIds.map((id) => roomById.get(id));
  return {
    id: channel.id,
    name: channel.name,
    ownerId: channel.ownerId,
    managerIds: (channel.managers || []).slice(),
    icon: channel.icon || "",
    inviteCode: channel.inviteCode,
    memberIds: channel.members.slice(),
    roles: rolesOf(channel).map((r) => ({
      id: r.id, name: r.name, color: r.color, memberIds: (r.memberIds || []).slice(),
      manageEmoji: Boolean(r.manageEmoji),
      addEmoji: roleCanAdd(r), removeEmoji: roleCanRemove(r),
      useEmoji: Boolean(r.useEmoji), attachFile: Boolean(r.attachFile),
      renameRoom: Boolean(r.renameRoom), manageFont: Boolean(r.manageFont), manageRooms: Boolean(r.manageRooms),
    })),
    emojiUseRestricted: Boolean(channel.emojiUseRestricted),
    attachRestricted: Boolean(channel.attachRestricted),
    aiConfig: getAiConfig(channel.id), // { hasKey, model } — 키 자체는 포함하지 않음
    userPerms: Object.fromEntries(Object.entries(channel.userPerms || {}).map(([k, v]) => [k, { ...v }])),
    emojis: emojisOf(channel).map((e) => ({ id: e.id, name: e.name, url: e.url })),
    fonts: fontsOf(channel).map((f) => ({ id: f.id, name: f.name, url: f.url, family: f.family || "", weightText: f.weightText || "" })),
    roomLayout,
    roomGroups: orderedGroups.map((g) => ({
      id: g.id,
      name: g.name,
      ...(layoutIndex.groupParents.get(g.id) ? { parentGroupId: layoutIndex.groupParents.get(g.id) } : {}),
    })),
    rooms: orderedRooms.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      ...(r.type === "voice" ? { limit: r.limit || DEFAULT_ROOM_LIMIT } : {}),
      ...(r.readOnly ? { readOnly: true } : {}),
      ...(r.perms ? { perms: r.perms } : {}),
      ...(layoutIndex.roomParents.get(r.id) ? { groupId: layoutIndex.roomParents.get(r.id) } : {}),
    })),
    createdAt: channel.createdAt,
  };
}

module.exports = {
  init,
  createUser,
  authenticate,
  changePassword,
  updateProfile,
  recordConnection,
  createSession,
  getUserByToken,
  destroySession,
  findByUsername,
  findByCode,
  findById,
  seedAdmin,
  listUsers,
  listHostUsers,
  resetPassword,
  setAdmin,
  setUserCode,
  deleteUser,
  sanitizeUser,
  sanitizeUserAdmin,
  // 채널 · 방
  createChannel,
  getChannel,
  getChannelByInvite,
  isChannelOwner,
  isChannelCreator,
  setManager,
  setChannelIcon,
  isChannelMember,
  listChannelsForUser,
  joinChannelByCode,
  addMember,
  removeMember,
  addRoom,
  removeRoom,
  renameRoom,
  addRoomGroup,
  renameRoomGroup,
  removeRoomGroup,
  reorderRoomLayout,
  moveRoomLayoutNode,
  canonicalRoomLayout,
  setRoomLimit,
  setRoomReadOnly,
  // AI방
  getAiDoc,
  saveAiDoc,
  setAiMemory,
  setAiSettings,
  getAiSecret,
  getAiConfig,
  setAiConfig,
  getAiGlobalPrompt,
  setAiGlobalPrompt,
  toGeminiContents,
  toClaudeMessages,
  toOpenAiInput,
  parseClaudeReply,
  parseOpenAiReply,
  aiProviderOf,
  buildAiSystemInstruction,
  buildAiReferenceBlock,
  rasterizeDrawDoc,
  buildAiChannelBlock,
  addAiFile,
  removeAiFile,
  isAiTextyFile,
  aiWantsImage,
  AI_FILES_MAX,
  DEFAULT_AI_MODEL,
  AI_AUTO_IMAGE_MODEL,
  // 권한 역할
  createRole,
  updateRole,
  deleteRole,
  setRoleMember,
  setRoomPerm,
  clearRoomPerm,
  setChannelPerms,
  setUserPerm,
  resolveRoomPerms,
  canAccessRoom,
  canUseRoom,
  // 커스텀 이모지
  canAddEmoji,
  canRemoveEmoji,
  canUseEmoji,
  canAttach,
  addEmoji,
  removeEmoji,
  // 공유 글꼴 · 추가 권한
  addFont,
  setFontMeta,
  removeFont,
  canRenameRoom,
  canManageFont,
  renameChannel,
  deleteChannel,
  findRoom,
  channelSummary,
  // 채팅 · 업로드
  getMessages,
  addMessage,
  editMessage,
  deleteMessage,
  deleteRoomMessages,
  saveUpload,
  getUploadPath,
  deleteUpload,
  isUploadOwner,
  canManageRooms,
  getTable,
  saveTable,
  cleanTableItem,
  TABLE_MAX_ITEMS,
  TABLE_NOTE_TEXT_MAX,
  UPLOAD_MAX_BYTES,
  // 메모장
  getMemo,
  saveMemo,
  deleteRoomMemo,
  MEMO_MAX_LEN,
  // 그림판
  getDraw,
  saveDraw,
  deleteRoomDraw,
  DRAW_MAX_BYTES,
  // 방 통계
  getRoomStats,
  saveRoomStats,
  deleteRoomStats,
  // 전역 로그
  getChannelLog,
  appendChannelLog,
  deleteChannelLog,
  // 다이렉트 메시지
  dmConvId,
  getDmMessages,
  addDmMessage,
  listDmThreads,
  markDmRead,
  deleteDmMessage,
};
