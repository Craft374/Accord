const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, session, Menu, Tray, nativeImage, clipboard, MessageChannelMain, powerSaveBlocker, screen: electronScreen, net, shell } = require("electron");
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

let windowsGpuMode = "";
let commandLineSwitches = [];

function getWindowsGpuMode() {
  if (process.platform !== "win32") return "";
  const argvMode = process.argv
    .map((arg) => String(arg || "").match(/^--accord-gpu-mode=(.+)$/)?.[1])
    .find(Boolean);
  const mode = String(process.env.ACCORD_GPU_MODE || argvMode || "auto").toLowerCase();
  return ["auto", "d3d11", "default-safe", "screen-test-safe"].includes(mode) ? mode : "auto";
}

function getEffectiveWindowsGpuMode() {
  if (process.platform !== "win32") return "";
  if (windowsGpuMode === "default-safe" || windowsGpuMode === "screen-test-safe") return windowsGpuMode;
  return "d3d11";
}

function getCommandLineSwitches() {
  if (process.platform === "win32" && windowsGpuMode === "screen-test-safe") {
    return [["autoplay-policy", "no-user-gesture-required"]];
  }

  const switches = [
    ["autoplay-policy", "no-user-gesture-required"],
    ["disable-background-timer-throttling"],
    ["disable-renderer-backgrounding"],
  ];

  if (process.platform === "linux") {
    switches.push(["enable-features", "WebRTCPipeWireCapturer"]);
  }

  if (process.platform === "win32") {
    // Chromium 126 기본 캡처 백엔드(DXGI/GDI)는 4K에서 느림. WGC 사용 시 캡처 fps 대폭 개선.
    // 창 공유도 WGC로 캡처한다. 같은 스위치를 두 번 넣으면 마지막 값만 남으므로 한 값에 묶는다.
    switches.push(["enable-features", "AllowWgcScreenCapturer,AllowWgcWindowCapturer"]);
  }

  if (process.platform === "win32" && getEffectiveWindowsGpuMode() === "d3d11") {
    switches.push(["use-angle", "d3d11"]);
  }

  return switches;
}

let mainWindow = null;
let screenTestWindow = null;
let tray = null;
let isQuitting = false;
let programAudioCapture = new Map();
let programAudioPort = null;
let systemAudioSessionWatcher = null;
let screenSharePowerBlockerId = null;
let screenCaptureConfig = {};
let serverOrigin = ""; // 런처에서 고른 서버 오리진(권한·창 이동 허용 대상)
let serverHost = ""; // 그 서버의 호스트(자체서명 인증서 첫 접속 기억 대상)
let serverCertFingerprint = ""; // 그 서버의 자체서명 인증서 지문(서버별 로그인 토큰을 찾는 기준, readServerTokens 참고)

// 트레이에 상주 중(창 닫아도 종료 안 함)일 때 작업표시줄 아이콘을 다시 실행하면 새 프로세스가 뜨는 대신
// 이미 떠 있는 창을 앞으로 가져온다. 락을 못 얻은 이 프로세스는 whenReady/createWindow를 아예 등록하지
// 않고 즉시 종료해야 한다 — else 없이 app.quit()만 부르면 quit이 비동기라 whenReady가 먼저 resolve되어
// 빈 창이 잠깐 떴다 사라지는 깜빡임이 생긴다. 락 검사는 GPU 모드/커맨드라인 스위치 계산보다도 먼저 해서,
// 락을 못 얻은 프로세스가 종료되기까지 걸리는 시간을 최소화한다.
// app.quit()이 아니라 app.exit(0)인 이유: quit()은 비동기라 before-quit/will-quit 을 돌며 이벤트 루프를
// 한 바퀴 더 태우는 동안 창이 생길 틈을 준다. exit(0)은 그 자리에서 프로세스를 끝낸다.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  // 작업표시줄·시작메뉴 바로가기에서 재실행할 때 Windows가 이 앱의 것으로 정확히 인식하도록
  // (그룹화·점프리스트 등 셸 통합에 필요, package.json의 appId 및 설치 프로그램이 굽는 AUMID와 동일한 값).
  app.setAppUserModelId("craft374.accord");
  windowsGpuMode = getWindowsGpuMode();
  commandLineSwitches = getCommandLineSwitches();
  for (const [name, value] of commandLineSwitches) {
    app.commandLine.appendSwitch(name, value);
  }

  app.on("second-instance", () => {
    showMainWindow();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    setupCertificates();
    setupPermissions();
    setupDisplayMedia();
    setupNavigation();
    createWindow();
    createTray();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  });

  // 창을 닫아도(트레이로 최소화) 통화가 끊기지 않도록 앱을 종료하지 않는다.
  app.on("window-all-closed", () => {
    // 트레이에 상주. 종료는 트레이 메뉴 또는 명시적 quit으로만.
  });

  // GPU 등 보조 프로세스가 죽은 이유를 남긴다(화면 공유 중 창이 비는 문제 추적용).
  app.on("child-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit") logCrash(`${details.type} ${details.reason} code=${details.exitCode} ${details.name || ""}`);
  });

  app.on("before-quit", () => {
    isQuitting = true;
    stopProgramAudioCapture();
    stopScreenSharePowerBlocker();
  });
}

