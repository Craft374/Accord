// ===== 계정 · 인증 · 관리자 =====

function bindAuthEvents() {
  dom.authTabLogin?.addEventListener("click", () => setAuthTab("login"));
  dom.authTabRegister?.addEventListener("click", () => setAuthTab("register"));
  dom.loginForm?.addEventListener("submit", submitLogin);
  dom.registerForm?.addEventListener("submit", submitRegister);
  dom.registerAvatar?.addEventListener("change", () => {
    const file = dom.registerAvatar.files?.[0];
    if (!file) return;
    openCropModal(file, (dataUrl) => {
      state.auth.pendingRegisterAvatar = dataUrl;
      setAvatar(dom.registerAvatarPreview, { avatar: dataUrl, displayName: dom.registerDisplayName.value });
    });
    dom.registerAvatar.value = "";
  });
  bindAuthLookEvents();

  dom.profileChipButton?.addEventListener("click", () => toggleProfileModal(true));
  dom.openProfileButton?.addEventListener("click", () => {
    toggleSettingsModal(false);
    toggleProfileModal(true);
  });
  dom.profileCloseButton?.addEventListener("click", () => toggleProfileModal(false));
  dom.profileModal?.addEventListener("click", (event) => {
    if (event.target === dom.profileModal) toggleProfileModal(false);
  });
  dom.saveProfileButton?.addEventListener("click", saveProfile);
  dom.changePasswordButton?.addEventListener("click", changePassword);
  dom.logoutButton?.addEventListener("click", logout);
  dom.accountAvatarInput?.addEventListener("change", () => {
    const file = dom.accountAvatarInput.files?.[0];
    if (!file) return;
    openCropModal(file, (dataUrl) => {
      applyProfilePatch({ avatar: dataUrl }, "프로필 이미지를 적용하는 중...");
    });
    dom.accountAvatarInput.value = "";
  });
  dom.accountAvatarClear?.addEventListener("click", () => {
    if (!state.auth.user?.avatar) {
      setAccountMessage("제거할 프로필 이미지가 없습니다.");
      return;
    }
    applyProfilePatch({ avatar: "" }, "프로필 이미지를 제거하는 중...");
  });
  dom.profileBannerInput?.addEventListener("change", () => {
    const file = dom.profileBannerInput.files?.[0];
    if (!file) return;
    openCropModal(
      file,
      (dataUrl) => {
        applyProfilePatch({ banner: dataUrl }, "배경 이미지를 적용하는 중...");
      },
      { w: BANNER_CROP.w, h: BANNER_CROP.h, title: "배경 이미지 자르기", hint: "드래그로 위치, 슬라이더로 확대해서 가로로 긴 영역을 맞추세요." },
    );
    dom.profileBannerInput.value = "";
  });
  dom.profileBannerClear?.addEventListener("click", () => {
    if (!state.auth.user?.banner) {
      setAccountMessage("제거할 배경 이미지가 없습니다.");
      return;
    }
    applyProfilePatch({ banner: "" }, "배경 이미지를 제거하는 중...");
  });
  renderGradientSwatches();
  dom.profileGradientRow?.addEventListener("click", (event) => {
    const btn = event.target?.closest?.("button[data-gradient]");
    if (!btn) return;
    const key = btn.dataset.gradient || "";
    // 그라데이션을 고르면 배경 이미지를 지워 그라데이션이 보이도록 한다.
    applyProfilePatch(
      { bannerGradient: key, banner: "" },
      key ? "배경 그라데이션을 적용하는 중..." : "기본 배경으로 되돌리는 중...",
    );
  });

  dom.adminPanelButton?.addEventListener("click", () => toggleAdminModal(true));
  dom.adminCloseButton?.addEventListener("click", () => toggleAdminModal(false));
  dom.adminModal?.addEventListener("click", (event) => {
    if (event.target === dom.adminModal) toggleAdminModal(false);
  });
  dom.adminRefreshButton?.addEventListener("click", () => sendSocket({ type: "admin:list-users" }));
  dom.adminSearchInput?.addEventListener("input", renderAdminUsers);
  dom.adminUiToggle?.addEventListener("change", () => {
    state.auth.adminUiEnabled = Boolean(dom.adminUiToggle.checked);
    localStorage.setItem("accordAdminUiEnabled", state.auth.adminUiEnabled ? "on" : "off");
    applyAdminVisibility();
  });
  dom.adminUserList?.addEventListener("click", handleAdminListClick);

  dom.codePromptCancel?.addEventListener("click", closeCodePrompt);
  dom.codePromptConfirm?.addEventListener("click", confirmCodePrompt);
  dom.codePromptModal?.addEventListener("click", (event) => {
    if (event.target === dom.codePromptModal) closeCodePrompt();
  });
  dom.codePromptInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      confirmCodePrompt();
    }
  });
}

