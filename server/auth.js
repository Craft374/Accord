// ===== 인증 · 관리자 (로그인·가입·비밀번호·관리자 메시지·강제 로그아웃) =====
module.exports = { authRateLimited, handleAuthMessage, finishAuth, handleAdminMessage, kickUser };
const store = require("../data-store");
const { ALLOW_SIGNUP, AUTH_ATTEMPT_MAX, AUTH_WINDOW_MS, authAttempts, clients } = require("./state");
const { broadcastPresence, closeClient, leaveAllViews, leaveRoom, logServer, notifyUserUpdate, send, sendAdminUsers } = require("./clients");
const { dropLostViews, forceLeaveChannelRooms, notifyChannelMembers, refreshChannelsForAll, sendChannels } = require("./channel");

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