function createTray() {
  if (tray) return;
  try {
    tray = new Tray(getTrayIcon());
    tray.setToolTip("Accord");
    const menu = Menu.buildFromTemplate([
      { label: "Accord 열기", click: () => showMainWindow() },
      { type: "separator" },
      { label: "종료", click: () => { isQuitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    tray.on("click", () => showMainWindow());
    tray.on("double-click", () => showMainWindow());
  } catch (error) {
    // 트레이 생성 실패는 치명적이지 않다.
  }
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1160,
    height: 780,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#0d1117",
    title: "Accord",
    icon: getWindowIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  // 메모장 등에서 링크를 열면(target=_blank) 기본 동작은 새 Electron 창(=어코드 팝업처럼 보임)을 띄우는 것이라
  // 시스템 기본 브라우저로 대신 연다. 협업 문서의 링크는 신뢰할 수 없으므로 http/https만 허용.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // 창 자체가 다른 사이트로 넘어가면 그 페이지도 preload(voiceDesktop: 화면·오디오 캡처 등)와 권한을 얻는다.
  // 접속한 서버 안에서의 이동만 허용하고, 바깥 http(s) 링크는 기본 브라우저로 연다.
  const guardNavigation = (event) => {
    const next = safeUrl(event.url);
    // 같은 서버 호스트의 http→https 리다이렉트 등은 허용하고 허용 오리진을 따라 옮긴다.
    if (serverHost && next && /^https?:$/.test(next.protocol) && next.hostname === serverHost) {
      serverOrigin = next.origin;
      return;
    }
    event.preventDefault();
    if (next && /^https?:$/.test(next.protocol)) shell.openExternal(next.href);
  };
  mainWindow.webContents.on("will-navigate", guardNavigation);
  mainWindow.webContents.on("will-redirect", guardNavigation);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.setAutoHideMenuBar(true);
  // 창 닫기(X) = 트레이로 최소화. 실제 종료는 트레이 메뉴에서.
  mainWindow.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
  });
  // 렌더러가 죽으면 창이 바탕색만 남은 채 굳어 앱을 죽여야 풀렸다 → 다시 불러온다(서버 페이지면 자동 로그인으로 돌아온다).
  // 1분에 3번 넘게 죽으면 같은 일이 되풀이되지 않게 런처로 돌린다.
  let crashTimes = [];
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logCrash(`renderer ${details.reason} code=${details.exitCode}`);
    if (details.reason === "clean-exit" || isQuitting) return;
    const now = Date.now();
    crashTimes = crashTimes.filter((t) => now - t < 60_000).concat(now);
    if (crashTimes.length > 3) mainWindow.loadFile(path.join(__dirname, "../shell/index.html")).catch(() => {});
    else mainWindow.reload();
  });
  mainWindow.loadFile(path.join(__dirname, "../shell/index.html"));
}

// 크래시 기록: 사용자 데이터 폴더(app.getPath("userData"))의 crash.log.
function logCrash(line) {
  console.error("crash:", line);
  fs.appendFile(path.join(app.getPath("userData"), "crash.log"), `${new Date().toISOString()} ${line}\n`, () => {});
}

function getWindowIcon() {
  const iconPath = path.join(__dirname, "../assets/icon.png");
  return fs.existsSync(iconPath) ? iconPath : undefined;
}

// 트레이(메뉴바) 아이콘은 원본(1024px)을 그대로 넘기면 macOS에서 거대하게 늘어난다.
// 메뉴바 높이에 맞춰 작게 리사이즈해서 다른 앱 아이콘과 크기를 맞춘다.
function getTrayIcon() {
  const iconPath = path.join(__dirname, "../assets/icon.png");
  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) return iconPath;
  // macOS 메뉴바는 16pt 기준. 다른 플랫폼도 동일 크기로 통일.
  const size = process.platform === "darwin" ? 18 : 16;
  return image.resize({ width: size, height: size, quality: "best" });
}

function startScreenSharePowerBlocker() {
  if (screenSharePowerBlockerId !== null && powerSaveBlocker.isStarted(screenSharePowerBlockerId)) return;
  screenSharePowerBlockerId = powerSaveBlocker.start("prevent-app-suspension");
}

function stopScreenSharePowerBlocker() {
  if (screenSharePowerBlockerId === null) return;
  if (powerSaveBlocker.isStarted(screenSharePowerBlockerId)) {
    powerSaveBlocker.stop(screenSharePowerBlockerId);
  }
  screenSharePowerBlockerId = null;
}

// 서버는 자체서명 인증서를 쓰는 경우가 많아(server.js 가 .cert/ 자동 생성) 정상 체인 검증에 실패한다.
// 모든 인증서를 통과시키면 공용 와이파이 등에서 중간자 공격(MITM)이 그대로 성공하므로, SSH 처럼
// 사용자가 입력한 서버 호스트만 첫 접속 때 인증서 지문을 기억(TOFU)하고 이후엔 같은 지문만 받는다.
// 지문이 바뀌면 사용자에게 묻는다. 정식 인증서(체인 검증 통과)는 Chromium 기본 검증을 그대로 쓴다.
const certPinPrompts = new Map(); // `${host}|${fingerprint}` -> Promise<boolean>(중복 확인창 방지)

function certPinFile() {
  return path.join(app.getPath("userData"), "server-cert-pins.json");
}

function readCertPins() {
  try {
    const pins = JSON.parse(fs.readFileSync(certPinFile(), "utf8"));
    return pins && typeof pins === "object" ? pins : {};
  } catch {
    return {};
  }
}