// 데스크톱 앱은 토큰을 서버(TLS 인증서)별로도 기억한다(주소가 바뀌어도 같은 서버면 자동 로그인).
function rememberServerToken(token) {
  desktop.setServerToken?.(token)?.catch(() => {});
}

async function attemptAuthResume() {
  const saved = desktop.getServerToken ? await desktop.getServerToken().catch(() => "") : "";
  if (saved) state.auth.token = saved;
  if (state.auth.token) {
    sendSocket({ type: "auth-token", token: state.auth.token });
  } else {
    showAuthOverlay();
  }
}

function handleAuthSocketMessage(message) {
  switch (message.type) {
    case "auth-ok":
      onAuthOk(message);
      return true;
    case "auth-error":
      onAuthError(message);
      return true;
    case "auth-expired":
      state.auth.token = "";
      localStorage.removeItem("accordAuthToken");
      rememberServerToken("");
      setAuthMessage("세션이 만료되었습니다. 다시 로그인해 주세요.");
      showAuthOverlay();
      return true;
    case "admin-users":
      state.adminUsers = message.users || [];
      state.adminOnline = message.online || [];
      if (state.codeChangePending) closeCodePrompt();
      renderAdminUsers();
      return true;
    case "admin-error":
      if (state.codeChangePending) {
        // 코드 변경 모달이 열려 있으면 그 안에 오류를 표시하고 유지한다.
        state.codeChangePending = false;
        if (dom.codePromptMessage) {
          dom.codePromptMessage.textContent = message.message || "코드를 변경하지 못했습니다.";
          dom.codePromptMessage.classList.remove("ok");
        }
      } else {
        setAdminMessage(message.message || "관리자 작업에 실패했습니다.");
      }
      return true;
    case "account-updated":
      // 관리자가 내 권한/코드를 바꾼 경우 즉시 반영(재접속 불필요).
      state.auth.user = message.user;
      applyAuthedUser(message.user);
      return true;
    default:
      return false;
  }
}

function onAuthOk(message) {
  if (message.action === "change-password") {
    setAccountMessage("비밀번호가 변경되었습니다.", true);
    if (dom.currentPasswordInput) dom.currentPasswordInput.value = "";
    if (dom.newPasswordInput) dom.newPasswordInput.value = "";
    return;
  }
  if (message.action === "update-profile") {
    state.auth.user = message.user;
    applyAuthedUser(message.user);
    setAccountMessage("프로필이 적용되었습니다.", true);
    return;
  }
  // login / register / resume
  if (message.token) {
    state.auth.token = message.token;
    localStorage.setItem("accordAuthToken", message.token);
    rememberServerToken(message.token);
  }
  state.auth.user = message.user;
  state.auth.authed = true;
  applyAuthedUser(message.user);
  hideAuthOverlay(true);
  setStatus("서버 연결", "good");
  updateControls();
  // 로그인 시점 채널 목록 요청(서버가 auth-ok 직후 자동으로도 보내지만 안전하게 한 번 더).
  sendSocket({ type: "channel:list" });
  // DM 안 읽음 배지는 서버가 기억한다. 재접속이면 열어 둔 대화도 서버에 다시 알려 읽음 판별을 잇는다.
  sendSocket({ type: "dm:list" });
  if (state.dm.open && state.dm.activeUserId) sendSocket({ type: "dm:open", userId: state.dm.activeUserId });
}

function onAuthError(message) {
  const text = message.message || "요청을 처리하지 못했습니다.";
  if (message.action === "change-password" || message.action === "update-profile") {
    setAccountMessage(text);
  } else {
    setAuthMessage(text);
  }
}