function saveCertPin(host, fingerprint) {
  const pins = readCertPins();
  pins[host] = fingerprint;
  try {
    fs.writeFileSync(certPinFile(), JSON.stringify(pins, null, 2));
  } catch {}
}

function confirmChangedCert(host, fingerprint) {
  const key = `${host}|${fingerprint}`;
  if (!certPinPrompts.has(key)) {
    const options = {
      type: "warning",
      buttons: ["연결 안 함", "새 인증서 신뢰"],
      defaultId: 0,
      cancelId: 0,
      title: "서버 인증서가 바뀌었습니다",
      message: `${host} 서버의 인증서가 이전 접속 때와 다릅니다.`,
      detail: "서버 인증서를 새로 만든 게 아니라면 누군가 연결을 가로채고 있을 수 있습니다.\n확실할 때만 신뢰하세요.",
    };
    const prompt = (mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options))
      .then(({ response }) => {
        if (response === 1) saveCertPin(host, fingerprint);
        return response === 1;
      })
      .catch(() => false);
    certPinPrompts.set(key, prompt);
  }
  return certPinPrompts.get(key);
}

// 서버 TLS 인증서 지문 -> 로그인 토큰. 와이파이가 바뀌어 주소가 달라져도 같은 서버(같은 인증서)면 자동 로그인한다.
// 페이지 localStorage 는 주소(오리진)마다 따로라 여기 앱 쪽에 둔다.
// 어느 서버인지는 페이지가 말해 주는 값이 아니라 이 앱이 접속 때 확인한 인증서(위 지문 기억)로만 정한다. 서버가 알려 주는
// ID 로 찾으면 그 ID 를 베낀 다른 서버 페이지가 남의 토큰을 꺼내 갈 수 있다. 인증서는 개인키가 없으면 흉내 낼 수 없다.
// http 서버와 정식 인증서(도메인) 서버는 기억한 지문이 없어 해당 없음(지금처럼 주소별 로그인).
function serverTokenFile() {
  return path.join(app.getPath("userData"), "server-tokens.json");
}

function readServerTokens() {
  try {
    const tokens = JSON.parse(fs.readFileSync(serverTokenFile(), "utf8"));
    return tokens && typeof tokens === "object" ? tokens : {};
  } catch {
    return {};
  }
}

function setupCertificates() {
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    if (request.errorCode === 0) return callback(-3); // 정상 인증서 → Chromium 판정 그대로
    const host = request.hostname;
    const fingerprint = request.certificate?.fingerprint || "";
    const pinned = readCertPins()[host];
    if (!fingerprint) return callback(-2);
    if (pinned === fingerprint) return callback(0);
    if (!pinned) {
      // 처음 보는 호스트는 사용자가 런처에서 직접 고른 서버일 때만 기억한다.
      if (host !== serverHost) return callback(-2);
      saveCertPin(host, fingerprint);
      return callback(0);
    }
    confirmChangedCert(host, fingerprint).then((ok) => callback(ok ? 0 : -2));
  });
}

function setupPermissions() {
  const allowed = new Set([
    "media",
    "display-capture",
    "speaker-selection",
    "fullscreen",
  ]);

  // 마이크·화면 권한은 접속한 서버 페이지에만 준다(다른 오리진 iframe·이동한 페이지는 거부).
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(allowed.has(permission) && isTrustedPage(details?.requestingUrl || webContents.getURL()));
  });

  if (!session.defaultSession.setPermissionCheckHandler) return;
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => (
    allowed.has(permission) && isTrustedPage(details?.requestingUrl || requestingOrigin)
  ));
}

function setupDisplayMedia() {
  if (!session.defaultSession.setDisplayMediaRequestHandler) return;

  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!isTrustedPage(request.frame?.url || request.securityOrigin)) {
      callback({});
      return;
    }
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    const source = chooseScreenSource(sources);
    if (!source) {
      callback({});
      return;
    }

    const defaultDisplayAudio = { audio: process.platform === "darwin" ? undefined : "loopback" };
    callback({
      video: source,
      audio: request.audioRequested === false ? undefined : defaultDisplayAudio.audio,
    });
  }, { useSystemPicker: false });
}