function applyAuthedUser(user) {
  if (!user) return;
  dom.nameInput.value = user.displayName || "";
  localStorage.setItem("voiceChatName", user.displayName || "");
  // 프로필 칩
  if (dom.profileChipButton) dom.profileChipButton.hidden = false;
  if (dom.profileChipName) dom.profileChipName.textContent = user.displayName || "-";
  if (dom.profileChipCode) dom.profileChipCode.textContent = `#${user.code || "----"}`;
  setAvatar(dom.profileChipAvatar, user);
  // 계정 설정 섹션
  if (dom.accountName) dom.accountName.textContent = user.displayName || "-";
  if (dom.accountCode) dom.accountCode.textContent = `#${user.code || "----"}`;
  if (dom.accountDisplayNameInput) dom.accountDisplayNameInput.value = user.displayName || "";
  if (dom.accountEmailInput) dom.accountEmailInput.value = user.email || "";
  setAvatar(dom.accountAvatar, user);
  // 프로필 창 미리보기(ID 카드)
  if (dom.profileEditName) dom.profileEditName.textContent = user.displayName || "-";
  if (dom.profileEditCode) dom.profileEditCode.textContent = `#${user.code || "----"}`;
  setAvatar(dom.profileEditAvatar, user);
  setBanner(dom.profileEditBanner, user);
  updateGradientSelection(user.banner ? "" : (user.bannerGradient || ""));
  // 관리자 UI
  applyAdminVisibility();
  renderParticipants();
}

function applyAdminVisibility() {
  const isAdmin = Boolean(state.auth.user?.isAdmin);
  const show = isAdmin && state.auth.adminUiEnabled;
  if (dom.adminPanelButton) dom.adminPanelButton.hidden = !show;
  if (dom.adminUiToggle) dom.adminUiToggle.checked = state.auth.adminUiEnabled;
  // 관리자 UI 토글은 설정창(항상 접근 가능)에 있고, 관리자에게만 보인다.
  if (dom.adminUiToggleRow) dom.adminUiToggleRow.hidden = !isAdmin;
  // 관리자가 아니게 되면 열려 있던 관리자 창을 닫는다.
  if (!isAdmin && dom.adminModal && !dom.adminModal.hidden) toggleAdminModal(false);
}

function submitLogin(event) {
  event.preventDefault();
  const username = dom.loginUsername.value.trim();
  const password = dom.loginPassword.value;
  if (!username || !password) {
    setAuthMessage("아이디와 비밀번호를 입력해 주세요.");
    return;
  }
  setAuthMessage("로그인 중...", true);
  sendSocket({ type: "login", username, password });
}

function submitRegister(event) {
  event.preventDefault();
  const username = dom.registerUsername.value.trim();
  const displayName = dom.registerDisplayName.value.trim() || username;
  const password = dom.registerPassword.value;
  const email = dom.registerEmail.value.trim();
  if (!username || !password) {
    setAuthMessage("아이디와 비밀번호를 입력해 주세요.");
    return;
  }
  setAuthMessage("가입 중...", true);
  sendSocket({
    type: "register",
    username,
    displayName,
    password,
    email,
    avatar: state.auth.pendingRegisterAvatar || "",
  });
}

function saveProfile() {
  if (!state.auth.authed) return;
  const payload = {
    type: "update-profile",
    displayName: dom.accountDisplayNameInput.value.trim(),
    email: dom.accountEmailInput.value.trim(),
  };
  setAccountMessage("저장 중...", true);
  sendSocket(payload);
}

// 이미지·배경·그라데이션 등 개별 항목만 즉시 서버에 반영(프로필 저장 버튼 없이 바로 적용).
function applyProfilePatch(patch, pendingMessage) {
  if (!state.auth.authed) return;
  setAccountMessage(pendingMessage || "적용 중...", true);
  sendSocket({ type: "update-profile", ...patch });
}

function changePassword() {
  if (!state.auth.authed) return;
  const oldPassword = dom.currentPasswordInput.value;
  const newPassword = dom.newPasswordInput.value;
  if (!oldPassword || !newPassword) {
    setAccountMessage("현재/새 비밀번호를 입력해 주세요.");
    return;
  }
  setAccountMessage("변경 중...", true);
  sendSocket({ type: "change-password", oldPassword, newPassword });
}

function logout() {
  sendSocket({ type: "logout", token: state.auth.token });
  state.auth.token = "";
  state.auth.user = null;
  state.auth.authed = false;
  state.auth.welcomeShown = false;
  localStorage.removeItem("accordAuthToken");
  rememberServerToken("");
  if (dom.profileChipButton) dom.profileChipButton.hidden = true;
  if (dom.adminPanelButton) dom.adminPanelButton.hidden = true;
  toggleSettingsModal(false);
  toggleProfileModal(false);
  toggleAdminModal(false);
  closeRoomStatsModal(); // 열려 있으면 1초 폴링 타이머가 남아 다음 로그인 때까지 살아있는다
  if (state.currentRoom) leaveRoom("로그아웃했습니다.");
  sendAndroidControl({ type: "call", active: false });
  // 채널/멤버 화면을 비워 다음 로그인 전까지 이전 계정 정보가 남지 않게 한다.
  state.channels = [];
  state.currentChannelId = "";
  state.presence = {};
  state.online = [];
  renderChannels();
  showAuthOverlay();
  setAuthMessage("로그아웃되었습니다.", true);
}

function setAuthTab(tab) {
  const login = tab !== "register";
  dom.authTabLogin?.classList.toggle("active", login);
  dom.authTabRegister?.classList.toggle("active", !login);
  if (dom.loginForm) dom.loginForm.hidden = !login;
  if (dom.registerForm) dom.registerForm.hidden = login;
  if (dom.authHeading) dom.authHeading.textContent = login ? "다시 오셨네요" : "Accord 시작하기";
  if (dom.authLead) dom.authLead.textContent = login ? "계정으로 로그인하고 채널로 들어가세요." : "1분이면 됩니다. 필요한 건 아이디와 비밀번호뿐입니다.";
  if (dom.authSwitch) {
    dom.authSwitch.innerHTML = login
      ? '처음이세요? <button type="button" data-auth-tab="register">회원가입</button>'
      : '이미 계정이 있나요? <button type="button" data-auth-tab="login">로그인</button>';
  }
  setAuthMessage("");
  (login ? dom.loginUsername : dom.registerUsername)?.focus();
}

function showAuthOverlay() {
  if (!dom.authOverlay) return;
  clearTimeout(dom.authOverlay._leaveTimer);
  dom.authOverlay.classList.remove("leaving", "auth-pending");
  dom.authOverlay.hidden = false;
}

// 로그인 화면이 떠 있을 때(직접 로그인 · 가입 · 앱을 켜서 자동 로그인) 카드가 빠지고 앱 칸들이 차례로 들어온다.
// 연결이 끊겼다 다시 붙는 재로그인은 화면이 이미 숨어 있어 그냥 넘어간다.
function hideAuthOverlay(animate = false) {
  const overlay = dom.authOverlay;
  if (!overlay) return;
  setAuthMessage("");
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!animate || overlay.hidden || reduce) {
    overlay.hidden = true;
    return;
  }
  overlay.classList.add("leaving");
  clearTimeout(overlay._leaveTimer);
  overlay._leaveTimer = setTimeout(() => {
    overlay.hidden = true;
    overlay.classList.remove("leaving");
    const app = document.querySelector(".app");
    if (!app) return;
    app.classList.add("app-enter");
    // 남은 transform 이 고정 위치 팝업을 어긋나게 하므로 끝나면 바로 뗀다.
    setTimeout(() => app.classList.remove("app-enter"), 1100);
  }, 700);
}