function setupNavigation() {
  ipcMain.handle("get-server-token", (event) => {
    if (!isServerPage(event.senderFrame?.url) || !serverCertFingerprint) return "";
    const token = readServerTokens()[serverCertFingerprint];
    return typeof token === "string" ? token : "";
  });

  ipcMain.handle("set-server-token", (event, token) => {
    if (!isServerPage(event.senderFrame?.url) || !serverCertFingerprint) return;
    const tokens = readServerTokens();
    if (typeof token === "string" && token && token.length <= 200) tokens[serverCertFingerprint] = token;
    else delete tokens[serverCertFingerprint];
    try {
      fs.writeFileSync(serverTokenFile(), JSON.stringify(tokens, null, 2), { mode: 0o600 });
    } catch {}
  });

  // 텍스트 클립보드도 비보안(http) 앱 화면에서는 Web Clipboard API가 거부될 수 있어
  // 네이티브 경로를 제공한다(초대 코드·채팅·진단 복사 공용).
  ipcMain.handle("copy-text", (event, text) => {
    try {
      clipboard.writeText(String(text || ""));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || "복사 실패" };
    }
  });

  // 이미지 클립보드 복사: 브라우저 clipboard API는 비보안(http) 컨텍스트에서 막히므로
  // 일렉트론 네이티브 clipboard로 처리한다(맥/윈도 앱에서 그림판·채팅 이미지 복사 실패 해결).
  ipcMain.handle("copy-image", (event, dataUrl) => {
    try {
      const image = nativeImage.createFromDataURL(String(dataUrl || ""));
      if (image.isEmpty()) return { ok: false, error: "빈 이미지" };
      clipboard.writeImage(image);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || "복사 실패" };
    }
  });

  ipcMain.handle("get-system-audio-source", async () => {
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 1, height: 1 },
      fetchWindowIcons: false,
    });
    const screen = sources.find((source) => source.id.startsWith("screen:")) || sources[0];
    if (!screen) return { ok: false, error: "공유할 화면 소스를 찾지 못했습니다." };
    return { ok: true, id: screen.id, name: screen.name };
  });

  ipcMain.handle("get-screen-source", async () => {
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    const screen = chooseScreenSource(sources);
    if (!screen) return { ok: false, error: "공유할 화면 소스를 찾지 못했습니다." };
    return {
      ok: true,
      id: screen.id,
      name: screen.name,
      source: getSourceDiagnostics(screen),
      diagnostics: await getScreenDiagnostics(),
    };
  });

  // 창(프로그램) 단위 화면 공유용 목록. 캡처는 렌더러가 고른 id로 getUserMedia(desktop)를 연다.
  ipcMain.handle("list-screen-windows", async () => {
    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    return sources.filter((source) => source.name).map(({ id, name }) => ({ id, name }));
  });

  ipcMain.handle("get-screen-diagnostics", async () => {
    return { ok: true, diagnostics: await getScreenDiagnostics() };
  });

  ipcMain.handle("set-screen-capture-config", (event, config = {}) => {
    screenCaptureConfig = {
      displayId: String(config.displayId || ""),
      mode: String(config.mode || ""),
    };
    return { ok: true };
  });

  ipcMain.handle("open-screen-test-window", async () => {
    const display = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint());
    const displayInfo = getDisplayDiagnostic(display);
    const width = Math.round((display.bounds?.width || 1280) * (display.scaleFactor || 1));
    const height = Math.round((display.bounds?.height || 720) * (display.scaleFactor || 1));
    screenCaptureConfig = {
      displayId: String(display.id || ""),
      mode: "minimal-screen-test",
    };
    openScreenTestWindow(display, {
      width,
      height,
      display: displayInfo,
      diagnostics: await getScreenDiagnostics(),
    });
    return { ok: true };
  });

  // 런처가 카드를 내리기 전에 먼저 부른다: 실패하면 카드가 그대로 있고 오류만 뜬다.
  ipcMain.handle("check-server", async (event, rawUrl) => {
    if (safeUrl(event.senderFrame?.url)?.protocol !== "file:") return { ok: false, error: "허용되지 않은 요청입니다." };
    const target = normalizeServerUrl(rawUrl);
    if (!target) return { ok: false, error: "서버 주소가 올바르지 않습니다." };
    return verifyServer(target);
  });

  ipcMain.handle("load-voice-url", async (event, rawUrl, look) => {
    // 서버 선택은 로컬 런처 화면만 할 수 있다(서버 페이지가 XSS 등으로 창을 다른 서버로 돌리는 것 차단).
    if (safeUrl(event.senderFrame?.url)?.protocol !== "file:") return { ok: false, error: "허용되지 않은 요청입니다." };
    const target = normalizeServerUrl(rawUrl);
    if (!target || !mainWindow) return { ok: false, error: "서버 주소가 올바르지 않습니다." };
    // 방금 check-server 로 확인한 주소면 다시 묻지 않는다(왕복 한 번 절약).
    if (target !== verifiedServerTarget) {
      const verified = await verifyServer(target);
      if (!verified.ok) return verified;
    }
    verifiedServerTarget = "";
    try {
      // 런처의 라이트/다크를 로그인 화면이 이어받도록 해시로 넘긴다(페이지가 읽고 바로 지운다).
      // 페이지가 바뀌는 사이 비는 순간도 같은 바탕색이어야 번쩍이지 않는다.
      mainWindow.setBackgroundColor(look === "light" ? "#f7f7fa" : "#16171a");
      await mainWindow.loadURL(look === "dark" || look === "light" ? `${target}#launcher=${look}` : target);
      return { ok: true };
    } catch (error) {
      // 로딩이 중간에 실패하면 런처로 되돌려 앱을 껐다 켜지 않아도 되게 한다.
      try { await mainWindow.loadFile(path.join(__dirname, "../shell/index.html")); } catch {}
      return { ok: false, error: "서버 연결에 실패했습니다. 다시 시도해 주세요." };
    }
  });

  ipcMain.handle("back-to-launcher", async () => {
    if (!mainWindow) return { ok: false };
    await mainWindow.loadFile(path.join(__dirname, "../shell/index.html"));
    return { ok: true };
  });

  ipcMain.handle("set-screen-share-active", async (event, active) => {
    if (active) startScreenSharePowerBlocker();
    else stopScreenSharePowerBlocker();
    return { ok: true };
  });

  ipcMain.handle("list-program-audio-sources", async () => {
    if (process.platform !== "win32") return { ok: false, error: "Windows에서만 사용할 수 있습니다." };
    const helperInfo = getNativeHelperInfo("AccordProcessLoopback.exe");
    if (!helperInfo.exists) return { ok: false, error: makeHelperError("프로그램별 오디오 캡처 helper가 없습니다.", helperInfo) };
    const args = ["list", "--exclude-pid", String(process.pid)];

    return new Promise((resolve) => {
      execFile(helperInfo.path, args, {
        cwd: helperInfo.cwd,
        windowsHide: true,
        timeout: 5000,
      }, (error, stdout, stderr) => {
        if (error) {
          console.error("program audio list failed", error, helperInfo);
          resolve({ ok: false, error: makeHelperError(parseHelperError(stderr) || error.message, helperInfo, error, args) });
          return;
        }

        try {
          const data = JSON.parse(stdout || "{}");
          resolve(data?.ok ? data : { ok: false, error: data?.error || "프로그램 목록을 읽지 못했습니다." });
        } catch {
          resolve({ ok: false, error: "프로그램 목록 응답을 해석하지 못했습니다." });
        }
      });
    });
  });

  ipcMain.handle("start-program-audio-capture", async (event, rawPids, options) => {
    if (process.platform !== "win32") return { ok: false, error: "Windows에서만 사용할 수 있습니다." };
    const helperInfo = getNativeHelperInfo("AccordProcessLoopback.exe");
    if (!helperInfo.exists) return { ok: false, error: makeHelperError("프로그램별 오디오 캡처 helper가 없습니다.", helperInfo) };

    // allPrograms = 전체 컴퓨터 소리 공유: pid는 헬퍼가 기본 출력 장치의 세션을 보고 계속 골라 준다(아래 watcher).
    const allPrograms = options?.allPrograms === true;
    const rawList = normalizePidList(rawPids);
    if (!allPrograms && !rawList.length) return { ok: false, error: "공유할 프로그램을 선택하세요." };

    // 캡처는 프로세스 트리 포함 모드라 부모 캡처에 직계 자식 오디오가 들어온다(손자 이하는 안 들어옴).
    // 그 자식을 또 캡처하면 같은 오디오가 중복 합산되므로(증폭/클리핑 + 콤 필터) 헬퍼가 걸러 준다.
    // Steam은 헬퍼가 steamwebhelper로 바꿔 준다(게임 소리 제외). 그래서 pid가 하나여도 헬퍼를 거친다.
    const pids = await dedupeProgramAudioPids(helperInfo, rawList);
    console.log(`program audio capture pids: raw=${rawList.join(",")} deduped=${pids.join(",")}`);

    stopProgramAudioCapture();
    // PCM을 렌더러 메인 스레드를 거치지 않고 AudioWorklet에 직결하기 위한 채널.
    // 렌더러가 바빠도(화면공유 인코딩 등) 오디오 전달이 밀리지 않는다.
    try {
      const { port1, port2 } = new MessageChannelMain();
      programAudioPort = port1;
      event.sender.postMessage("program-audio-port", { pids }, [port2]);
    } catch (error) {
      console.error("program audio port setup failed", error);
      programAudioPort = null;
    }
    try {
      for (const pid of pids) {
        startProgramAudioCaptureProcess(event.sender, helperInfo, pid);
      }
      if (allPrograms) startSystemAudioSessionWatcher(event.sender, helperInfo);
    } catch (error) {
      stopProgramAudioCapture();
      console.error("program audio capture failed", error, helperInfo);
      return { ok: false, error: makeHelperError(error.message, helperInfo, error, ["capture", "--pid", pids.join(","), "--sample-rate", "48000", "--channels", "2"]) };
    }

    return { ok: true };
  });

  ipcMain.handle("stop-program-audio-capture", () => {
    stopProgramAudioCapture();
    return { ok: true };
  });

  // 네이티브 화면 캡처(helper가 WGC로 캡처하고 GPU에서 NV12로 변환): Chromium 캡처기의 CPU 50% 스로틀(4K≈30fps)을 우회한다.
  // main은 helper 경로와 인자만 정해 준다. 실행과 프레임 읽기는 preload가 한다 — 4K 프레임을 IPC로 넘기면 복제에만 프레임당 15ms가 넘는다.
  ipcMain.handle("get-native-screen-capture", (event, options = {}) => {
    if (process.platform !== "win32") return { ok: false, error: "Windows에서만 사용할 수 있습니다." };
    const helperInfo = getNativeHelperInfo("AccordScreenCapture.exe");
    if (!helperInfo.exists) return { ok: false, error: makeHelperError("화면 캡처 helper가 없습니다.", helperInfo) };
    const hwnd = String(options.windowId || "").match(/^window:(\d+):/)?.[1];
    const number = (value) => String(Math.max(0, Math.floor(Number(value) || 0)));
    const args = [
      ...(hwnd ? ["--window", hwnd] : ["--monitor", ...getScreenCapturePoint()]),
      "--max-width", number(options.width),
      "--max-height", number(options.height),
      "--fps", number(options.fps),
    ];
    return { ok: true, path: helperInfo.path, cwd: helperInfo.cwd, args };
  });
}