// 로그인 화면의 겉모습: 라이트/다크 스위치, 비밀번호 보기, 아이디 형식 안내, 마우스 위치 빛.
function bindAuthLookEvents() {
  const overlay = dom.authOverlay;
  if (!overlay) return;
  const setDark = (dark) => {
    overlay.classList.toggle("auth-dark", dark);
    dom.authThemeToggle?.setAttribute("aria-checked", String(dark));
  };
  // 데스크톱 런처에서 넘어왔으면 런처의 라이트/다크를 이어받는다(electron 이 #launcher=dark|light 를 붙인다).
  const fromLauncher = /^#launcher=(dark|light)$/.exec(location.hash);
  if (fromLauncher) {
    localStorage.setItem("accordAuthTheme", fromLauncher[1]);
    history.replaceState(null, "", location.pathname + location.search);
  }
  const saved = localStorage.getItem("accordAuthTheme");
  setDark(saved ? saved === "dark" : !window.matchMedia?.("(prefers-color-scheme: light)").matches);
  // 처음 그릴 때는 빛이 위아래로 움직이지 않게 한 프레임 뒤에 전환을 켠다.
  requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add("auth-ready")));
  dom.authThemeToggle?.addEventListener("click", () => {
    const dark = !overlay.classList.contains("auth-dark");
    setDark(dark);
    localStorage.setItem("accordAuthTheme", dark ? "dark" : "light");
  });
  overlay.addEventListener("click", (event) => {
    const eye = event.target.closest(".auth-eye");
    if (eye) {
      const input = eye.previousElementSibling;
      input.type = input.type === "password" ? "text" : "password";
      eye.textContent = input.type === "password" ? "보기" : "숨기기";
      return;
    }
    const tab = event.target.closest("[data-auth-tab]");
    if (tab) setAuthTab(tab.dataset.authTab);
  });
  if (dom.authServerHost) dom.authServerHost.textContent = location.host;
  // 서버를 바꿀 곳(데스크톱 앱의 서버 주소 화면 · 안드로이드)이 있을 때만 "바꾸기"를 보인다.
  if (dom.authServerChange) dom.authServerChange.hidden = !desktop.backToLauncher && !isAndroidApp();
  dom.authServerChange?.addEventListener("click", confirmServerChange);
  // 서버 규칙(data-store validateUsername)과 같은 형식만 미리 알려 준다. 중복 여부는 서버가 일부러 숨긴다.
  dom.registerUsername?.addEventListener("input", () => {
    const hint = dom.registerUsernameHint;
    if (!hint) return;
    const value = dom.registerUsername.value.trim().toLowerCase();
    const bad = value && !/^[a-z0-9_.-]{3,20}$/.test(value);
    hint.textContent = bad ? "영문 · 숫자 · . _ - 로 3~20자" : "";
    hint.classList.toggle("err", Boolean(bad));
  });
  // 마우스 위치 빛: 흰 바탕에서 커서를 잃지 않게. 처음 멈춘 때부터 그 자리에서 10초에 걸쳐 커지며 밝아진다.
  const glow = dom.authGlow;
  let idleTimer = 0;
  overlay.addEventListener("pointermove", (event) => {
    if (!glow) return;
    // body 에 UI 배율(zoom)이 걸려 있어 화면 좌표를 오버레이 안 좌표로 바꿔 준다.
    const rect = overlay.getBoundingClientRect();
    const ratio = overlay.offsetWidth / (rect.width || 1);
    glow.style.translate = `${(event.clientX - rect.left) * ratio}px ${(event.clientY - rect.top) * ratio}px`;
    if (overlay.classList.contains("glow-on")) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => overlay.classList.add("glow-on"), 200);
  });
}

function setAuthMessage(text, ok = false) {
  if (!dom.authMessage) return;
  dom.authMessage.textContent = text || "";
  dom.authMessage.classList.toggle("ok", Boolean(ok));
}

function setAccountMessage(text, ok = false) {
  if (!dom.accountMessage) return;
  dom.accountMessage.textContent = text || "";
  dom.accountMessage.classList.toggle("ok", Boolean(ok));
}

function setAdminMessage(text, ok = false) {
  if (!dom.adminMessage) return;
  dom.adminMessage.textContent = text || "";
  dom.adminMessage.classList.toggle("ok", Boolean(ok));
}

function toggleAdminModal(show) {
  if (!dom.adminModal) return;
  const isAdmin = Boolean(state.auth.user?.isAdmin);
  if (show && !isAdmin) return;
  dom.adminModal.hidden = !show;
  if (show) {
    setAdminMessage("");
    sendSocket({ type: "admin:list-users" });
    sendSocket({ type: "admin:get-ai-prompt" });
  }
}

function handleAdminListClick(event) {
  const button = event.target?.closest?.("button[data-admin-action]");
  if (!button) return;
  const userId = button.dataset.userId || "";
  const action = button.dataset.adminAction;
  if (action === "toggle-admin") {
    sendSocket({ type: "admin:set-admin", userId, value: button.dataset.value === "1" });
  } else if (action === "set-code") {
    const user = (state.adminUsers || []).find((u) => u.id === userId);
    openCodePrompt(userId, button.dataset.code || "", user);
  }
}

function openCodePrompt(userId, currentCode, user) {
  if (!dom.codePromptModal) return;
  state.adminCodeTarget = userId;
  state.codeChangePending = false;
  const label = user ? `${user.displayName || user.username} (@${user.username})` : "";
  if (dom.codePromptSubtitle) dom.codePromptSubtitle.textContent = `${label} · 현재 #${currentCode}`;
  if (dom.codePromptInput) dom.codePromptInput.value = currentCode;
  if (dom.codePromptMessage) {
    dom.codePromptMessage.textContent = "";
    dom.codePromptMessage.classList.remove("ok");
  }
  dom.codePromptModal.hidden = false;
  dom.codePromptInput?.focus();
  dom.codePromptInput?.select();
}

function closeCodePrompt() {
  if (dom.codePromptModal) dom.codePromptModal.hidden = true;
  state.adminCodeTarget = "";
  state.codeChangePending = false;
}

function confirmCodePrompt() {
  const code = (dom.codePromptInput?.value || "").trim().toUpperCase();
  if (!/^[0-9A-Z]{4}$/.test(code)) {
    if (dom.codePromptMessage) {
      dom.codePromptMessage.textContent = "코드는 영문/숫자 4자여야 합니다.";
      dom.codePromptMessage.classList.remove("ok");
    }
    return;
  }
  state.codeChangePending = true;
  if (dom.codePromptMessage) {
    dom.codePromptMessage.textContent = "변경 중...";
    dom.codePromptMessage.classList.add("ok");
  }
  sendSocket({ type: "admin:set-code", userId: state.adminCodeTarget, code });
}

function renderAdminUsers() {
  if (!dom.adminUserList) return;
  const query = (dom.adminSearchInput?.value || "").trim().toLowerCase();
  const online = new Set(state.adminOnline || []);
  const users = (state.adminUsers || []).filter((u) => {
    if (!query) return true;
    return (
      u.username.toLowerCase().includes(query) ||
      (u.displayName || "").toLowerCase().includes(query) ||
      (u.code || "").toLowerCase().includes(query)
    );
  });
  dom.adminUserList.innerHTML = "";
  if (!users.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "유저가 없습니다.";
    dom.adminUserList.append(empty);
    return;
  }
  const selfId = state.auth.user?.id;
  for (const user of users) {
    dom.adminUserList.append(buildAdminUserRow(user, online.has(user.id), user.id === selfId));
  }
}

function buildAdminUserRow(user, isOnline, isSelf) {
  const row = document.createElement("div");
  row.className = "admin-user-row";

  const avatar = document.createElement("span");
  avatar.className = "account-avatar";
  setAvatar(avatar, user);

  const main = document.createElement("div");
  main.className = "admin-user-main";
  const nameLine = document.createElement("b");
  const dot = document.createElement("span");
  dot.className = `admin-online-dot${isOnline ? " online" : ""}`;
  nameLine.append(dot, document.createTextNode(user.displayName || user.username));
  if (user.isAdmin) {
    const badge = document.createElement("span");
    badge.className = "admin-badge";
    badge.textContent = "관리자";
    badge.style.marginLeft = "6px";
    nameLine.append(badge);
  }
  const codeLine = document.createElement("span");
  codeLine.className = "admin-user-code";
  codeLine.textContent = `@${user.username} · #${user.code}`;
  const metaLine = document.createElement("span");
  metaLine.className = "admin-user-meta";
  metaLine.textContent = `IP ${user.lastIp || "-"} · 최근접속 ${formatTimestamp(user.lastLoginAt)}`;
  main.append(nameLine, codeLine, metaLine);

  if (Array.isArray(user.connLog) && user.connLog.length) {
    const log = document.createElement("details");
    log.className = "admin-conn-log";
    const summary = document.createElement("summary");
    summary.textContent = `접속 로그 (${user.connLog.length})`;
    const pre = document.createElement("pre");
    pre.textContent = user.connLog
      .slice()
      .reverse()
      .map((e) => `${formatTimestamp(e.at)}  ${e.event}  ${e.ip || "-"}`)
      .join("\n");
    log.append(summary, pre);
    main.append(log);
  }

  const actions = document.createElement("div");
  actions.className = "admin-user-actions";
  const adminBtn = document.createElement("button");
  adminBtn.className = "secondary";
  adminBtn.dataset.adminAction = "toggle-admin";
  adminBtn.dataset.userId = user.id;
  adminBtn.dataset.value = user.isAdmin ? "0" : "1";
  adminBtn.textContent = user.isAdmin ? "관리자 해제" : "관리자 지정";
  if (isSelf) adminBtn.disabled = true;
  const codeBtn = document.createElement("button");
  codeBtn.className = "secondary";
  codeBtn.dataset.adminAction = "set-code";
  codeBtn.dataset.userId = user.id;
  codeBtn.dataset.code = user.code;
  codeBtn.textContent = "코드 변경";
  actions.append(adminBtn, codeBtn);

  row.append(avatar, main, actions);
  return row;
}