function openScreenTestWindow(display, payload) {
  if (screenTestWindow && !screenTestWindow.isDestroyed()) {
    screenTestWindow.close();
  }

  screenTestWindow = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#000000",
    webPreferences: {
      backgroundThrottling: false,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  screenTestWindow.webContents.on("console-message", (event, level, message, line, sourceId) => {
    sendScreenTestLog("minimal-screen-test-console", [
      `level=${level}`,
      message,
      line ? `line=${line}` : "",
      sourceId ? `source=${sourceId}` : "",
    ].filter(Boolean).join(" "));
  });
  screenTestWindow.webContents.on("before-input-event", (event, input) => {
    if (input.key === "Escape") screenTestWindow?.close();
  });
  screenTestWindow.on("closed", () => {
    screenTestWindow = null;
    sendScreenTestLog("minimal-screen-test-closed", "window closed");
  });

  const query = {
    w: String(payload.width),
    h: String(payload.height),
    fps: "60",
    displayId: String(display.id || ""),
    electron: process.versions.electron || "",
    gpuMode: windowsGpuMode || "",
    effectiveGpuMode: getEffectiveWindowsGpuMode() || "",
    switches: JSON.stringify(commandLineSwitches.map(([name, value]) => ({ name, value }))),
    display: JSON.stringify(payload.display || {}),
    gpuSummary: JSON.stringify(payload.diagnostics?.gpuSummary || {}),
  };
  sendScreenTestLog("minimal-screen-test-open", `query=${JSON.stringify(query)}`);
  screenTestWindow.loadFile(path.join(__dirname, "screen-test.html"), { query });
}

function sendScreenTestLog(event, detail = "") {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("screen-test-log", {
      event,
      detail: String(detail || ""),
      at: new Date().toISOString(),
    });
  }
}