function setAvatar(el, user) {
  if (!el) return;
  const avatar = user?.avatar || "";
  if (avatar) {
    el.style.backgroundImage = `url("${avatar}")`;
    el.textContent = "";
  } else {
    el.style.backgroundImage = "";
    el.style.display = "inline-flex";
    el.style.alignItems = "center";
    el.style.justifyContent = "center";
    el.style.fontWeight = "700";
    el.style.color = "#fff";
    el.textContent = (user?.displayName || user?.username || "?").trim().charAt(0).toUpperCase();
  }
}

// 프로필 배경(배너). 이미지 → 선택한 그라데이션 → 코드 기반 기본 그라데이션 순으로 채운다.
function setBanner(el, user) {
  if (!el) return;
  const banner = user?.banner || "";
  const gradientCss = BANNER_GRADIENT_MAP[user?.bannerGradient || ""];
  if (banner) {
    el.style.backgroundImage = `url("${banner}")`;
    el.classList.remove("empty");
  } else if (gradientCss) {
    el.style.backgroundImage = gradientCss;
    el.classList.remove("empty");
  } else {
    el.style.backgroundImage = "";
    el.classList.add("empty");
  }
  el.style.setProperty("--banner-hue", String(bannerHue(user)));
}

function bannerHue(user) {
  const seed = String(user?.code || user?.id || user?.displayName || "0");
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum = (sum * 31 + seed.charCodeAt(i)) % 360;
  return sum;
}

// 프로필 창의 그라데이션 선택 버튼들을 만든다("기본" + 템플릿들).
function renderGradientSwatches() {
  const row = dom.profileGradientRow;
  if (!row || row.childElementCount) return;
  const makeSwatch = (key, css, label) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "gradient-swatch";
    btn.dataset.gradient = key;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.style.backgroundImage = css;
    row.append(btn);
  };
  // "기본"은 유저 코드 기반 기본 그라데이션(setBanner의 .empty와 동일 계열)
  makeSwatch("", "linear-gradient(135deg, hsl(230 45% 32%), hsl(270 50% 22%))", "기본");
  for (const g of BANNER_GRADIENTS) makeSwatch(g.key, g.css, g.label);
}

// 현재 선택된 그라데이션 버튼에 active 표시.
function updateGradientSelection(activeKey) {
  const row = dom.profileGradientRow;
  if (!row) return;
  for (const btn of row.querySelectorAll("button[data-gradient]")) {
    btn.classList.toggle("active", (btn.dataset.gradient || "") === (activeKey || ""));
  }
}

function formatTimestamp(ms) {
  if (!ms) return "-";
  try {
    return new Date(ms).toLocaleString("ko-KR", { hour12: false });
  } catch {
    return "-";
  }
}

// ===== 프로필 카드(ID 카드) 팝오버 =====
// 멤버 목록 · 통화 참가자 · 채팅 · DM 어디서든 유저를 누르면 뜨는 작은 카드.
const profileCard = { el: null, userId: "", cache: new Map(), cleanup: null };

function rememberUserProfile(user) {
  if (!user?.id) return;
  const prev = profileCard.cache.get(user.id) || {};
  profileCard.cache.set(user.id, { ...prev, ...user });
}

// 유저 정보는 여러 곳(현재 채널 → 다른 채널 → DM → 캐시)에 흩어져 있어 순서대로 찾는다.
function lookupUserProfile(userId, fallback = null) {
  if (!userId) return fallback;
  if (state.auth.user?.id === userId) return state.auth.user;
  const here = currentChannel()?.members?.find((m) => m.id === userId);
  if (here) return here;
  for (const ch of state.channels) {
    const m = (ch.members || []).find((x) => x.id === userId);
    if (m) return m;
  }
  const thread = state.dm.threads.find((t) => t.userId === userId);
  if (thread?.partner) return thread.partner;
  if (state.dm.partner?.id === userId) return state.dm.partner;
  return profileCard.cache.get(userId) || fallback;
}

function openProfileCard(userId, anchor, fallback = null) {
  const user = lookupUserProfile(userId, fallback);
  if (!user || !anchor) return;
  const sameTarget = profileCard.el && profileCard.userId === user.id;
  closeProfileCard();
  if (sameTarget) return; // 같은 대상을 다시 누르면 토글로 닫힌다.
  rememberUserProfile(user);

  const pop = document.createElement("div");
  pop.className = "profile-popover";
  pop.id = "profileCardPop";

  const card = document.createElement("div");
  card.className = "profile-card";
  const banner = document.createElement("div");
  banner.className = "profile-card-banner";
  setBanner(banner, user);
  const main = document.createElement("div");
  main.className = "profile-card-main";
  const avatar = document.createElement("span");
  avatar.className = "account-avatar large profile-card-avatar";
  setAvatar(avatar, user);
  const idBox = document.createElement("div");
  idBox.className = "profile-card-id";
  const name = document.createElement("b");
  name.textContent = user.displayName || `유저#${user.code || "----"}`;
  const code = document.createElement("em");
  code.textContent = `#${user.code || "----"}`;
  idBox.append(name, code);
  main.append(avatar, idBox);
  card.append(banner, main);

  const badges = buildProfileCardBadges(user);
  if (badges) card.append(badges);

  const actions = document.createElement("div");
  actions.className = "profile-card-actions";
  const isSelf = state.auth.user?.id === user.id;
  const primary = document.createElement("button");
  primary.type = "button";
  primary.className = "secondary";
  if (isSelf) {
    primary.textContent = "프로필 편집";
    primary.addEventListener("click", () => {
      closeProfileCard();
      toggleProfileModal(true);
    });
  } else {
    primary.textContent = "DM 보내기";
    primary.addEventListener("click", () => {
      closeProfileCard();
      openDmMode();
      openDmConversation(user.id);
    });
  }
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "secondary";
  copy.textContent = "코드 복사";
  copy.addEventListener("click", () => {
    copyTextWithFallback(`#${user.code || "----"}`);
    copy.textContent = "복사됨";
    window.setTimeout(() => { copy.textContent = "코드 복사"; }, 1200);
  });
  actions.append(primary, copy);
  card.append(actions);

  pop.append(card);
  document.body.append(pop);
  positionProfileCard(pop, anchor);
  profileCard.el = pop;
  profileCard.userId = user.id;

  const onDocPointerDown = (event) => {
    if (!pop.contains(event.target)) closeProfileCard();
  };
  const onKey = (event) => { if (event.key === "Escape") closeProfileCard(); };
  // 터치: 카드를 연 탭이 입력창을 blur 시켜 키보드가 내려가면 resize·scroll 이 뒤따라 와 카드가 바로 닫혔다.
  // 스크롤은 늘 바깥 pointerdown 이 먼저 오니 그걸로 닫고, resize(키보드·폴드)에는 자리만 다시 잡는다.
  const touchUi = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
  const onDismiss = touchUi
    ? () => { if (anchor.isConnected) positionProfileCard(pop, anchor); else closeProfileCard(); }
    : () => closeProfileCard();
  // 카드를 연 클릭이 그대로 바깥 클릭으로 잡히지 않도록 다음 틱에 등록한다.
  window.setTimeout(() => document.addEventListener("pointerdown", onDocPointerDown), 0);
  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", onDismiss);
  if (!touchUi) window.addEventListener("scroll", onDismiss, true);
  profileCard.cleanup = () => {
    document.removeEventListener("pointerdown", onDocPointerDown);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onDismiss);
    window.removeEventListener("scroll", onDismiss, true);
  };
}

function closeProfileCard() {
  profileCard.cleanup?.();
  profileCard.cleanup = null;
  profileCard.el?.remove();
  profileCard.el = null;
  profileCard.userId = "";
}

function buildProfileCardBadges(user) {
  const wrap = document.createElement("div");
  wrap.className = "profile-card-badges";
  const channel = currentChannel();
  const member = channel?.members?.find((m) => m.id === user.id);
  if (user.isAdmin) wrap.append(makeBadge("관리자"));
  if (member?.isCreator) wrap.append(makeBadge("창설자"));
  else if (member?.isManager) wrap.append(makeBadge("대표"));
  const online = (state.online || []).includes(user.id);
  const dot = document.createElement("span");
  dot.className = "profile-card-presence" + (online ? " online" : "");
  dot.textContent = online ? "접속 중" : "오프라인";
  wrap.append(dot);
  return wrap;
}

function positionProfileCard(pop, anchor) {
  const rect = anchor.getBoundingClientRect();
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const gap = 10;
  const margin = 8;
  let left;
  if (window.innerWidth - rect.right >= width + gap) left = rect.right + gap;
  else if (rect.left >= width + gap) left = rect.left - width - gap;
  else left = Math.max(margin, Math.min(window.innerWidth - width - margin, rect.left));
  let top = rect.top;
  if (top + height > window.innerHeight - margin) top = window.innerHeight - height - margin;
  if (top < margin) top = margin;
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}