function chooseScreenSource(sources) {
  const screens = sources.filter((source) => source.id?.startsWith?.("screen:"));
  const targetDisplayId = String(screenCaptureConfig.displayId || getCursorDisplayId() || "");
  return screens.find((source) => source.display_id === targetDisplayId) || screens[0] || sources[0] || null;
}

function getCursorDisplayId() {
  if (!electronScreen?.getDisplayNearestPoint || !electronScreen?.getCursorScreenPoint) return "";
  const display = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint());
  return display?.id ? String(display.id) : "";
}

async function getScreenDiagnostics() {
  const gpuInfo = await getBasicGpuInfo();
  const diagnostics = {
    platform: process.platform,
    electronVersion: process.versions.electron || "",
    hardwareAcceleration: !app.commandLine.hasSwitch("disable-gpu"),
    windowsGpuMode,
    effectiveWindowsGpuMode: getEffectiveWindowsGpuMode(),
    switches: commandLineSwitches.map(([name, value]) => ({
      name,
      value,
      enabled: app.commandLine.hasSwitch(name),
    })),
    displays: getDisplayDiagnostics(),
    gpuFeatureStatus: app.getGPUFeatureStatus?.() || null,
    gpuSummary: getGpuSummary(gpuInfo),
  };

  if (gpuInfo?.error) {
    diagnostics.gpuInfoError = gpuInfo.error;
  } else {
    diagnostics.gpuInfo = {
      auxAttributes: getGpuAuxSummary(gpuInfo?.auxAttributes),
      gpuDevice: gpuInfo?.gpuDevice || [],
      machineModelName: gpuInfo?.machineModelName || "",
      machineModelVersion: gpuInfo?.machineModelVersion || "",
    };
  }

  return diagnostics;
}

async function getBasicGpuInfo() {
  try {
    return await app.getGPUInfo?.("basic");
  } catch (error) {
    return { error: error.message || String(error) };
  }
}

function getGpuSummary(gpuInfo) {
  if (!gpuInfo || gpuInfo.error) return null;
  const aux = gpuInfo.auxAttributes || {};
  const features = app.getGPUFeatureStatus?.() || {};
  return {
    glImplementationParts: aux.glImplementationParts || "",
    directComposition: Boolean(aux.overlayInfo?.directComposition),
    supportsD3dSharedImages: Boolean(aux.supportsD3dSharedImages),
    supportsDx12: Boolean(aux.supportsDx12),
    supportsVulkan: Boolean(aux.supportsVulkan),
    videoEncode: features.video_encode || "",
    gpuCompositing: features.gpu_compositing || "",
    directRenderingDisplayCompositor: features.direct_rendering_display_compositor || "",
    rasterization: features.rasterization || "",
  };
}

function getGpuAuxSummary(aux = {}) {
  return {
    glImplementationParts: aux.glImplementationParts || "",
    directComposition: Boolean(aux.overlayInfo?.directComposition),
    supportsD3dSharedImages: Boolean(aux.supportsD3dSharedImages),
    supportsDx12: Boolean(aux.supportsDx12),
    supportsVulkan: Boolean(aux.supportsVulkan),
    inProcessGpu: Boolean(aux.inProcessGpu),
    passthroughCmdDecoder: Boolean(aux.passthroughCmdDecoder),
  };
}

function getDisplayBySource(source) {
  const sourceDisplayId = String(source?.display_id || "");
  if (!sourceDisplayId || !electronScreen?.getAllDisplays) return null;
  return electronScreen.getAllDisplays().find((display) => String(display.id) === sourceDisplayId) || null;
}

function getSourceDisplayDiagnostics(source) {
  const display = getDisplayBySource(source);
  if (!display) return null;
  return getDisplayDiagnostic(display);
}

function getDisplayDiagnostic(display) {
  const physicalEstimate = display.size && display.scaleFactor
    ? {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    }
    : null;
  return {
    id: display.id,
    label: display.label || "",
    scaleFactor: display.scaleFactor,
    rotation: display.rotation,
    touchSupport: display.touchSupport,
    colorDepth: display.colorDepth,
    depthPerComponent: display.depthPerComponent,
    bounds: display.bounds,
    workArea: display.workArea,
    size: display.size,
    physicalEstimate,
    workAreaSize: display.workAreaSize,
    internal: Boolean(display.internal),
  };
}

function getSourceDiagnostics(source) {
  const thumbnailSize = source.thumbnail?.getSize?.() || null;
  return {
    id: source.id,
    name: source.name,
    displayId: source.display_id || "",
    thumbnailSize,
    display: getSourceDisplayDiagnostics(source),
  };
}

function getDisplayDiagnostics() {
  if (!electronScreen?.getAllDisplays) return [];
  return electronScreen.getAllDisplays().map(getDisplayDiagnostic);
}

function dedupeProgramAudioPids(helperInfo, pids) {
  if (!pids.length) return Promise.resolve(pids);
  return new Promise((resolve) => {
    execFile(helperInfo.path, ["dedupe", "--pids", pids.join(",")], {
      cwd: helperInfo.cwd,
      windowsHide: true,
      timeout: 5000,
    }, (error, stdout) => {
      if (error) {
        console.error("program audio dedupe failed", error);
        resolve(pids);
        return;
      }
      try {
        const data = JSON.parse(stdout || "{}");
        const deduped = Array.isArray(data?.pids)
          ? data.pids.map(Number).filter((pid) => Number.isInteger(pid) && pid > 0)
          : [];
        resolve(deduped.length ? deduped : pids);
      } catch {
        resolve(pids);
      }
    });
  });
}

function getNativeHelperInfo(exe) {
  const relative = path.join("electron", "bin", exe);
  const candidates = app.isPackaged
    ? [
      path.join(process.resourcesPath, "app.asar.unpacked", relative),
      path.join(process.resourcesPath, relative),
    ]
    : [
      path.join(__dirname, "bin", exe),
      path.join(__dirname, "..", relative),
    ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  const helperPath = found || candidates[0];
  return {
    path: helperPath,
    cwd: path.dirname(helperPath),
    exists: Boolean(found),
    packaged: app.isPackaged,
    candidates,
  };
}

function normalizePidList(rawPids) {
  if (!Array.isArray(rawPids)) return [];
  const pids = [];
  for (const value of rawPids) {
    const pid = Number(value);
    if (!Number.isInteger(pid) || pid <= 0 || pids.includes(pid)) continue;
    pids.push(pid);
  }
  return pids.slice(0, 12);
}

function startProgramAudioCaptureProcess(webContents, helperInfo, pid) {
  const args = [
    "capture",
    "--pid",
    String(pid),
    "--sample-rate",
    "48000",
    "--channels",
    "2",
  ];
  const child = spawn(helperInfo.path, args, {
    cwd: helperInfo.cwd,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  programAudioCapture.set(pid, child);

  child.stdout.on("data", (chunk) => {
    if (webContents.isDestroyed()) return;
    if (programAudioPort) {
      try {
        programAudioPort.postMessage({ pid, data: chunk });
        return;
      } catch {
        programAudioPort = null;
      }
    }
    const data = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
    webContents.send("program-audio-data", { pid, data });
  });

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
    if (stderr.length > 4000) stderr = stderr.slice(-4000);
  });

  child.on("error", (error) => {
    programAudioCapture.delete(pid);
    console.error("program audio helper spawn failed", error, helperInfo);
    if (!webContents.isDestroyed()) {
      webContents.send("program-audio-stopped", { pid, error: makeHelperError(error.message, helperInfo, error, args) });
    }
  });

  child.on("close", (code) => {
    // 우리가 끈(stopProgramAudioCapture·세션 동기화) 옛 프로세스의 늦은 close가, 같은 pid로 새로 시작한 캡처를 끄지 않게 한다.
    if (programAudioCapture.get(pid) !== child) return;
    programAudioCapture.delete(pid);
    if (!webContents.isDestroyed()) {
      webContents.send("program-audio-stopped", { pid, code, error: parseHelperError(stderr) });
    }
  });
}

function makeHelperError(message, helperInfo, error = null, args = []) {
  const parts = [
    message || "프로그램별 오디오 helper 실행에 실패했습니다.",
    `helper=${helperInfo.path}`,
    `cwd=${helperInfo.cwd}`,
    `exists=${helperInfo.exists ? "1" : "0"}`,
    `platform=${process.platform}`,
    `packaged=${helperInfo.packaged ? "1" : "0"}`,
  ];
  if (args.length) parts.push(`args=${args.join(" ")}`);
  if (error?.code) parts.push(`code=${error.code}`);
  if (error?.errno) parts.push(`errno=${error.errno}`);
  if (error?.syscall) parts.push(`syscall=${error.syscall}`);
  if (error?.stack) parts.push(`stack=${String(error.stack).replace(/\s+/g, " ").slice(0, 800)}`);
  return parts.join(" / ");
}

// 전체 컴퓨터 소리 공유: 헬퍼가 2초마다 보내는 "기본 출력 장치에서 소리 내는 프로그램" pid 목록에 맞춰, 새 프로그램엔
// 캡처를 붙이고 사라진 프로그램은 뗀다. 나머지 캡처는 끊김 없이 그대로 둔다.
function startSystemAudioSessionWatcher(webContents, helperInfo) {
  const watcher = spawn(helperInfo.path, ["watch-sessions", "--exclude-pid", String(process.pid)], {
    cwd: helperInfo.cwd,
    windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  systemAudioSessionWatcher = watcher;
  watcher.on("error", (error) => console.error("system audio session watcher failed", error, helperInfo));

  let buffered = "";
  watcher.stdout.on("data", (chunk) => {
    const lines = (buffered + chunk.toString("utf8")).split("\n");
    buffered = lines.pop();
    if (!lines.length || systemAudioSessionWatcher !== watcher || webContents.isDestroyed()) return;
    let pids;
    try {
      pids = JSON.parse(lines.at(-1)).pids;
    } catch {
      return;
    }
    if (!Array.isArray(pids)) return;
    for (const [pid, child] of programAudioCapture) {
      if (pids.includes(pid)) continue;
      programAudioCapture.delete(pid); // close 가드가 '꺼짐' 통지를 막는다
      child.kill();
    }
    for (const pid of pids) {
      if (!programAudioCapture.has(pid)) startProgramAudioCaptureProcess(webContents, helperInfo, pid);
    }
  });
}

function stopProgramAudioCapture() {
  systemAudioSessionWatcher?.kill();
  systemAudioSessionWatcher = null;
  for (const child of programAudioCapture.values()) {
    if (!child.killed) child.kill();
  }
  programAudioCapture.clear();
  programAudioPort?.close?.();
  programAudioPort = null;
}

// 공유할 모니터(설정값, 없으면 커서가 있는 모니터)의 가운데 점을 물리 픽셀로 준다. helper가 이 점으로 모니터를 고른다.
function getScreenCapturePoint() {
  const targetId = String(screenCaptureConfig.displayId || getCursorDisplayId() || "");
  const display = electronScreen.getAllDisplays().find((item) => String(item.id) === targetId) || electronScreen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const point = electronScreen.dipToScreenPoint({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) });
  return [String(Math.round(point.x)), String(Math.round(point.y))];
}

function parseHelperError(stderr) {
  const text = String(stderr || "").trim();
  if (!text) return "";
  const line = text.split(/\r?\n/).find((item) => item.trim().startsWith("{")) || text;
  try {
    const parsed = JSON.parse(line);
    return parsed?.error || text;
  } catch {
    return text;
  }
}

function normalizeServerUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "/");
  } catch {
    return "";
  }
}

let verifiedServerTarget = "";
// 서버 주소를 이 창의 서버로 정하고(인증서 핀 포함) Accord 서버가 맞는지 확인한다.
async function verifyServer(target) {
  verifiedServerTarget = "";
  serverOrigin = new URL(target).origin;
  serverHost = new URL(target).hostname;
  serverCertFingerprint = "";
  // 인증서 판정은 네트워크 서비스에 캐시된다. 런처가 서버를 고르기 전에 이 호스트를 거부한 결과(버전 조회 등)가
  // 남아 있으면 첫 접속이 막히므로, 검증 함수를 다시 등록해 캐시를 비운다.
  setupCertificates();
  const result = await checkServerReachable(target);
  if (!result.ok) return result;
  // 방금 확인 요청이 통과한 인증서. 페이지를 띄우기 전에 한 번만 읽어, 페이지가 뒤에 일으킨 연결로는 바뀌지 않게 한다.
  if (target.startsWith("https:")) serverCertFingerprint = readCertPins()[serverHost] || "";
  verifiedServerTarget = target;
  return result;
}

// /health 가 Accord 서버의 응답({ ok: true, version })이어야 통과. 아무 웹사이트(404 페이지 등)는 막는다.
function checkServerReachable(target) {
  const DOWN = { ok: false, error: "서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요." };
  const NOT_ACCORD = { ok: false, error: "Accord 서버가 아닙니다. 주소를 확인해 주세요." };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const healthUrl = `${String(target).replace(/\/$/, "")}/health`;
    try {
      const request = net.request({ method: "GET", url: healthUrl });
      const timer = setTimeout(() => {
        try { request.abort(); } catch {}
        finish(DOWN);
      }, 4000);
      request.on("response", (response) => {
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
          if (body.length > 4096) { clearTimeout(timer); finish(NOT_ACCORD); try { request.abort(); } catch {} }
        });
        response.on("end", () => {
          clearTimeout(timer);
          let data = null;
          try { data = JSON.parse(body); } catch {}
          finish(response.statusCode === 200 && data?.ok === true && typeof data.version === "string" ? { ok: true } : NOT_ACCORD);
        });
        response.on("error", () => { clearTimeout(timer); finish(DOWN); });
      });
      request.on("error", () => {
        clearTimeout(timer);
        finish(DOWN);
      });
      request.end();
    } catch {
      finish(DOWN);
    }
  });
}

function safeUrl(rawUrl) {
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

// 지금 접속한 서버의 페이지인지(로컬 런처 화면 제외).
function isServerPage(rawUrl) {
  return Boolean(serverOrigin) && safeUrl(rawUrl)?.origin === serverOrigin;
}

// 권한(마이크·화면)을 줄 페이지인지: 앱에 들어 있는 로컬 화면(런처·화면 테스트) 또는
// 지금 접속한 서버(런처에서 사용자가 고른 주소)의 페이지만. 원격 페이지는 file:// 로 이동할 수 없다.
function isTrustedPage(rawUrl) {
  const url = safeUrl(rawUrl);
  if (url?.protocol === "file:") return true;
  return Boolean(serverOrigin) && url?.origin === serverOrigin;
}
