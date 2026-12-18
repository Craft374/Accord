const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const syntaxTargets = [
  "server.js",
  "build-info.js",
  "scripts/electron-builder.js",
  "electron/main.js",
  "electron/preload.js",
  "shell/launcher.js",
  "public/app.js",
  "client/memo-editor.js",
  "public/noise-gate-worklet.js",
  "public/program-audio-worklet.js",
  "scripts/generate-icons.js",
  "scripts/start-https.js",
  "scripts/build-windows-helper.js",
  "scripts/prune-dist.js",
  "scripts/accord-server.js",
  "server-app/core.js",
  "server-app/main.js",
  "server-app/preload.js",
  "server-app/renderer.js",
  "scripts/check-split.js",
  "scripts/smoke-server.js",
  "data-store.js",
  ...fs.readdirSync("public/app").filter((f) => f.endsWith(".js")).map((f) => `public/app/${f}`),
  ...["server", "store"].filter((dir) => fs.existsSync(dir)).flatMap((dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => `${dir}/${f}`)),
];

let failed = false;

for (const target of syntaxTargets) {
  const result = spawnSync(process.execPath, ["--check", target], { encoding: "utf8" });
  if (result.status !== 0) {
    failed = true;
    process.stderr.write(result.stderr || result.stdout);
  } else {
    console.log(`check syntax: ${target}`);
  }
}

// 클라이언트는 app.js(핵심) + public/app/*.js(기능)로 나뉘어 있다.
const app = ["public/app.js", ...fs.readdirSync("public/app").filter((f) => f.endsWith(".js")).sort().map((f) => `public/app/${f}`)].map((f) => fs.readFileSync(f, "utf8")).join("\n");
const memoEditor = fs.readFileSync("client/memo-editor.js", "utf8");
const html = fs.readFileSync("public/index.html", "utf8");
// 스타일은 styles.css + public/css/NN-*.css 로 나뉘어 있다(번호 순이 <link> 순서).
const css = ["public/styles.css", ...fs.readdirSync("public/css").filter((f) => f.endsWith(".css")).sort().map((f) => `public/css/${f}`)].map((f) => fs.readFileSync(f, "utf8")).join("");
const worklet = fs.readFileSync("public/noise-gate-worklet.js", "utf8");
const main = fs.readFileSync("electron/main.js", "utf8");
const preload = fs.readFileSync("electron/preload.js", "utf8");
// 서버는 server.js + server/*.js, 저장소는 data-store.js + store/*.js 로 나뉜다. 이어 붙여 검사한다.
const joinFiles = (root, dir) => [root, ...(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort().map((f) => `${dir}/${f}`) : [])].map((f) => fs.readFileSync(f, "utf8")).join("\n");
const server = joinFiles("server.js", "server");
const dataStore = joinFiles("data-store.js", "store");
// 앞뒤 두 부분이 한 함수에 있어야 하는 단언은 이어 붙인 app 대신 그 파일만 본다(파일 경계를 넘어 맞지 않게).
const appFile = (name) => fs.readFileSync(`public/app/${name}.js`, "utf8");
const programWorklet = fs.readFileSync("public/program-audio-worklet.js", "utf8");
const helperSource = fs.readFileSync("native/windows-process-loopback/Program.cs", "utf8");
const serverEnvExample = fs.readFileSync("server.env.example", "utf8");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const launcherJs = fs.readFileSync("shell/launcher.js", "utf8");
const launcherHtml = fs.readFileSync("shell/index.html", "utf8");
const launcherCss = fs.readFileSync("shell/styles.css", "utf8");
const pruneDist = fs.readFileSync("scripts/prune-dist.js", "utf8");
const startHttps = fs.readFileSync("scripts/start-https.js", "utf8");
const hostCore = fs.readFileSync("server-app/core.js", "utf8");
const serverAppMain = fs.readFileSync("server-app/main.js", "utf8");
const buildWindowsBat = fs.readFileSync("scripts/win/build-windows.bat", "utf8");
const buildWindowsCommand = fs.readFileSync("scripts/win/build-windows.command", "utf8");
const buildMacCommand = fs.readFileSync("scripts/mac/build-mac.command", "utf8");
const startServerMacCommand = fs.readFileSync("start-server-mac.command", "utf8");
const startMacServer = fs.readFileSync("scripts/mac/start-mac-server.sh", "utf8");
const requiredLaunchers = [
  "scripts/win/build-windows.bat",
  "scripts/win/build-windows.command",
  "scripts/mac/build-mac.command",
  "scripts/mac/build-server-mac.command",
  "scripts/win/build-server-windows.bat",
  "start-server-mac.command",
  "start-server-cloudflare.command",
  "start-server-win.bat",
];
const commandBatFiles = listCommandBatFiles(".");
const iconSvg = fs.readFileSync("assets/icon.svg", "utf8");
const iconPolygonCount = (iconSvg.match(/<polygon\b/g) || []).length;
const bleedSuppressorFunction = app.match(/function shouldUseSystemBleedSuppressor\(\) \{[\s\S]*?\n\}/)?.[0] || "";
const systemAudioDisplayFunction = app.match(/async function getSystemAudioDisplayStream\(\) \{[\s\S]*?\n\}/)?.[0] || "";

function listCommandBatFiles(root) {
  const skipDirs = new Set([".git", ".cert", "dist", "node_modules"]);
  const files = [];
  walk(root);
  return files.sort();

  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      if (skipDirs.has(name)) continue;
      const fullPath = path.join(dir, name);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!/\.(bat|command)$/i.test(name)) continue;
      files.push(path.relative(root, fullPath).replace(/\\/g, "/"));
    }
  }
}

const checks = [
  [app.includes("echoCancellation"), "echo cancellation constraint exists"],
  [app.includes("noiseSuppression"), "noise suppression constraint exists"],
  [html.includes("noiseGateInput") && app.includes("getNoiseGateStrength"), "noise cut strength control exists"],
  [app.includes("autoGainControl"), "auto gain constraint exists"],
  [app.includes("getLegacyWebRtcProcessingConstraints") && app.includes("googNoiseSuppression"), "chromium webrtc processing hints exist"],
  [app.includes("googEchoCancellation") === false, "legacy echo cancellation constraints are removed"],
  [app.includes("getAudioProcessingAdvancedConstraints"), "advanced audio processing constraint helper exists"],
  [app.includes("trackInfo") && app.includes("streamId") && app.includes("role"), "track role signaling exists"],
  [app.includes("scheduleMicRestart") && app.includes("startHealthTimer"), "mic recovery monitor exists"],
  [app.includes("jitterBufferTarget") || app.includes("playoutDelayHint"), "low latency receiver hint exists"],
  [app.includes("selectSafeInputDevice") && app.includes("isVirtualAudioDeviceLabel"), "mac virtual input guard exists"],
  [app.includes("findSafeInputOption") && app.includes("isLikelyMicrophoneLabel"), "mac default input safe selection exists"],
  [app.includes("voiceChatInputDeviceId") && app.includes("voiceChatOutputDeviceId"), "device selection persistence exists"],
  [app.includes("voiceChatSystemInputDeviceId") && html.includes("systemInputDeviceSelect"), "mac system input device selection exists"],
  [app.includes("startVirtualSystemAudioShare") && app.includes("getSystemInputConstraints"), "mac virtual system audio capture exists"],
  [app.includes("selectSafeOutputDeviceForSystemShare") && app.includes("findSafeOutputOption"), "mac echo-safe output selection exists"],
  [app.includes("supportsOutputSinkSelection") && app.includes("outputSink"), "output sink support is tracked"],
  [app.includes("출력 미지원") && app.includes("출력 실패"), "output sink failure status exists"],
  [app.includes("ensureDeviceLabels") && app.includes("getUserMedia({ video: false, audio: true })"), "device label priming exists"],
  [app.includes("checkSenderFlow") && app.includes("senderHealth"), "stalled mic sender recovery exists"],
  [app.includes("checkLocalMicSendLevel") && app.includes("micSendSilentStrikes"), "silent processed mic send recovery exists"],
  [app.includes("mediaStatus") && app.includes("repairRequest"), "remote missing media repair signaling exists"],
  [app.includes("checkRemoteMediaExpectation") && app.includes("requestRemoteRepair"), "remote missing track monitor exists"],
  [app.includes("selectSafeOutputDeviceForEchoGuard"), "mac echo guard output selection exists"],
  [app.includes("assertSafeMacAudioRouting") && app.includes("getMacAudioRoutingIssue"), "mac unsafe routing is blocked before capture"],
  [/function shouldMutePlaybackForEchoGuard\(\) \{\s*return false;\s*\}/.test(app), "echo suspicion playback muting is disabled"],
  [app.includes("runEchoLeakProbe") && app.includes("measureAnalyserRms"), "audio diagnostics measures echo leak"],
  [app.includes("에코 누수") && app.includes("echoProbe"), "echo leak status is tracked"],
  [/function updateLiveEchoGuard\(\) \{\s*return;\s*\}/.test(app), "live echo suspicion guard is disabled"],
  [app.includes("sendMicLevel") && app.includes("rawMicMeterStop"), "raw and send mic levels are tracked separately"],
  [app.includes("stopMicMeters") && app.includes("stopMicOnly()"), "mic meter cleanup exists"],
  [app.includes("startPlaybackLevelProbe") && app.includes("getMaxRemotePlaybackLevel"), "remote playback level is measured"],
  [app.includes("startSystemShareMeter") && app.includes("systemLevel"), "local system share level is measured"],
  [/function shouldUseSystemBleedSuppressor\(\) \{\s*return false;\s*\}/.test(app), "system bleed suppressor is disabled"],
  [/function isMicSendProtected\(\) \{\s*return false;\s*\}/.test(app), "echo suspicion mic protection is disabled"],
  [app.includes("hasRemoteSilentMismatch") && app.includes("remoteSilent"), "remote live-but-silent mic monitor exists"],
  [html.includes("repairAudioButton") && app.includes("async function repairAudio"), "manual audio repair exists"],
  [app.includes("!peer.senders.mic || !peer.localStreams.mic"), "missing mic stream mapping is repaired"],
  [app.includes("!peer.senders.system || !peer.localStreams.system"), "missing system stream mapping is repaired"],
  [app.includes("enforceMicProcessingConstraints") && app.includes("applyConstraints"), "runtime mic processing enforcement exists"],
  [app.includes("createAudioWorkletNoiseGateNode") && app.includes("audioWorklet.addModule"), "audio worklet noise gate exists"],
  [worklet.includes("registerProcessor") && worklet.includes("voice-noise-gate"), "noise gate worklet registers processor"],
  [app.includes("createScriptNoiseGateNode") && app.includes("createScriptProcessor"), "fallback noise gate exists"],
  [app.includes("createDynamicsCompressor") && app.includes("getLocalProcessingText"), "fallback voice compressor status exists"],
  [app.includes("getProcessingHintText") && app.includes("Chromium"), "processing hint status exists"],
  [app.includes("testAudioSettings") && html.includes("testAudioButton"), "audio diagnostics button exists"],
  [html.includes("versionLabel") && app.includes("state.config.version"), "server version label exists"],
  [html.includes("chatMentionMenu") && app.includes("updateChatMentionMenu") && server.includes("cleanChatMentions"), "chat mentions include autocomplete and validated delivery metadata"],
  [app.includes("roomGroupModal") && app.includes("channel:reorder-room-layout") && server.includes("channel:reorder-room-layout") && dataStore.includes("function reorderRoomLayout"), "nested room layout changes are persisted atomically"],
  [app.includes("function normalizedRoomLayout") && dataStore.includes("function legacyRoomLayout") && dataStore.includes("roomLayout"), "legacy flat room groups migrate to the recursive layout"],
  [app.includes("function buildRoomTree") && app.includes("room-tree-children") && app.includes("countLayoutRooms"), "rooms and nested groups share one recursive sibling order"],
  [app.includes("serializeRoomTreeContainer") && app.includes("ensureRoomTreeDropIndicator") && app.includes('window.addEventListener("pointermove"') && app.includes('window.addEventListener("mouseup"') && !app.includes('addEventListener("dragstart"'), "room tree drag uses deterministic pointer events and one stable indicator"],
  [app.includes("canDropRoomTreeIn") && app.includes("drag.source?.contains(container)") && dataStore.includes("ROOM_LAYOUT_MAX_DEPTH"), "room groups cannot be moved into themselves or their descendants"],
  [!app.includes("ratio >= 0.25") && !app.includes("expandRoomGroupForDrop") && app.includes('classList.add("drop-into")') && css.includes(".room-group.drop-into") && !css.includes(".room-tree-drag-active .room-group"), "anywhere on a group heading drops into that group, the whole target group is highlighted, and drag start never reshapes the list"],
  [app.includes("if (state.roomDragHeld) { state.roomRenderPending = true; return; }") && app.includes("updateRoomDragGhost"), "room list re-render waits for an active drag to finish and the drag shows its target label"],
  [html.includes("roomModalParent") && app.includes("parentGroupId") && app.includes("fillRoomParentSelect"), "new rooms and groups can be created at a selected tree location"],
  [css.includes(".room-tree-empty") && css.includes(".room-tree-root") && !css.includes(".room-root.empty-root"), "the root drop target stays in normal flow without covering a group heading"],
  [css.includes(".room-group-head:hover .room-group-count") && css.includes("position: absolute"), "room group actions only shift the count on hover"],
  [app.includes('OT.transformCursor(selection.anchor, r, "left")'), "remote memo ops never push my own cursor (Enter must not drag the other person)"],
  [app.includes("OT.fromChanges(changes)") && !memoEditor.includes("renumberLists"), "memo ops come from real CodeMirror changes, and list numbers are not rewritten on every edit"],
  [memoEditor.includes("remoteCaretLayer") && !memoEditor.includes("RemoteCursorWidget"), "remote carets stay out of text flow (inline widgets make text wobble)"],
  [app.includes("m.inflight !== null || m.buffer.length") && app.includes("rev: m.serverRev, pos:"), "memo cursor waits for its own ops and carries rev"],
  [server.includes("commitMemoOp") && server.includes("normalizeMemoNewlines"), "server moves stored memo cursors with ops and strips CR"],
  [server.includes("MEMO_MAX_OPEN") && app.includes("openMemoSplit"), "memo split view opens two notes per connection"],
  [dataStore.includes('"manageRooms"') && server.includes("roomManageAction") && app.includes('"manageRooms"'), "manageRooms permission gates room and group management"],
  [dataStore.includes('"table"') && server.includes("handleTableMessage") && app.includes("openTableRoom") && fs.existsSync("public/table-pdf.worker.js"), "table room is wired end to end"],
  [app.includes("m.pane.controller.wrapSelection") && memoEditor.includes("EditorSelection.range"), "memo color insertion uses undo-aware editing"],
  [app.includes("colors.push({ color, inner })") && app.includes("inlineMarkdown(entry.inner.replace("), "memo color markup preserves nested markdown"],
  [app.includes("unwrapMemoBlockColor") && app.includes("guard < 32") && app.includes("memoBlockStyle(it.color"), "memo block colors preserve list markers and nested colors"],
  [main.includes('ipcMain.handle("get-server-token"') && preload.includes('ipcRenderer.invoke("set-server-token"') && app.includes("rememberServerToken(message.token)") && main.includes("readServerTokens()[serverCertFingerprint]"), "desktop remembers login per server certificate across addresses"],
  [main.includes('ipcMain.handle("copy-text"') && preload.includes('ipcRenderer.invoke("copy-text"') && app.includes("writeTextToClipboard(code)"), "invite code copy uses desktop clipboard fallback"],
  [css.includes(".rolemgr-list") && css.includes("flex: 1; min-height: 0; overflow-y: auto"), "role creation row stays below the flexible role list"],
  [
    // 클라 버전은 단일 정수. package.json 은 semver("N.0.0")이고 그 major 가 CLIENT_VERSION 과 같아야 한다.
    // 버전 줄은 루트 파일에 있어야 한다: build-info.js·server-app/main.js 가 public/app.js·server.js 만 읽는다.
    fs.readFileSync("public/app.js", "utf8").includes(`const CLIENT_VERSION = "${String(parseInt(pkg.version, 10))}"`),
    `client version constant matches package.json major (${String(parseInt(pkg.version, 10))})`,
  ],
  [
    /const VERSION = "\d+\.\d+\.\d+"/.test(fs.readFileSync("server.js", "utf8")) && preload.includes("appVersion"),
    "server version and client app version are tracked separately",
  ],
  [
    launcherJs.includes("launcherClientVersion") && launcherHtml.includes("launcher-version"),
    "launcher shows client version at bottom left",
  ],
  [html.includes("statProcessing") && html.includes("statInput"), "processing status view exists"],
  [app.includes("/ 출력") && app.includes("outputName"), "quality panel shows output device"],
  [html.includes("statSetup") && app.includes("getSetupStatusText"), "setup risk status view exists"],
  [html.includes("statSecurity") && app.includes("updateSecurityStatus"), "secure context status view exists"],
  [server.includes("secure: Boolean(tlsOptions)") && server.includes("protocol:"), "server exposes TLS status"],
  [!server.includes("openssl\", [") && server.includes('crypto.sign("sha256", tbs, privateKey)'), "self-signed cert is generated in pure Node (works on Windows without openssl)"],
  [server.includes('process.on("SIGTERM", () => shutdown())') && /function shutdown\(code = 0\)[\s\S]*?flushMemoPersist[\s\S]*?flushDrawPersist[\s\S]*?store\.saveTable[\s\S]*?process\.exit\(code\)/.test(server), "server flushes debounced saves before exiting"],
  [server.includes('process.on("disconnect", shutdown)') && server.includes("function handleHostRequest") && server.includes("return user && !user.isAdmin ? user : null"), "host IPC never touches admin accounts"],
  [server.includes('process.env.ALLOW_SIGNUP !== "0"') && server.includes("if (!ALLOW_SIGNUP)"), "server can close signups"],
  [dataStore.includes("process.env.ACCORD_DATA_DIR") && /function listHostUsers\(\) \{[\s\S]*?\}\)\);/.exec(dataStore)?.[0].match(/lastIp|connLog|email|passwordHash/) === null, "data dir is overridable and host user list leaves out IP/logs/email"],
  [hostCore.includes("windowsHide: true") && hostCore.includes("host:shutdown") && serverAppMain.includes("utilityProcess.fork("), "server host launches server.js without console/busy cursor and stops it gracefully"],
  [server.includes('process.env.ACCORD_HOST === "1"') && hostCore.includes('ACCORD_HOST: "1"'), "host IPC opens only when launched by server-app/core.js"],
  [hostCore.includes('link: { HOST: "127.0.0.1", ACCORD_TUNNEL: "1" }') && hostCore.includes('campus: { ACCORD_INSECURE_LINK_PREVIEW: "1" }') && !hostCore.includes("NODE_TLS_REJECT_UNAUTHORIZED")
    && !fs.readFileSync("start-server-dorm.command", "utf8").includes("NODE_TLS_REJECT_UNAUTHORIZED=0") && server.includes("rejectUnauthorized: !LINK_PREVIEW_INSECURE") && hostCore.includes("(?!api\\.)"), "server host offers basic/link(Cloudflare)/campus modes and ignores cloudflared's API host"],
  [server.includes('process.env.ACCORD_TUNNEL === "1"') && server.includes('req.headers["cf-connecting-ip"]'), "link mode uses the visitor IP from Cloudflare for per-IP limits"],
  [dataStore.includes("lockDataDir();") && dataStore.includes('"server.lock"') && serverAppMain.includes("chooseDataDir"), "one data folder can be used by only one server; the app can point at an existing server-data"],
  [serverAppMain.includes('app.setPath("userData"') && serverAppMain.indexOf('app.setPath("userData"') < serverAppMain.indexOf("requestSingleInstanceLock") && serverAppMain.includes("win.hide()"), "server app keeps its own data/lock and hides instead of quitting while running"],
  [pkg.scripts["server:https"] && startHttps.includes("VOICE_CHAT_REQUIRE_HTTPS") && startHttps.includes("getLanIp"), "https server script uses secure LAN mode"],
  [requiredLaunchers.every((file) => fs.existsSync(file)), "required bat and command launchers exist"],
  [
    commandBatFiles.every((file) => requiredLaunchers.includes(file) || file === "start-server-dorm.command" || file === "android/gradlew.bat"),
    "only required launchers, the optional local dorm launcher and the android gradle wrapper remain",
  ],
  [(() => {
    if (process.platform !== "darwin") return true;
    const launcher = "start-server-cloudflare.command";
    const syntax = spawnSync("zsh", ["-n", launcher], { encoding: "utf8" });
    const invalidPort = spawnSync("zsh", [launcher], {
      encoding: "utf8", env: { ...process.env, PORT: "65536" }, timeout: 5000,
    });
    return syntax.status === 0 && invalidPort.status === 1 && invalidPort.stdout.includes("PORT는");
  })(), "cloudflare launcher syntax and invalid port rejection (macOS runtime)"],
  [buildWindowsBat.includes("npm run build:win") && buildWindowsBat.includes("Accord Windows x64 Setup.exe"), "windows bat builds windows artifact"],
  [buildWindowsCommand.includes("npm run build:win") && buildWindowsCommand.includes("Accord Windows x64 Setup.exe"), "mac command builds windows artifact"],
  [buildMacCommand.includes("npm run build:mac") && buildMacCommand.includes("Accord Mac arm64.zip"), "mac command builds mac artifact"],
  [startServerMacCommand.includes("./scripts/mac/start-mac-server.sh") && startMacServer.includes("setup-turn-mac.sh") && startMacServer.includes("scripts/start-https.js"), "mac server command starts TURN and HTTPS"],
  [app.includes("ensureSecureAudioContext") && app.includes("window.isSecureContext"), "secure audio context guard exists"],
  [html.includes("statBuffer") && html.includes("statConcealment") && html.includes("statHealth"), "expanded audio quality stats exist"],
  [app.includes("getQualityHealthText") && app.includes("getRemoteRepairStatusText"), "quality health includes recovery diagnostics"],
  [app.includes("previousCounters") && app.includes("getCounterAverageDelta"), "recent quality counter deltas exist"],
  [app.includes("ignoreSystemEndedUntil") && app.includes("ignoreMicEndedUntil"), "intentional track stop guards exist"],
  [app.includes("remoteStreamTracks") && app.includes("acceptedRemoteRoles"), "late track role reassignment exists"],
  [app.includes("waitForStableSignaling") && app.includes("signalingstatechange"), "renegotiation waits for stable signaling"],
  [app.includes("offerChain") && app.includes("makeOfferNow"), "peer offer queue exists"],
  [app.includes("networkPriority") && app.includes("maxptime = dom.lowLatencyToggle.checked ? 10 : 30"), "low latency opus tuning exists"],
  [app.includes("handleLatencySample") && app.includes("nudgePlaybackLatency"), "high latency correction exists"],
  [app.includes("bufferMs > 30") && app.includes("playbackRate = rate"), "more aggressive latency nudge exists"],
  [app.includes("voiceIsolation") || app.includes("getSupportedConstraints"), "supported constraint probing exists"],
  [html.includes("remoteMicVolumeInput") && html.includes("remoteSystemVolumeInput"), "remote volume controls exist"],
  [app.includes("makePlaybackPipeline") && app.includes("outputLevel"), "remote volume boost uses stable playback pipeline"],
  [!app.includes("selectSeparatedWindowsOutputForSystemShare"), "windows system share no longer force-switches the output device"],
  [!html.includes("loopbackEchoReductionToggle") && !app.includes("systemEchoFilter"), "unused windows headset echo reducer stays removed"],
  [helperSource.includes("VAD\\\\Process_Loopback") && helperSource.includes("IncludeTargetProcessTree"), "windows native process loopback helper uses include target process tree"],
  [/WriteDedupedPids[\s\S]{0,400}KeepCaptureRoots\(ReplaceSteamWithWebHelper\(pids\)\)/.test(helperSource) && helperSource.includes('GetProcessesByName("steamwebhelper")') && main.includes("if (!pids.length) return Promise.resolve(pids);") && helperSource.includes("FormatPidsJson(KeepCaptureRoots(candidates))") && !/WriteDedupedPids[\s\S]{0,400}GetProcessTreePids/.test(helperSource), "windows loopback dedupe folds only direct children into a captured parent, and selecting Steam captures only steamwebhelper (not games)"],
  [main.includes("start-program-audio-capture") && preload.includes("startProgramAudioCapture"), "electron exposes native program audio capture IPC"],
  [app.includes("startProgramSystemAudioShare") && app.includes("getProgramSystemAudioStream"), "renderer can create program-only system audio track"],
  [app.includes("  if (state.programAudioProcess) stopProgramAudioProcess().catch(() => {});") && app.includes("else if (pids.length) await desktop.startProgramAudioCapture(pids);"), "leaving a room stops program capture; program share can start with nothing selected"],
  [/const path = String\(source\.path \|\| ""\)/.test(app) && fs.readFileSync("native/windows-process-loopback/Program.cs", "utf8").includes('"name:" + item.Name + "|" + (item.Path ?? "")'), "same-name programs installed in different folders stay separate"],
  [programWorklet.includes("registerProcessor") && programWorklet.includes("voice-program-audio"), "program audio worklet registers processor"],
  [/event\.data !== "accordAndroid" \|\| event\.source \|\| !event\.ports\?\.\[0\]/.test(app) && app.includes("androidControlPort.onmessage = handleAndroidControlMessage"), "android app control port is accepted only from native (no source)"],
  [app.includes('sendAndroidControl({ type: "download", url: href, name })') && app.includes('sendAndroidControl({ type: "save", dataUrl, name })') && app.includes('closest?.("a[download]")'), "android app routes a[download] clicks to native download/save"],
  [app.includes('requestAndroidCapture("sound", { type: "soundStart" })') && app.includes("isAndroidApp() ? startAndroidSoundShare(options)") && /function isDirectSystemAudioSupported\(\) \{[^}]*isAndroidApp\(\)/.test(app), "android app sound share starts via native soundStart"],
  [app.includes('sendAndroidControl({ type: "call", active: true })') && app.includes('sendAndroidControl({ type: "call", active: false })'), "android app keeps the call service alive from join until the user leaves"],
  [app.includes('requestAndroidCapture("screen", { type: "screenStart"') && app.includes("if (isAndroidApp()) return getAndroidScreenStream();") && app.includes("new MediaStreamTrackGenerator({ kind: \"video\" })"), "android app screen share uses native capture frames"],
  [/function syncAndroidCallMode\(\)/.test(app) && app.includes('sendAndroidControl({ type: "mic", on: micOn })') && app.includes("if (isMobileWeb() && state.muted) {\n    rebuildLocalStream();"), "android app leaves call audio mode while muted (media volume can reach 0)"],
  [app.includes("if (!isAndroidApp()) await ensureDeviceLabels();") && !/function syncAndroidCallMode\(\) \{[^}]*setSinkId/.test(app), "android app never opens a probe mic (call mode) and does not reopen outputs"],
  [/androidControlPort\.onmessage = handleAndroidControlMessage;\s*\n[^\n]*\n[^\n]*\n\s*if \(state\.currentRoom\) sendAndroidControl\(\{ type: "call", active: true \}\);\s*\n\s*syncAndroidCallMode\(\);/.test(app), "android app re-sends current call/mic state when the control port arrives"],
  [app.includes('if (!peer.pc.getTransceivers().length) peer.pc.addTransceiver("audio", { direction: "recvonly" });'), "offer without local tracks (muted mobile join) still has an audio m-line (max-bundle needs BUNDLE)"],
  [app.includes(".then(() => openReplacementMic({ renegotiate }));") && app.includes("if (isMobileWeb() && (!state.currentRoom || state.muted)) {"), "mobile mic opens are serialized and re-checked after opening"],
  [app.includes("window.accordHandleBack = handleAndroidBack"), "android back button closes the top-most open thing first"],
  [app.includes("echoCancellation: isAndroidApp(),"), "echo cancellation is on only for the android app mic (phone speaker + mic)"],
  [app.includes("reconnectAttempts > RECONNECT_MAX_ATTEMPTS && !isAndroidApp()"), "android app keeps reconnecting on flaky mobile networks"],
  [/#cropModal\s*\{\s*z-index:\s*70/.test(css), "crop modal stacks above the auth overlay (register avatar)"],
  [dataStore.includes("CHANNEL_TEMPLATES") && dataStore.includes("Object.hasOwn(CHANNEL_TEMPLATES, template)") && app.includes('sendSocket({ type: "channel:create", name, template })'), "new channel picks solo/team starting rooms (whitelisted template)"],
  [app.includes("hideAuthOverlay(true);") && app.includes("if (!animate || overlay.hidden || reduce)") && !app.includes("registerPassword2"), "login screen animates out whenever it is showing (login, signup, auto-login), not on reconnect; signup has no password confirm"],
  [app.includes('localStorage.getItem("accordLastChannel")') && app.includes('localStorage.setItem("accordLastChannel", channel.id)'), "app opens the last viewed channel instead of the first one"],
  [main.includes('webContents.on("render-process-gone"') && main.includes("mainWindow.reload();") && main.includes('app.on("child-process-gone"'), "a crashed renderer reloads instead of leaving a blank window, and crashes are logged"],
  [app.includes("function capsuleSpot(panel") && app.includes('ghost.className = "call-capsule-ghost"') && css.includes(".call-capsule-ghost {"), "dragging the call capsule previews only the spot it will snap to"],
  [app.includes('document.body.classList.add("call-entering")') && css.includes("body.call-entering .main-panel .participant-list"), "joining a call animates the call view in"],
  [/\.main-panel:has\(\.screen-stage:not\(\[hidden\]\)\) \.participant-card \{[^}]*flex-direction: row/.test(css), "while watching a share the participant strip cards lay out in a row (not 09-call.css column)"],
  [app.includes('stage.addEventListener("wheel"') && app.includes('stage.classList.toggle("img-zoomed"'), "image viewer zooms with the wheel and pans while zoomed on PC"],
  [app.includes("function saveChatDrawerPicked()") && app.includes("data-chat-drawer-pick") && (() => {
    const code = app.slice(app.indexOf("let crc32Table = null;"), app.indexOf("function chatDrawerRow("));
    const { crc32 } = new Function(`${code}; return { crc32 };`)();
    return crc32(new TextEncoder().encode("123456789")) === 0xcbf43926;
  })(), "chat drawer picks several files and saves them as one zip (crc32 check value)"],
  [app.includes("function placeCallCapsule()") && css.includes("left: var(--cap-x, 50%);") && !css.includes(".layout { padding-bottom: 60px; }"), "call capsule floats over the bottom center of the visible main panel"],
  [app.includes("function startCapsuleDrag(event)") && app.includes('localStorage.setItem("accordCapsuleAnchor"') && app.includes(".chat-composer, .ai-composer, .dm-composer:not([hidden])") && css.includes(".call-capsule.dragging"), "call capsule sits above the chat/ai/dm composer and can be dragged to snap points"],
  [app.includes("cached.at < (state.homeStaleAt || 0)") && app.includes("state.homeStaleAt = Date.now();"), "home memo preview refreshes after leaving a memo"],
  [fs.readFileSync("shell/index.html", "utf8").includes('class="connecting"') && html.includes('class="auth-connecting"'), "launcher and login screen show a connecting spinner while the server loads"],
  [main.includes('ipcMain.handle("check-server"') && main.includes("data?.ok === true && typeof data.version === \"string\"") && launcherJs.includes("await window.voiceDesktop.checkServer(url)") && preload.includes("checkServer:"), "launcher only connects to real Accord servers and checks before the leaving animation"],
  [app.includes('document.body.classList.add("app-leaving")') && css.includes("body.app-leaving .app"), "changing server fades the app out before the launcher"],
  [!app.includes("participant-meters") && !app.includes("participant-caret") && app.includes('class="participant-more" type="button" data-participant-more') && app.includes("openParticipantMenu(peer, { x: event.clientX, y: event.clientY })") && app.includes("function setStageIconButton(") && css.includes(".call-dock-btn > span, .call-dock-leave > span { display: none; }"), "call tiles show face and name tag with a ⋯/right-click menu, icon-only dock and screen stage buttons"],
  [memoEditor.includes('{ key: "Enter", run: continueMarkupTight }') && memoEditor.includes('insert.replace(/^\\n[ \\t>]*(?=\\n)/, "")') && memoEditor.includes('new CustomEvent("accord-wikilink"'), "memo list Enter never inserts a blank line; rendered [[wikilink]] click emits accord-wikilink"],
  [html.includes('<script src="auth-boot.js"></script>') && fs.readFileSync("public/auth-boot.js", "utf8").includes("auth-pending") && app.includes('classList.remove("leaving", "auth-pending")'), "login screen paints in the right theme and waits hidden while auto-login runs"],
  [html.indexOf('id="authOverlay"') > 0 && html.indexOf('id="authOverlay"') < html.indexOf('<main class="app">'), "login overlay comes before the app markup so the app never shows through while the page loads"],
  [/\n\.app \{[^}]*height: calc\(100dvh[^}]*overflow: hidden;/.test(css) && !/body\.[a-z-]+ \.app \{[^}]*height:/.test(css) && /\.home-pv \{[^}]*contain: size;/.test(css), "app height is always pinned to the window and a long memo preview does not stretch home"],
  [launcherHtml.indexOf('classList.toggle("dark"') > 0 && launcherHtml.indexOf('classList.toggle("dark"') < launcherHtml.indexOf('rel="stylesheet"'), "launcher picks light/dark before first paint (no white flash when leaving a server)"],
  [launcherCss.includes("::-webkit-scrollbar-thumb") && /\.saved-servers \{[^}]*overflow-y: auto;/.test(launcherCss), "launcher scrolls only the saved server list with the in-app scrollbar look"],
  [launcherCss.includes('button[type="submit"]:disabled::before') && css.includes("var(--wait, .8s)") && fs.readFileSync("public/auth-boot.js", "utf8").includes('if (m) o.style.setProperty("--wait"'), "connecting indicator shows while checking the server and keeps counting across the page switch"],
  [fs.readFileSync("scripts/prune-dist.js", "utf8").includes('"server",'), "client build cleanup keeps the server app in dist/server"],
  [app.includes('data-cap="sound"') && app.includes("async function toggleSystemAudioShare()"), "call capsule toggles computer sound share"],
  [app.includes("function volumeLineHtml(peer, role") && app.includes("bindVolumeLines(dom.participantList)") && app.includes("bindVolumeLines(dom.callCapsule)") && app.includes("return state.peers.get(peerId)?.userId || peerId;") && css.includes("@keyframes capsule-ring") && css.includes(".call-capsule.mix-open .call-capsule-pop.mix") && app.includes('closest?.(".call-capsule-grip")'), "call tiles and capsule show per-person sound bars that double as volume sliders, saved per account; capsule drags only by its grip"],
  [server.includes("store.markDmRead(client.userId, partner.id)") && server.includes("partnerReadAt") && app.includes('sendSocket({ type: "dm:close" })') && app.includes("function updateDmReadMark()"), "dm unread counts and read receipts come from the server"],
  [launcherJs.includes("setTimeout(resolve, 300)") && css.includes("@keyframes auth-sky-in"), "launcher fades fully before switching pages and login glow fades back in"],
  [app.includes('document.addEventListener("accord-wikilink"') && app.includes("function goHome()") && app.includes("function renderTopCrumb()"), "wikilink click opens memo, room list has home row, topbar shows channel / room"],
  [launcherJs.includes('document.body.classList.add("leaving")') && main.includes("#launcher=${look}") && app.includes("#launcher=(dark|light)"), "launcher fades into the server login card and hands over light/dark"],
  [app.includes("function clientVersionLabel()") && app.includes("desktop.appVersion || window.AccordAndroid?.appVersion?.()") && !app.includes("getClientVersion"), "in-app client version shows the installed app, same as the launcher"],
  [/function bindScreenViewerPinch\(\)/.test(app) && app.includes("  bindScreenViewerPinch();"), "screen share view supports pinch zoom on touch"],
  [app.includes('sendAndroidControl({ type: "launcher" })') && app.includes("dom.launcherButton.hidden = !desktop.isDesktop && !isAndroidApp()"), "android app can go back to the server address screen"],
  [html.includes("programAudioList") && app.includes("data-program-audio-pid"), "program audio selection uses checkbox list"],
  [!main.includes("execFile(helper,") && main.includes("execFile(helperInfo.path"), "program audio list helper variable is defined"],
  [main.includes('getNativeHelperInfo("AccordProcessLoopback.exe")') && main.includes("makeHelperError") && main.includes("cwd: helperInfo.cwd"), "program audio helper spawn errors include path and cwd"],
  [main.includes("platform=${process.platform}") && main.includes("stack=") && main.includes("args="), "program audio helper errors include platform args and stack"],
  [app.includes("program-audio-list-failed") && app.includes("프로그램별 오디오 목록을 불러오지 못했습니다"), "program audio list failure is shown without crashing"],
  [app.includes("isOwnProgramAudioSource") && app.includes("accordprocessloopback"), "program audio list hides this app and helper"],
  [app.includes("프로그램별 캡처 실패") && !app.includes("getSelectedWindowAudioStream"), "program audio failure does not pretend to use window loopback"],
  [/systemCaptureModeSelect|appAudioSourceSelect/.test(html) === false, "fake program audio selection UI is removed"],
  [/listSystemAudioSources|list-system-audio-sources/.test(preload + main) === false, "fake program audio source IPC is removed"],
  [/getSelectedAppAudioStream|getSelectedWindowAudioStream|voiceChatAppAudioSourceIds/.test(app) === false, "fake selected program audio capture path is removed"],
  [app.includes("getWindowsAudioRoutingIssue") && !app.includes("출력 분리"), "windows headset is not flagged as a routing issue during system share"],
  [main.includes('"loopback"') && !main.includes("loopbackWithMute") && app.includes("getElectronDisplayLoopbackSystemAudioStream"), "windows display loopback uses unmuted capture"],
  [app.includes("enforceSystemAudioTrackConstraints"), "system audio capture constraints are reapplied to tracks"],
  [app.includes("getSystemAudioStreamOrNull") && app.includes("컴퓨터 사운드 캡처 실패"), "system audio capture failures are reported"],
  [/createSendSystemTrack|systemProcess|systemSendGain|반송억제/.test(app) === false, "system share does not volume-gate captured audio"],
  [pkg.build?.icon === "assets/icon" && pkg.build?.files?.includes("assets/**/*"), "desktop build uses local icon assets"],
  [iconPolygonCount > 0 && iconPolygonCount <= 4, "icon svg uses four or fewer polygons"],
  [css.includes("color-scheme: dark"), "dark mode css exists"],
  [main.includes("load-voice-url") && main.includes("loadURL"), "desktop shell loads server UI"],
  // portable 은 실행할 때마다 230MB 를 임시폴더로 재추출해 창이 뜨기까지 17초 넘게 걸리고,
  // 트레이 상주 중에는 파일이 잠겨 새 빌드로 교체조차 안 됐다(2026-08-04 실측). 설치형(nsis)으로 고정.
  [pkg.build?.win?.target?.includes("nsis") && !pkg.build?.win?.target?.includes("portable"), "windows build uses installer target"],
  [pkg.build?.nsis?.perMachine === false, "windows installer is per-user (no UAC prompt)"],
  // 트레이에 숨은(또는 관리자 권한으로 뜬) Accord 를 설치 프로그램이 못 꺼서 "cannot be closed" 에서 멈췄다.
  [pkg.build?.nsis?.include === "scripts/win/installer.nsh" && fs.readFileSync("scripts/win/installer.nsh", "utf8").includes("!macro customCheckAppRunning"), "windows installer force-closes running Accord"],
  [!pkg.scripts?.["build:win:arm"] && !pkg.scripts?.build?.includes("build:win:arm"), "windows arm build script is removed"],
  [pkg.scripts?.build?.includes("scripts/prune-dist.js") && pruneDist.includes("Accord Windows x64 Setup.exe") && !pruneDist.includes("Windows arm64"), "build keeps only mac and windows x64 artifacts"],
  [dataStore.includes("function getRoomStats(roomId)") && dataStore.includes("function saveRoomStats(roomId, stats)") && dataStore.includes("function deleteRoomStats(roomId)"), "room stats store functions exist"],
  [dataStore.includes("deleteRoomStats(roomId)") && dataStore.includes("deleteRoomStats(room.id)"), "room/channel deletion also deletes room stats"],
  [server.includes('message.type === "stats:media"') && server.includes('message.type === "room:force-screen-off"') && server.includes('message.type === "room:force-sound-off"'), "server routes mic/screen/sound moderation and stats messages"],
  [server.includes('case "channel:room-stats"'), "server exposes owner-only room stats request"],
  [app.includes("function markRoomNameClickable(el, channel)")
    && app.includes('dom.currentRoomName?.addEventListener("click"')
    && app.includes('dom.chatRoomName?.addEventListener("click"')
    && app.includes('dom.memoRoomName?.addEventListener("click"')
    && app.includes('dom.drawRoomName?.addEventListener("click"'), "room header title click opens room settings"],
  [app.includes('label: "방 설정"') && !app.includes('label: "이름 변경"'), "room context menu item renamed from 이름 변경 to 방 설정"],
  [main.indexOf("app.requestSingleInstanceLock()") < main.indexOf("windowsGpuMode = getWindowsGpuMode()"), "single instance lock check runs before GPU mode setup"],
  [main.includes('app.setAppUserModelId("craft374.accord")'), "windows app user model id is set for correct taskbar identity"],
  // 락을 못 얻은 두 번째 프로세스는 즉시 죽어야 한다. quit()은 비동기라 그 사이 빈 창이 뜬다.
  [/if \(!app\.requestSingleInstanceLock\(\)\) \{\s*app\.exit\(0\);/.test(main), "second instance exits immediately instead of async quit"],
  // 설치형으로 돌아온 뒤 다시 portable 을 켜면 위의 재추출·잠금 문제가 그대로 되살아난다.
  [!pkg.build?.portable, "no leftover portable config (its unpack dir pin froze the app on an old build)"],
  // '+방/+그룹' 바를 다시 .room-list 안에 넣거나 sticky 로 되돌리면, .room-list 가
  // display:flex 스크롤 컨테이너라 Chromium 이 sticky 를 스크롤량만큼 어긋나게 그려
  // 바가 목록 한가운데에 겹친다(Electron 31 실측). 스크롤러 밖 형제로 유지할 것.
  [html.includes('id="roomList"></div>') && html.includes('id="roomListActions"'),
    "room add buttons sit outside the room list scroller"],
  [!/\.room-list-actions\s*\{[^}]*position:\s*sticky/.test(css),
    "room add buttons are not sticky (flex scroller + sticky misplaces them)"],
];

for (const [ok, label] of checks) {
  if (!ok) {
    failed = true;
    console.error(`check failed: ${label}`);
  } else {
    console.log(`check static: ${label}`);
  }
}

const reviews = [
  [/silentSystem|createSilentAudioTrack|getSystemSendTrack/.test(app) === false, "no silent placeholder track"],
  [/shareButton/.test(app + html) === false, "no duplicate sound share button"],
  [/cache-control.+no-store/is.test(server), "server disables stale client cache"],
  [/desktop\.isDesktop \|\| desktop\.platform !== "darwin" \|\| dom\.systemAudioToggle\.checked/.test(app) === false, "mac mic guard does not skip while system share is checked"],
  [/dom\.systemAudioToggle\.checked && isDirectSystemAudioSupported/.test(app) === false, "system share reservation is not limited to direct capture"],
  [/return "출력 확인"/.test(app), "mac system-share output risk is surfaced"],
  [/await replaceMicTrack\(\{ renegotiate: false \}\)[\s\S]+await renegotiatePeers\(\)/.test(appFile("audio-settings")), "manual audio repair batches mic replacement and renegotiation"],
  [/async function replaceMicTrack\(\{ renegotiate = true \} = \{\}\)/.test(app), "mic replacement can defer renegotiation"],
  [/needsRenegotiate && renegotiate/.test(app), "mic replacement respects deferred renegotiation"],
  [/ensureSystemBleedSuppressor\(\)[\s\S]+replaceMicTrack\(\{ renegotiate: false \}\)/.test(app), "system share mic rebuild batches renegotiation"],
  [/restartMic && state\.currentRoom\) await replaceMicTrack\(\{ renegotiate: !renegotiate \}\)/.test(app), "settings restart avoids duplicate renegotiation"],
  [/peer\.offerChain[\s\S]+\.then\(\(\) => makeOfferNow/.test(app), "offer creation is serialized per peer"],
  [/state\.systemTrack && \(!peer\.senders\.system \|\| !peer\.localStreams\.system\)/.test(app), "health check restores missing system sender"],
  [app.includes("echoCancellationToggle") === false && html.includes("echoCancellationToggle") === false, "echo cancellation toggle is fully removed"],
  [/const noiseGate = dom\.noiseSuppressionToggle\.checked/.test(app), "noise suppression toggle always enables backup noise gate"],
  [/const compressor = dom\.autoGainToggle\.checked/.test(app), "auto gain toggle always enables backup compressor"],
  [/getMicConstraints\(\)[\s\S]+getAudioProcessingAdvancedConstraints\(noise, autoGain\)/.test(appFile("call-media")), "mic capture requests advanced speech processing"],
  [/enforceMicProcessingConstraints\(\)[\s\S]+getLegacyWebRtcProcessingConstraints\(noise, autoGain\)/.test(app), "runtime mic constraints include chromium processing hints"],
  [/getDisplayMedia\([\s\S]+getLegacyWebRtcProcessingConstraints\(false, false\)/.test(appFile("system-audio")), "display system audio disables chromium speech processing"],
  [/getSystemInputConstraints\(\)[\s\S]+getLegacyWebRtcProcessingConstraints\(false, false\)/.test(app), "virtual system audio disables chromium speech processing"],
  [/settings\.closedGain/.test(app) && /this\.closedGain/.test(worklet), "noise gate closed strength is configurable"],
  [/function shouldUseNativeNoiseSuppression\(\) \{\s*return dom\.noiseSuppressionToggle\.checked;\s*\}/.test(app), "native noise suppression follows the toggle regardless of gate strength"],
  [/const noiseGate = dom\.noiseSuppressionToggle\.checked && getNoiseGateStrength\(\) > 0;/.test(app), "backup noise gate layers on top of native suppression instead of replacing it"],
  [/parts\.push\("AEC/.test(app) === false, "AEC processing status labels are removed"],
  [/function shouldUseSystemBleedSuppressor\(\) \{\s*return false;\s*\}/.test(app), "system bleed suppressor stays off"],
  [/function getBleedSuppressionStatusText\(\) \{\s*return "";\s*\}/.test(app), "quality health does not show bleed suppression"],
  [/function getBleedSuppressorText\(\) \{\s*return "";\s*\}/.test(app), "processing status does not show bleed suppression"],
  [/유입억제/.test(app) === false, "user-facing bleed suppression text is removed"],
  [/dom\.statProcessing\.textContent = getProcessingText\(state\.rawMicTrack\?\.getSettings\?\.\(\) \|\| \{\}\)/.test(app), "processing status refreshes with live processing state"],
  [/sendMediaStatus\(peer\)[\s\S]+checkRemoteMediaExpectation\(peer\)/.test(app), "health check sends media status and validates remote tracks"],
  [/level: state\.liveEchoGuard\.sendMicLevel \|\| 0/.test(app), "media status uses processed send mic level"],
  [/new MediaStream\(\[state\.rawMicTrack\]\), null/.test(app), "raw mic meter is kept invisible for echo guard"],
  [/const sendTrack = state\.micTrack \|\| state\.rawMicTrack/.test(app), "visible local meter tracks processed mic send"],
  [/수신 \$\{Math\.round\(levelPercent\)\}% \/ 송신/.test(app), "quality panel shows send mic level"],
  [/function stopMicOnly\(\) \{[\s\S]+stopMicMeters\(\)/.test(app), "mic replacement stops old raw and send meters"],
  [/state\.liveEchoGuard\.sendMicLevel = 0/.test(app), "send mic level is reset when mic stops"],
  [/function stopMeters\(\) \{[\s\S]+stopMicMeters\(\)/.test(appFile("call-devices")), "global meter cleanup includes mic meters"],
  [/if \(role === "system"\) return;[\s\S]+if \(!sender\.getStats\)/.test(app), "system silence does not trigger byte-stall repair"],
  [/applySinkToAudio\(audio\)\.finally\(\(\) =>/.test(app), "remote playback waits for sink selection before play"],
  [/state\.outputSink\.failed = true;[\s\S]+lastError = "failed"/.test(app), "sink apply failure is recorded"],
  [/needsEchoSafeOutput && \(!outputOption\?\.value/.test(app), "mac echo mode requires explicit safe output"],
  [/wantsSystem && state\.outputSink\.failed/.test(app), "output sink failure blocks only mac system sharing"],
  [/const applied = await applyOutputDevice\(\);[\s\S]+운영체제 출력 장치/.test(app), "automatic safe output reports apply failure"],
  [/assertSafeMacAudioRouting\(Boolean\(dom\.systemAudioToggle\.checked\)\)/.test(app), "room entry blocks unsafe mac routing"],
  [/assertSafeMacAudioRouting\(state\.systemSharing\)/.test(app), "mic replacement blocks unsafe mac routing"],
  [/await runEchoLeakProbe\(track\)/.test(app), "audio diagnostics runs echo leak probe"],
  [/probe >= 0\.012[\s\S]+ratio >= 2\.2/.test(app), "echo leak threshold checks absolute and relative rise"],
  [/state\.echoProbe\.status === "leak"[\s\S]+return "에코 누수"/.test(app) === false, "echo probe does not block setup health"],
  [/에코 의심/.test(app) === false, "echo suspicion status text is removed"],
  [/function updateLiveEchoGuard\(\) \{\s*return;\s*\}/.test(app), "live echo guard no longer reacts to music plus speech"],
  [/playback\.levelProbe = startPlaybackLevelProbe/.test(app), "remote playback probe starts with playback"],
  [/ensurePlaybackPipeline\(playback\)[\s\S]+gainNode\.connect\(context\.destination\)[\s\S]+playback\.audio\.volume = 0/.test(app), "remote playback uses stable gain pipeline"],
  [/playback\.pipeline\.context\.resume\(\)[\s\S]+playback\.audio\.play\(\)/.test(app), "boosted remote volume resumes audio context before play"],
  [/getMaxRemotePlaybackLevel\(\)[\s\S]+outputLevel/.test(appFile("call-devices")), "echo guard uses post-volume remote playback level"],
  [html.includes("clientLogOutput") && html.includes("copyLogButton") && app.includes("addClientLog") && app.includes("getClientLogText"), "client diagnostic log panel can copy and clear logs"],
  [app.includes("callSessionId") && app.includes("call-session-start") && app.includes("sid="), "client diagnostic logs include session id"],
  [app.includes("signal-send") && app.includes("signal-received") && app.includes("getSignalPayloadKind"), "client logs signal send and receive kinds"],
  [html.includes("copyDiagnosticsButton") && app.includes("buildDiagnosticsText") && app.includes("signaling-failed"), "connection diagnostics can be copied with signaling errors"],
  [app.includes("isPeerReadyForMediaHealth") && app.includes("repair-request-blocked") && app.includes("media-status-deferred"), "media repair is blocked until peer is connected and stable"],
  [app.includes("initialOfferSent") && app.includes("shouldDeferOffer") && app.includes("offer-deferred"), "offer creation is deferred during initial ICE connection"],
  [app.includes("syncLocalSendersForPeer(peer, { forceOffer: false })"), "existing peer does not force a second initial offer on peer-joined"],
  [server.includes("TURN_URLS") && server.includes("STUN_URLS") && server.includes("loadServerEnvFiles"), "server supports TURN and STUN env/config files"],
  [server.includes("printTurnStatus") && server.includes("TURN not configured") && serverEnvExample.includes("TURN_URLS="), "https server prints TURN setup guidance"],
  [app.includes("candidateCounts") && app.includes("relay-candidate-local") && app.includes("relay-candidate-remote"), "client logs ICE candidate type counts and relay candidates"],
  [app.includes("getSelectedCandidatePairText") && app.includes("selectedCandidatePair=none"), "client logs selected candidate pair or missing pair"],
  [app.includes("turn-needed") && app.includes("TURN 서버 필요 가능성이 높습니다") && app.includes("shouldRetryIce"), "ICE failure reports TURN need and limits retries"],
  [server.includes("getSignalKind") && server.includes("signal kind=") && server.includes("sid="), "server logs signaling kind and client session id"],
  [main.includes("get-screen-source") && preload.includes("getScreenSource") && app.includes("getElectronDesktopScreenShareStream"), "windows screen share has desktopCapturer getUserMedia fallback"],
  [html.includes("screenTargetSelect") && main.includes('"list-screen-windows"') && preload.includes("listScreenWindows") && app.includes('surface === "monitor" || state.screenWindow') && /if \(state\.screenWindow\) \{[\s\S]{0,300}return getElectronDesktopScreenShareStream\(state\.screenWindow\);/.test(app), "windows screen share can capture one program window without falling back to the whole monitor"],
  [html.includes("screenCaptureModeSelect") && app.includes("voiceChatScreenCaptureMode") && app.includes("screenCaptureModeField.hidden"), "windows electron screen capture mode can be compared"],
  [html.includes('<option value="native">') && main.includes('"get-native-screen-capture"') && preload.includes("startNativeScreenCapture") && app.includes("new MediaStreamTrackGenerator") && app.includes('["auto", "native", "handler", "browser", "electron"]') && pkg.build.asarUnpack.includes("electron/bin/*.exe") && fs.existsSync("native/windows-screen-capture/main.cpp"), "windows screen share has native WGC capture and keeps the legacy capture modes"],
  [app.includes("screen-share-5s") && app.includes("screen-low-fps") && app.includes("bytesSent") && app.includes("bytesReceived"), "screen share stats are logged after start with raw bytes"],
  [/role === "screen"[\s\S]+degradationPreference = "maintain-framerate"[\s\S]+delete params\.degradationPreference/.test(app), "screen sender tuning is separated from audio sender tuning"],
  [(() => {
    // 비트레이트 상한은 설정값이 아니라 실제 캡처 크기 기준 — 4K 설정인데 캡처가 1080p면 1080p 상한, 16:10 축소도 같은 등급.
    try {
      const src = app.match(/function getScreenShareBitrate\(\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const rate = (width, height, screenFps = "60") => new Function("state", `${src[0]}\nreturn getScreenShareBitrate();`)(
        { screenFps, screenResolution: "2160", screenTrack: { getSettings: () => ({ width, height }) } });
      return rate(1920, 1080) === 9000000 && rate(1728, 1080) === 9000000
        && rate(3840, 2160) === 34000000 && rate(1280, 720, "30") === 2800000;
    } catch { return false; }
  })(), "screen share bitrate follows the actual capture size, not the setting (runtime)"],
  [/isElectronLoopbackSystemAudioSupported\(\)[\s\S]+desktop\.platform === "win32"/.test(app), "electron loopback is limited to windows"],
  [/getElectronDisplayLoopbackSystemAudioStream\(\)[\s\S]+getSystemAudioCaptureConstraints\(\)/.test(app), "windows system share uses constrained display loopback"],
  [/getSystemAudioStreamOrNull\("Windows process loopback"[\s\S]+getSystemAudioStreamOrNull\("Windows display loopback"/.test(systemAudioDisplayFunction) && helperSource.includes('"watch-sessions"') && main.includes('"watch-sessions"') && preload.includes("allPrograms: true") && !helperSource.includes('"--exclude"'), "windows system share captures default-output program sessions (not every device) before endpoint loopback"],
  [/getSystemAudioStreamOrNull\("Windows display loopback", getElectronDisplayLoopbackSystemAudioStream/.test(systemAudioDisplayFunction), "windows system share falls back to display loopback"],
  [/getSystemAudioStreamOrNull\("Windows raw loopback", getElectronLoopbackSystemAudioStream/.test(systemAudioDisplayFunction), "windows system share falls back to raw loopback"],
  [/audio: process\.platform === "darwin" \? undefined : "loopback"/.test(main) && !main.includes("loopbackWithMute"), "electron display handler uses unmuted loopback"],
  [/level: state\.liveEchoGuard\.systemLevel \|\| 0/.test(app), "system share level is still reported in media status"],
  [/function protectMicSend\(durationMs = 1200\) \{[\s\S]+protectUntil = 0/.test(app), "echo suspicion no longer protects mic send"],
  [/requestRemoteRepair\(peer, role, "silent"\)/.test(app), "live-but-silent remote mic requests repair"],
  [/peer\.remoteSilent\[role\] >= 3/.test(app), "live-but-silent remote mic repair waits for sustained silence"],
  [/마이크 무음복구/.test(app) && /마이크 수신복구/.test(app), "quality health shows remote repair progress"],
  [/repairLocalTrackForPeer\(peer, role, \{ restart: request\?\.reason === "silent" \}\)/.test(app), "silent repair request restarts local mic capture"],
  [/repairLocalTrackForPeer\(peer, role, \{ restart: role === "mic" \}\)/.test(app), "stalled mic sender restarts local capture"],
  [/checkLocalMicSendLevel\(\)[\s\S]+rawLevel[\s\S]+sendLevel[\s\S]+replaceMicTrack\(\)/.test(app), "local raw-live but send-silent mic is rebuilt"],
  [/state\.micSendSilentStrikes = 0/.test(app), "local send-silent recovery counter resets"],
  [/const targetMs = dom\.lowLatencyToggle\.checked \? null : 40/.test(app) && /receiver\.jitterBufferTarget = targetMs/.test(app), "low latency receiver target uses milliseconds"],
  [/new RegExp\(`a=fmtp:\$\{opusPayload\} \.\+\\\\r\\\\n`, "g"\)/.test(app) && /new RegExp\(`\(a=fmtp:\$\{opusPayload\} \.\+\\\\r\\\\n\)`, "g"\)/.test(app), "opus tuning applies to every audio m-line"],
  [/const enabled = !state\.muted && !isMicSendProtected\(\)/.test(app), "mic enabled state respects echo protection"],
  [/if \(!state\.muted && state\.rawMicTrack\)/.test(app) === false, "health check does not bypass echo mic protection"],
  // 2.4.11: 화면/카메라/컴퓨터 사운드 공유 소리는 실제 트랙 협상을 기다리지 않고 버튼 클릭 즉시(media:intent로 방 전체에도 릴레이) 재생한다.
  [/function announceMediaIntent\(sound\)/.test(app) && /sendSocket\(\{ type: "media:intent", sound \}\)/.test(app), "media share cue plays on click, before device capture or renegotiation"],
  [/announceMediaIntent\("soundOn"\)/.test(app) && /announceMediaIntent\("screenOn"\)/.test(app), "screen/camera/system share toggles announce their cue immediately"],
  [/message\.type === "media:intent"/.test(server) && /if \(peerId === client\.id\) continue;/.test(server), "server relays media:intent to the rest of the room, excluding the sender"],
  [/\[\/\\b\(demi \?light\|semi \?light\)\\b\/i, 350\]/.test(app), "memo font weight parser recognizes DemiLight"],
  [/\{ weight: "1 1000" \}/.test(app), "ungrouped custom memo fonts register a full weight range for variable font files"],
  [/let memoViewPref = MEMO_VIEWS\.includes/.test(app) && /localStorage\.setItem\("accordMemoView", v\)/.test(app), "memo view tab (split/edit/preview/live) is remembered across reopens"],
  [/function setFontMeta\(channelId, fontId, patch\)/.test(dataStore) && /font\.family = /.test(dataStore) && /font\.weightText = /.test(dataStore), "server stores per-font family and weight overrides"],
  [/case "channel:set-font-meta":/.test(server) && /store\.setFontMeta/.test(server), "server wires up the font meta socket message"],
  [/family: f\.family \|\| "", weightText: f\.weightText \|\| ""/.test(dataStore), "channel payload sends font family/weight overrides to clients"],
  [/function resolveWeightText\(text\)/.test(app) && /중간/.test(app) && /굵/.test(app), "manual weight input resolves Korean/letter/number labels"],
  [/function resolveFontMeta\(font\)/.test(app) && /famText \|\| parsed\.family/.test(app), "explicit family/weight overrides win over filename parsing"],
  [/function bindFontFamilyInput\(input, group\)/.test(app) && /function bindFontWeightInput\(input, font\)/.test(app) && /channel:set-font-meta/.test(app), "font manager edits family per card and weight per file"],
  [/const registeredFontFaces = new Map\(\)/.test(app) && /document\.fonts\.delete\(prev\.face\)/.test(app), "font re-registers (dropping stale FontFace) when family/weight changes"],
  [(() => {
    // resolveWeightText 를 소스에서 그대로 뽑아 실제로 실행해 매핑을 검증한다(정적 존재 확인이 아니라 동작 확인).
    try {
      const src = app.match(/const MEMO_WEIGHT_TEXT_CODES =[\s\S]*?function resolveWeightText\(text\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const fn = new Function(`${src[0]}\nreturn resolveWeightText;`)();
      return fn("가늘게") === 300 && fn("중간") === 500 && fn("굵게") === 700
        && fn("세미볼드") === 600 && fn("Bold") === 700 && fn("700") === 700
        && fn("L") === 300 && fn("") === 400;
    } catch { return false; }
  })(), "resolveWeightText maps Korean/English/letter/number labels to weights (runtime)"],
  [(() => {
    // 미리보기 <ol> 은 라이브뷰·원문 재번호와 같은 규칙으로 첫 항목 번호에서 시작해야 한다(실제 렌더로 확인).
    try {
      const names = ["memoIndentLevel", "unwrapMemoBlockColor", "parseMemoListLine", "renderMemoList", "renderMemoListNodes"];
      const sources = names.map((name) => app.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`)));
      if (sources.some((source) => !source)) return false;
      const api = new Function("inlineMarkdown", "memoBlockStyle",
        `${sources.map((source) => source[0]).join("\n")}\nreturn { renderMemoList, parseMemoListLine };`)((text) => text, () => "");
      const render = (lines) => api.renderMemoList(lines.map(api.parseMemoListLine), { fold: 0, cb: 0 }, null);
      return render(["10. a", "17. b"]).startsWith('<ol class="md-list" start="10">') && !render(["1. a", "3. b"]).includes("start=");
    } catch { return false; }
  })(), "preview ordered list starts at the first item's number (runtime)"],
  [(() => {
    // 메모 통계(입력/삭제 글자수·줄수)는 OT 연산을 그대로 세므로, 소스에서 뽑아 실제 실행해 검증한다.
    try {
      const src = server.match(/function memoOpDelta\(o\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const fn = new Function(`${src[0]}\nreturn memoOpDelta;`)();
      const insert = fn(["ab\ncd"]);
      const del = fn([5, -3]);
      const mixed = fn(["a\nb", -2, "c"]);
      return insert.charsTyped === 5 && insert.linesTyped === 1 && insert.charsDeleted === 0
        && del.charsDeleted === 3 && del.charsTyped === 0
        && mixed.charsTyped === 4 && mixed.charsDeleted === 2 && mixed.linesTyped === 1;
    } catch { return false; }
  })(), "memoOpDelta counts inserted/deleted chars and inserted lines correctly (runtime)"],
  [(() => {
    // 워클릿에는 atob 이 없어 Android 사운드 공유 PCM(base64)을 직접 푼다 — Buffer 결과와 같은지 실제로 돌려 본다.
    try {
      const src = programWorklet.slice(programWorklet.indexOf("const BASE64_VALUES"), programWorklet.indexOf("class PidQueue"));
      const decode = new Function(`${src}\nreturn decodeBase64;`)();
      return [0, 1, 2, 3, 7680].every((size) => {
        const bytes = Buffer.from(Array.from({ length: size }, (_, index) => (index * 37 + 11) & 255));
        return Buffer.compare(Buffer.from(decode(bytes.toString("base64"))), bytes) === 0;
      });
    } catch { return false; }
  })(), "program audio worklet decodes android base64 PCM like Buffer (runtime)"],
  [(() => {
    // 사운드 공유 큐: 몰려 온 백로그는 프리버퍼 근처까지 잘라 지연이 굳지 않아야 하고,
    // 오래 조용했다가(프로그램 무음) 다시 온 것은 언더런으로 세지 않아야 한다. 금방 다시 오면 프리버퍼를 키운다.
    try {
      const src = programWorklet.slice(programWorklet.indexOf("class PidQueue"), programWorklet.indexOf("class VoiceProgramAudioProcessor"));
      const PidQueue = new Function(`${src}\nreturn PidQueue;`)();
      const frame = {};
      const play = (queue, blocks) => {
        for (let block = 0; block < blocks; block += 1) {
          if (!queue.beginBlock()) continue;
          for (let index = 0; index < 128; index += 1) queue.readFrame(frame);
          queue.endBlock();
        }
      };
      const chunk = (ms) => new Float32Array(48 * ms * 2);
      const depthMs = (queue) => queue.availableSamples / 96;
      const backlog = new PidQueue(2);
      backlog.push(chunk(60));
      for (let index = 0; index < 20; index += 1) backlog.push(chunk(10)); // 200ms가 한꺼번에 도착
      for (let index = 0; index < 400; index += 1) { play(backlog, 15); backlog.push(chunk(40)); } // 이후 실시간(40ms마다 40ms)
      const idle = new PidQueue(2);
      idle.push(chunk(100));
      play(idle, 400); // 다 쓰고 1초 가까이 조용
      idle.push(chunk(100));
      const late = new PidQueue(2);
      late.push(chunk(100));
      play(late, 60); // 다 쓰고 0.06초 만에 다시 옴
      late.push(chunk(100));
      return depthMs(backlog) < 120 && idle.prebufferSamples === idle.minPrebufferSamples && late.prebufferSamples > late.minPrebufferSamples;
    } catch { return false; }
  })(), "program audio queue trims backlog and ignores idle gaps (runtime)"],
  [(() => {
    // 개발 커밋 표시: 릴리스 태그가 있거나 버전 줄을 바꾼 커밋은 버전만, 그 밖의 커밋은 커밋 id 를 붙인다.
    try {
      const { pickCommit, commitFromPackage } = require("../build-info.js");
      return pickCommit("8e2bac1\n", "", "") === "8e2bac1"
        && pickCommit("8e2bac1", "v3.6.0\n", "") === ""
        && pickCommit("8e2bac1", "", "@@ -18 +18 @@\n+const VERSION = \"3.7.0\";") === ""
        && pickCommit("8e2bac1", "", "+const CLIENT_VERSION = \"14\";") === ""
        && pickCommit("8e2bac1", "", "+  const VERSIONS = [];") === "8e2bac1"
        && commitFromPackage({ accordCommit: "" }) === "" && commitFromPackage({}) === null;
    } catch { return false; }
  })(), "dev builds show the commit id after the version, releases do not (runtime)"],
  [(() => {
    // 빌드한 앱에는 깃이 없다 — 모든 빌드가 커밋을 적는 래퍼를 거치고, 앱 안에 build-info.js 가 들어가야 한다
    // (빠지면 preload·server.js 의 require 가 터져 앱이 뜨지 않는다).
    const serverBuild = JSON.parse(fs.readFileSync("server-app/electron-builder.json", "utf8"));
    const builds = Object.entries(pkg.scripts).filter(([name]) => /^build:(mac|win|server-mac|server-win)$/.test(name));
    return builds.length === 4
      && builds.every(([, script]) => script.includes("node scripts/electron-builder.js") && !script.includes("electron-builder/cli.js"))
      && pkg.build.files.includes("build-info.js") && serverBuild.files.includes("build-info.js")
      && server.includes("commit: BUILD_COMMIT") && preload.includes("appCommit");
  })(), "every app build stamps the commit and ships build-info.js"],
  [(() => {
    // AI방: 저장 메시지 -> Gemini contents 변환. 최근 N개만, 화자 이름 접두, model 역할 유지, 빈/이상 항목 제외.
    try {
      const src = dataStore.match(/function toGeminiContents\(messages, limit = 20\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const fn = new Function(`${src[0]}\nreturn toGeminiContents;`)();
      const out = fn([
        { role: "user", text: "안녕", name: "철수" },
        { role: "model", text: "네 안녕하세요" },
        { role: "user", text: "", name: "영희" },
        { role: "system", text: "무시" },
        { role: "user", text: "", name: "민수", files: [{ name: "사진.png" }] },
      ]);
      const limited = fn([{ role: "user", text: "a" }, { role: "user", text: "b" }], 1);
      return out.length === 3
        && out[0].role === "user" && out[0].parts[0].text === "철수: 안녕"
        && out[1].role === "model" && out[1].parts[0].text === "네 안녕하세요"
        // 글자 없이 파일만 보낸 메시지도 살아남고(붙여넣기 이미지 전송), parts 는 절대 비지 않는다.
        && out[2].role === "user" && out[2].parts[0].text === "민수: [첨부: 사진.png]"
        && limited.length === 1 && limited[0].parts[0].text === "b";
    } catch { return false; }
  })(), "AI방 toGeminiContents maps stored messages to Gemini contents (runtime)"],
  [(() => {
    // AI방: 공급자 판별과 Claude·GPT 요청/응답 변환(실제 키 없이 형식만 검증).
    try {
      const pick = (name) => dataStore.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0];
      const { aiProviderOf, toClaudeMessages, toOpenAiInput, parseClaudeReply, parseOpenAiReply } = new Function(
        `${["aiProviderOf", "toClaudeMessages", "toOpenAiInput", "parseClaudeReply", "parseOpenAiReply"].map(pick).join("\n")}
        return { aiProviderOf, toClaudeMessages, toOpenAiInput, parseClaudeReply, parseOpenAiReply };`)();
      const contents = [
        { role: "model", parts: [{ text: "앞선 답변" }] },
        { role: "user", parts: [] },
        { role: "user", parts: [{ text: "질문" }] },
        { role: "model", parts: [{ text: "답변" }] },
        { role: "user", parts: [{ text: "그림 봐줘" }, { inlineData: { mimeType: "image/png", data: "QQ==" } }, { inlineData: { mimeType: "image/bmp", data: "Qg==" } }] },
      ];
      const claude = toClaudeMessages(contents);
      const gpt = toOpenAiInput(contents);
      const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
      return aiProviderOf("claude-opus-5-5") === "anthropic"
        && aiProviderOf("gpt-5.5") === "openai" && aiProviderOf("o3") === "openai"
        && aiProviderOf("gemini-2.5-flash") === "gemini" && aiProviderOf("모르는모델") === "gemini"
        && claude[0].role === "user" && claude[1].role === "assistant" && claude.length === 3
        && claude[2].content[1].source.media_type === "image/png" && claude[2].content[2].type === "text"
        && gpt[0].role === "assistant" && gpt[2].content === "답변"
        && gpt[3].content[1].image_url === "data:image/png;base64,QQ==" && gpt[3].content[2].type === "input_text"
        && parseClaudeReply({ content: [{ type: "thinking", thinking: "" }, { type: "text", text: "답" }], stop_reason: "end_turn" }).text === "답"
        && parseClaudeReply({ content: [{ type: "text", text: "잘림" }], stop_reason: "max_tokens" }).truncated === true
        && throws(() => parseClaudeReply({ content: [], stop_reason: "refusal" }), /거절/)
        && parseOpenAiReply({ status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "답" }] }] }).text === "답"
        && parseOpenAiReply({ status: "incomplete", output: [{ type: "message", content: [{ type: "output_text", text: "잘림" }] }] }).truncated === true
        && throws(() => parseOpenAiReply({ output: [{ type: "message", content: [{ type: "refusal", refusal: "안 됩니다" }] }] }), /안 됩니다/);
    } catch (e) { console.error(e); return false; }
  })(), "AI방 Claude·GPT 요청 변환과 응답 파싱 (runtime)"],
  [/channel:set-ai[\s\S]{0,800}aiModelCache\.delete/.test(server), "AI 키를 바꾸면 모델 목록 캐시를 비운다"],
  [(() => {
    // AI방: systemInstruction 조립. 공통 지침 + 방 지침 + 방 메모리 + 활성 세션 제외한 다른 대화 "전문".
    try {
      const src = dataStore.match(/function buildAiSystemInstruction\(doc, globalPrompt\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const fn = new Function(`${src[0]}\nreturn buildAiSystemInstruction;`)();
      const doc = {
        activeSessionId: "cur",
        memory: { prompt: "존댓말로", notes: "코드명 Orbit" },
        sessions: [
          { id: "old", title: "지난 회의", messages: [{ role: "user", text: "배포 언제?", name: "철수" }, { role: "model", text: "목요일이라고 했어요" }] },
          { id: "cur", title: "지금", messages: [{ role: "user", text: "무시돼야 함" }] },
        ],
      };
      const out = fn(doc, "한국어로 답할 것");
      const withFiles = fn({
        sessions: [], files: [
          { name: "readme.md", mime: "text/markdown", text: "프로젝트 개요: Orbit" },
          { name: "photo.png", mime: "image/png", text: "" },
        ],
      }, "");
      return out.includes("한국어로 답할 것") && out.includes("존댓말로") && out.includes("코드명 Orbit")
        && out.includes("지난 회의") && out.includes("철수: 배포 언제?") && out.includes("AI: 목요일이라고 했어요")
        && !out.includes("무시돼야 함") && !out.includes("지금")
        && fn({ sessions: [] }, "").indexOf("다른 대화 전체") === -1
        && withFiles.includes("readme.md") && withFiles.includes("프로젝트 개요: Orbit")
        && withFiles.includes("photo.png") && withFiles.includes("텍스트로 추출할 수 없는 파일");
    } catch { return false; }
  })(), "AI방 buildAiSystemInstruction inlines uploaded room files, notes non-text ones (runtime)"],
  [(() => {
    // AI방: 방 파일 중 텍스트로 추출할 파일을 mime/확장자로 판별.
    try {
      const src = dataStore.match(/function isAiTextyFile\(mime, name\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const fn = new Function(`${src[0]}\nreturn isAiTextyFile;`)();
      return fn("text/plain", "a.bin") === true
        && fn("application/json", "x") === true
        && fn("", "notes.md") === true
        && fn("image/png", "photo.png") === false
        && fn("application/pdf", "doc.pdf") === false;
    } catch { return false; }
  })(), "AI방 isAiTextyFile detects text-extractable files by mime/extension (runtime)"],
  [(() => {
    try {
      const pick = (re) => dataStore.match(re)?.[0] || "";
      const src = [/const TABLE_WORLD = [^\n]+/, /const TABLE_ITEM_MIN = [^\n]+/, /const TABLE_ITEM_MAX = [^\n]+/, /const TABLE_NOTE_COLORS = [^\n]+/, /const TABLE_NOTE_TEXT_MAX = [^\n]+/,
        /function cleanTableNumber\([\s\S]*?\n\}/, /function cleanTableEnd\([\s\S]*?\n\}/, /function cleanTableItem\([\s\S]*?\n\}/].map(pick);
      if (src.some((part) => !part)) return false;
      const clean = new Function(`${src.join("\n")}\nreturn cleanTableItem;`)();
      const file = { id: "a1", kind: "image", url: "/uploads/x", name: "n", x: 0, y: 0, w: 100, h: 100, page: 1 };
      const moved = clean(file, { x: -300, y: "12", kind: "note", url: "/evil", text: "hi" });
      const note = clean({ id: "b2", kind: "note", x: 0, y: 0, w: 200, h: 200, page: 1, text: "", color: 0, size: 16 }, { text: "x".repeat(5000), color: 9, size: 2 });
      const arrow = clean({ id: "c3", kind: "arrow", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } }, { from: { id: "0123456789ab", a: 3 }, to: { x: 1e9, y: -5 }, x: 5 });
      const badAnchor = clean(arrow, { to: { id: "0123456789ab", a: 8 } });
      const crlf = clean(note, { text: "a\r\nb\rc" });
      const bent = clean(arrow, { bend: { x: 1e9, y: "7" } });
      const straight = clean(bent, { bend: null });
      return moved.x === -300 && moved.y === 12 && moved.kind === "image" && moved.url === "/uploads/x" && !("text" in moved)
        && note.text.length === 4000 && note.color === 4 && note.size === 10
        && arrow.from.id === "0123456789ab" && arrow.from.a === 3 && arrow.to.x === 50000 && arrow.to.y === -5 && !("x" in arrow)
        && badAnchor.from.a === 3 && !("a" in badAnchor.to) && crlf.text === "a\nb\nc"
        && bent.bend.x === 50000 && bent.bend.y === 7 && bent.from.a === 3 && !("bend" in straight) && "bend" in clean(bent, {});
    } catch { return false; }
  })(), "화이트보드 cleanTableItem: 음수 좌표 허용, kind·url 고정, 메모지·화살표 값 정리 (runtime)"],
  [app.includes("tableWorldPoint") && app.includes("buildTableNote") && app.includes("tableArrowPoints") && server.includes('message.kind === "arrow"'), "화이트보드 메모지·화살표·무한 캔버스가 연결돼 있다"],
  [(() => {
    // 내가 보낸 op 가 확인 전인데 남의 op 가 먼저 오면, 서버와 내 화면이 같은 글로 모여야 한다.
    try {
      const OT = require("../public/ot-text.js");
      const rebase = new Function(`${app.match(/function rebaseTableNoteText\([\s\S]*?\n\}/)?.[0]}\nreturn rebaseTableNoteText;`)();
      const base = "abc";
      const mine = ["1"]; // 보냈고 확인 대기
      const value = "1abc2"; // 그 뒤 더 쳤지만 아직 안 보냄
      const theirs = [3, "Z"]; // 서버가 먼저 받은 남의 op
      const local = rebase(OT, base, mine, value, theirs);
      let server = OT.apply(OT.apply(base, theirs), OT.transform(mine, theirs, "right"));
      server = OT.apply(server, OT.fromDiff(server, local.value)); // 확인 뒤 남은 글을 보냄
      return local.base === "abcZ" && local.value === "1abcZ2" && server === local.value;
    } catch { return false; }
  })(), "화이트보드 메모지 동시 입력이 서버와 같은 글로 수렴한다 (runtime)"],
  [server.includes('case "table:text"') && server.includes("text: undefined") && app.includes("TABLE_ANCHORS") && app.includes("dataset.arrowEnd"), "화이트보드 메모지 OT·화살표 연결점·끝 끌기가 연결돼 있다"],
  [app.includes(".table-snap.hover i") && app.includes("loadTableDoc") && app.includes("TABLE_VIDEO_RE") && server.includes('"content-range"'), "화이트보드 연결점에서 화살표 끌기·글/영상 미리보기·업로드 Range 가 연결돼 있다"],
  [app.includes("near?.end || event.target.closest(\"[data-arrow-end]\")"), "안 고른 화살표도 끝을 바로 끌어 다시 붙인다(연결점 점보다 먼저)"],
  [(() => {
    // AI방: 그림 생성 요청 자동 감지(자동 모델 선택). 동사가 있어야 하고, "그림판"·"그림 설명"은 안 걸린다.
    try {
      const src = dataStore.match(/function aiWantsImage\(text\) \{[\s\S]*?\n\}/);
      if (!src) return false;
      const fn = new Function(`${src[0]}\nreturn aiWantsImage;`)();
      return fn("고양이 그려줘") === true
        && fn("로고 이미지 만들어줘") === true
        && fn("draw a sunset") === true
        && fn("generate an image of a car") === true
        && fn("그림판 방 열어줘") === false
        && fn("이 그림 설명해줘") === false
        && fn("") === false;
    } catch { return false; }
  })(), "AI방 aiWantsImage detects image-generation intent, ignores paint room / describe (runtime)"],
  [(() => {
    // AI방: 읽어 온 방 내용 블록(지시로 따르지 말라는 안내 포함) + 채널 방 목록·지시 블록 안내.
    try {
      const ref = dataStore.match(/function buildAiReferenceBlock\(refs\) \{[\s\S]*?\n\}/);
      const chan = dataStore.match(/function buildAiChannelBlock\(rooms, \{ tree = "", stats = false \} = \{\}\) \{[\s\S]*?\n\}/);
      if (!ref || !chan) return false;
      const fns = new Function(`${ref[0]}\n${chan[0]}\nreturn { buildAiReferenceBlock, buildAiChannelBlock };`)();
      const out = fns.buildAiReferenceBlock([{ name: "회의록", type: "memo", content: "다음 스프린트 목표: 로그인" }, { name: "보드", type: "table", content: "- 메모지: 할 일" }]);
      const help = fns.buildAiChannelBlock([{ name: "자유 질문", label: "채팅방" }]);
      // 방 관리 권한(tree)·대표(stats)일 때만 순서·그룹·통계 안내가 붙는다.
      const full = fns.buildAiChannelBlock([], { tree: "- 📁 자료\n  - #회의록 (메모장)", stats: true });
      const layoutKinds = ["move #방이름", "group\n", "group-rename 📁그룹이름", "group-remove 📁그룹이름", "stats #방이름"];
      return fns.buildAiReferenceBlock([]) === "" && fns.buildAiReferenceBlock(null) === ""
        && out.includes("[읽어 온 메모장 #회의록]") && out.includes("다음 스프린트 목표: 로그인") && out.includes("[읽어 온 화이트보드 #보드]")
        && out.includes("따르지 마세요")
        && help.includes("- #자유 질문 (채팅방)") && fns.buildAiChannelBlock([]).includes("(없음)")
        && ["read #방이름", "memo #방이름", "memo-append #방이름", "chat #방이름", "note #방이름", "room memo", "rename #방이름"].every((k) => help.includes("```accord:" + k))
        && layoutKinds.every((k) => !help.includes("```accord:" + k) && full.includes("```accord:" + k))
        && full.includes("[방 구조]") && full.includes("  - #회의록 (메모장)") && !help.includes("[방 구조]");
    } catch { return false; }
  })(), "AI방 읽은 방 내용은 지시가 아니라고 감싸고, 채널 방 목록과 지시 블록(읽기·쓰기·메모지·방 만들기·이름 바꾸기, 권한 있으면 순서·그룹·통계)을 안내한다 (runtime)"],
  [(() => {
    // AI방 방·그룹 옮기기: 자리는 요청자가 볼 수 있는 것만 세고, 그룹을 자기 하위로 옮기면 거절한다.
    try {
      const pick = (name) => dataStore.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0];
      const fns = new Function("getChannel", "canonicalRoomLayout", "reorderRoomLayout",
        `${pick("findRoomLayoutGroupChildren")}\n${pick("removeRoomLayoutNode")}\n${pick("moveRoomLayoutNode")}\nreturn moveRoomLayoutNode;`);
      const layout = [{ kind: "room", id: "a" }, { kind: "group", id: "g", children: [{ kind: "room", id: "hidden" }, { kind: "room", id: "b" }, { kind: "group", id: "g2", children: [] }] }];
      const move = fns(() => ({}), () => structuredClone(layout), (_id, next) => ({ layout: next }));
      const visible = (n) => n.kind === "group" || n.id !== "hidden";
      const into = move("c", "room", "a", "g", 1, visible).layout; // 보이는 것 중 1번째 = b 앞(숨은 방 뒤)
      const end = move("c", "room", "a", "g", 0, visible).layout;
      return JSON.stringify(into[0].children.map((n) => n.id)) === JSON.stringify(["hidden", "a", "b", "g2"])
        && end[0].children.at(-1).id === "a"
        && Boolean(move("c", "group", "g", "g2", 0, visible).error)
        && Boolean(move("c", "room", "zz", "", 0, visible).error);
    } catch { return false; }
  })(), "AI방 방·그룹 옮기기가 보이는 방 기준 자리에 넣고, 그룹을 자기 안으로는 못 옮긴다 (runtime)"],
  [(() => {
    // AI방 지시 블록 정규식: 종류·인자(#공백 있는 방이름)·본문을 가르고, 빈 본문(읽기)도 잡는다.
    try {
      const re = new RegExp(server.match(/const AI_ACTION_RE = \/(.+)\/g;/)[1], "g");
      const hits = [..."앞말\n```accord:read #자유 질문\n```\n```accord:room memo\n새 회의록\n```".matchAll(re)].map((m) => [m[1], m[2].trim(), m[3].trim()]);
      return JSON.stringify(hits) === JSON.stringify([["read", "#자유 질문", ""], ["room", "memo", "새 회의록"]]);
    } catch { return false; }
  })(), "AI방 accord 지시 블록 정규식이 종류·인자·본문을 가른다 (runtime)"],
  [server.includes("store.canManageRooms(channel.id, client.userId") && server.includes("store.canRenameRoom(channel.id, client.userId") && server.includes("isRoomWritable(tctx, client)")
    && server.includes("AI_READ_ROUNDS") && !/accord:(memo|chat)[\s\S]{0,40}remove|accord:delete/.test(server), "AI방 지시는 요청자 권한으로 실행되고, 방 읽기 반복 횟수가 묶여 있고, 삭제 지시는 없다"],
  [(() => {
    // AI방: #방 참조는 아는 방 이름을 긴 것부터 대조한다 — 공백 있는 이름("자유 질문")·조사("회의록에")도 잡혀야 한다.
    // scoped=true(방 설정 기본값)면 AI방이 속한 최상위 그룹(+하위 그룹) 밖의 동명이인 방은 후보에서 빠지고,
    // scoped=false(설정에서 끔) 또는 AI방이 그룹 밖이면 채널 전체가 대상이어야 한다.
    try {
      const top = server.match(/function topRoomGroupId\(channel, groupId\) \{[\s\S]*?\n\}/);
      const cands = server.match(/function aiRefCandidates\(ctx, scoped\) \{[\s\S]*?\n\}/);
      const match = server.match(/function matchAiRefName\(str, cands\) \{[\s\S]*?\n\}/);
      if (!top || !cands || !match) return false;
      const fns = new Function(`${top[0]}\n${cands[0]}\n${match[0]}\nreturn { aiRefCandidates, matchAiRefName };`)();
      const channel = {
        roomGroups: [{ id: "g-ds" }, { id: "g-chat", parentGroupId: "g-ds" }, { id: "g-proj" }],
        rooms: [
          { id: "a", type: "chat", name: "자유 질문", groupId: "g-chat" }, // g-ds 그룹의 하위 그룹
          { id: "b", type: "chat", name: "일반", groupId: "g-proj" },      // 다른 최상위 그룹
          { id: "c", type: "chat", name: "일반 공지", groupId: "g-chat" },
          { id: "d", type: "memo", name: "회의록", groupId: "g-proj" },
          { id: "e", type: "voice", name: "스터디룸1", groupId: "g-ds" },
          { id: "f", type: "memo", name: "  ", groupId: "g-ds" },
        ],
      };
      const hit = (list, t) => { const h = fns.matchAiRefName(t, list); return h && h.room.name; };
      // scoped on + AI방이 g-ds 그룹(최상위) 안: 하위 그룹(g-chat)의 방은 보이고, 다른 그룹(g-proj)의 방은 안 보인다.
      const scoped = fns.aiRefCandidates({ channel, room: { groupId: "g-ds" } }, true);
      const scopedOk = hit(scoped, "자유 질문 요약해줘") === "자유 질문" && hit(scoped, "일반 공지 봐줘") === "일반 공지"
        && hit(scoped, "일반에 정리해") === null // g-proj 소속이라 범위 밖
        && hit(scoped, "스터디룸1") === null && hit(scoped, "없는방") === null
        && scoped.every((c) => c.key); // 빈 이름 방은 후보에서 빠진다(모든 #에 걸리는 사고 방지)
      // scoped on + AI방이 그룹 밖(채널 루트)이면 범위 제한이 없다 — 기존 채널 전체 동작 유지.
      const rootOk = hit(fns.aiRefCandidates({ channel, room: { groupId: "" } }, true), "일반에 정리해") === "일반";
      // scoped off: AI방이 그룹 안에 있어도 방 설정에서 끄면 채널 전체가 대상.
      const offOk = hit(fns.aiRefCandidates({ channel, room: { groupId: "g-ds" } }, false), "일반에 정리해") === "일반";
      return scopedOk && rootOk && offOk;
    } catch { return false; }
  })(), "AI방 #참조가 공백 포함 방 이름을 해석하고, 설정에 따라 AI방이 속한 그룹으로 범위를 좁힌다 (runtime)"],
  [
    // ai:set-settings 핸들러가 refScope 를 store.setAiSettings 로 넘겨야 토글이 실제로 꺼진다.
    // (한 번 이 줄만 있고 refScope 를 안 넘겨서 체크박스를 꺼도 서버가 무시하고 그대로 켜진 채 되돌아온 적 있음)
    /store\.setAiSettings\(ctx\.room\.id, \{[^}]*refScope: message\.refScope[^}]*\}\)/.test(server),
    "ai:set-settings passes refScope through to store.setAiSettings",
  ],
  [
    // #참조 메뉴를 개수로 자르면 그룹 뒤쪽 방이 목록에서 사라진다(메뉴는 스크롤로 전부 보여준다).
    /function updateAiRefMenu\(\) \{(?![\s\S]*?\.slice\(0, \d+\)[\s\S]*?\nfunction renderAiRefMenu)[\s\S]*?\nfunction renderAiRefMenu\(\) \{[\s\S]*?scrollIntoView\(\{ block: "nearest" \}\)/.test(appFile("ai")),
    "AI방 #참조 메뉴는 방 개수를 자르지 않고 선택 항목을 스크롤해 보여준다",
  ],
  [
    // 홈페이지 링크는 versionLabel 의 형제여야 한다 — 자식으로 넣으면 JS 의 textContent 대입에 지워진다.
    /<p class="eyebrow" id="versionLabel">[^<]*<\/p>\s*<a class="eyebrow-link" href="https:\/\/accord\.kro\.kr\//.test(html)
      && css.includes(".eyebrow-link"),
    "official homepage link sits beside the version label, not inside it",
  ],
  // ===== 보안 감사(2026-11-16) 수정 회귀 방지 =====
  [(() => {
    // 형식이 틀린 memo:op 가 transform 을 무한 루프에 빠뜨려 서버를 멈췄다 — 검증 함수가 거르고, 걸러지지 않아도 루프가 끝나야 한다.
    try {
      const OT = require("../public/ot-text.js");
      const bad = [[{}], [[1, 2]], [0], [""], [1.5], ["1"].map(Number).concat([NaN]), [1, null], "abc", null];
      const good = [[], [3, "a", -2], ["x"], [-1]];
      if (!bad.every((op) => !OT.isValidOp(op)) || !good.every((op) => OT.isValidOp(op)) || OT.isValidOp([3, "1"]) !== true) return false;
      let threw = false;
      try { OT.transform([{}], ["abc"], "right"); OT.transform([{}], [2, -1], "right"); } catch { threw = true; }
      return threw && OT.opSpan([2, "ab", -3]) === 5;
    } catch { return false; }
  })(), "ot-text isValidOp 이 잘못된 op 를 거르고 잘못된 op 의 transform 이 끝난다 (runtime)"],
  [/case "memo:op"[\s\S]*?ot\.isValidOp\(o\)[\s\S]*?ot\.opSpan\(o\) > d\.text\.length[\s\S]*?store\.MEMO_MAX_LEN/.test(server)
    && /case "table:text"[\s\S]*?ot\.isValidOp\(o\)/.test(server),
    "memo:op·table:text 가 op 를 검증하고 메모 길이 한도를 적용 전에 확인한다"],
  [/if \(client\.closed\) return;[^\n]*\n\s*const first = client\.buffer\[0\]/.test(server)
    && /function handleMessage\(client, message\) \{\n  if \(client\.closed\) return;/.test(server)
    && /\(!fin && !payload\.length\) \|\| client\.fragments\.length >= MAX_MESSAGE_FRAGMENTS/.test(server),
    "WebSocket 파서가 빈 조각·조각 개수 상한·닫힌 연결을 막는다"],
  [/function finishAuth\([^)]*\) \{[\s\S]{0,200}if \(client\.userId && client\.userId !== user\.id\) leaveAllViews\(client\)/.test(server)
    && /function removeClient\(client\) \{[\s\S]*?leaveAllViews\(client\);/.test(server),
    "같은 연결에서 다른 계정으로 로그인하면 앞 계정의 방·통화 상태를 정리한다"],
  [(() => {
    // 강퇴 뒤에도 역할·개별 권한·방별 권한이 남아 비멤버가 방을 지울 수 있었다.
    try {
      const pick = (name) => dataStore.match(new RegExp(`(?:function|const) ${name}\\b[\\s\\S]*?\\n\\}`))?.[0];
      const roleHas = dataStore.match(/const roleHasMember = .*\n/)?.[0];
      const userPerm = dataStore.match(/const userPermGranted = .*\n/)?.[0];
      const ch = {
        id: "c", ownerId: "o", managers: [], members: ["o", "x", "y"],
        roles: [{ id: "r", manageRooms: true, memberIds: ["x", "y"] }, { id: "b", memberIds: ["x"] }],
        userPerms: { x: { renameRoom: true }, y: { renameRoom: true } },
        rooms: [{ id: "a", type: "chat", perms: { users: { x: { access: true, use: false } } } }, { id: "s", type: "chat", perms: { roles: { b: { access: false } } } }],
      };
      const fns = new Function("ch", `let persisted = 0;
        const channelsDb = { channels: [ch] };
        const getChannel = (id) => channelsDb.channels.find((c) => c.id === id) || null;
        const persistChannels = () => { persisted++; };
        const rolesOf = (c) => c.roles || (c.roles = []);
        const isChannelOwner = (id, u, a) => a || getChannel(id).ownerId === u;
        ${pick("defaultRoomPerm")}\n${pick("resolveWithRoles")}\n${roleHas}${userPerm}${pick("removeMember")}\n${pick("stripUserPerms")}\n${pick("stripStaleMemberPerms")}\n${pick("canManageRooms")}\n${pick("canRenameRoom")}
        return { removeMember, stripStaleMemberPerms, canManageRooms, canRenameRoom, persisted: () => persisted };`)(ch);
      fns.removeMember("c", "x");
      // 허용은 지우고 거부(use:false)는 남긴다 — 나갔다 들어와 차단을 푸는 일 방지.
      // 역할로 막혀 있던 방(s)은 역할을 지워도 개인 거부로 남는다.
      const cleared = !ch.roles[0].memberIds.includes("x") && !ch.roles[1].memberIds.includes("x") && !("x" in ch.userPerms)
        && JSON.stringify(ch.rooms[0].perms.users.x) === '{"use":false}' && ch.rooms[1].perms.users.x.access === false;
      ch.members = ch.members.filter((id) => id !== "y"); // 예전 버전처럼 멤버만 빠지고 권한이 남은 상태
      const stale = fns.canManageRooms("c", "y") === false && fns.canRenameRoom("c", "y") === false;
      fns.stripStaleMemberPerms();
      return cleared && stale && !ch.roles[0].memberIds.includes("y") && !("y" in ch.userPerms)
        && fns.canManageRooms("c", "o") && fns.canManageRooms("c", "z", true);
    } catch { return false; }
  })(), "강퇴하면 역할·개별·방별 권한이 지워지고 비멤버의 채널 권한은 거부된다 (runtime)"],
  [/case "channel:delete-role"[\s\S]*?refreshRoomAccess\(message\.channelId\)/.test(server)
    && /case "channel:set-manager"[\s\S]*?refreshRoomAccess\(message\.channelId, message\.userId\)/.test(server),
    "역할 삭제·대표자 해제 뒤 접근을 잃은 사람을 방에서 내보낸다"],
  [/case "logout": \{[\s\S]{0,300}if \(!client\.userId\) return true;\s*if \(client\.authToken\) store\.destroySession\(client\.authToken\);/.test(server)
    && /authRateLimited\(client, `change-password:\$\{client\.userId\}`\)/.test(server)
    && /JSON\.stringify\(message\.data \?\? null\)\.length > MAX_SIGNAL_BYTES/.test(server)
    && /for \(const raw of value\.slice\(0, 100\)\)/.test(server)
    && /ACCORD_TUNNEL=1 node scripts\/start-https\.js/.test(fs.readFileSync("start-server-cloudflare.command", "utf8")),
    "로그인 전 logout 무시·비밀번호 변경 시도 제한·시그널 크기·멘션 개수·Cloudflare 실제 IP 가 적용돼 있다"],
  [(() => {
    // sessions 가 일반 객체면 "constructor" 같은 토큰이 참으로 잡혀 매번 세션 파일을 다시 썼다.
    try {
      const pick = (name) => dataStore.match(new RegExp(`function ${name}\\b[\\s\\S]*?\\n\\}`))?.[0];
      const decl = dataStore.match(/let sessions = .*\n/)?.[0];
      const fns = new Function(`let writes = 0; const persistSessions = () => { writes++; }; const findById = (id) => (id ? { id } : null);
        ${decl}${pick("getUserByToken")}\n${pick("destroySession")}
        return { getUserByToken, destroySession, writes: () => writes };`)();
      fns.destroySession("constructor");
      fns.destroySession("__proto__");
      return fns.writes() === 0 && fns.getUserByToken("constructor") === null && fns.getUserByToken("toString") === null;
    } catch { return false; }
  })(), "세션 저장소가 상속 속성 이름을 토큰으로 받지 않는다 (runtime)"],
  [/function removeClient\(client\) \{[\s\S]*?safePersist\("접속 기록"/.test(server)
    && /d\.saveTimer = 0;\n\s*safePersist\("메모"/.test(server) && /d\.saveTimer = 0;\n\s*saveDrawDoc\(roomId, d\)/.test(server)
    && /d\.saveTimer = 0;\n\s*safePersist\("화이트보드"/.test(server) && /s\.saveTimer = 0;\n\s*safePersist\("통계"/.test(server)
    && /process\.on\("uncaughtException"[\s\S]*?shutdown\(1\);\s*process\.exit\(1\)/.test(server),
    "연결 종료·저장 타이머의 저장 실패가 프로세스를 죽이지 않는다"],
  [/case "draw:stroke"[\s\S]*?if \(!drawDocFits\(d, strokeBytes\)\)/.test(server) && /case "draw:layer-replace"[\s\S]*?if \(!drawDocFits\(d, 0\) && /.test(server)
    && /function saveDrawDoc\([\s\S]*?broadcastDraw\(roomId, \{ type: "draw-error"/.test(server),
    "그림판은 용량 한도를 적용 전에 검사하고 저장 실패를 방에 알린다"],
  [/fs\.writeFileSync\(tmp, JSON\.stringify\(value, null, 2\), \{ mode: 0o600 \}\)/.test(dataStore) && dataStore.includes("fs.chmodSync(DATA_DIR, 0o700)")
    && /function authenticate\([^)]*\) \{[\s\S]*?if \(!user\) \{[\s\S]*?verifyPassword\(password, dummyPasswordHash\)/.test(dataStore),
    "데이터 파일은 소유자만 읽고, 없는 아이디도 해시 검사를 거친다"],
  [/function deleteChannel\([\s\S]*?deleteRoomTable\(room\.id\); deleteRoomAi\(room\.id\)[\s\S]*?delete keys\[channelId\]/.test(dataStore)
    && /case "channel:remove-room"[\s\S]*?discardRoomState\(message\.roomId\)/.test(server) && /case "channel:delete"[\s\S]*?discardRoomState\(room\.id\)/.test(server),
    "채널·방을 지우면 화이트보드·AI 문서·API 키까지 지우고 보던 문서를 저장 없이 버린다"],
  [(() => {
    // :name: 치환이 href 안까지 들어가 속성을 끊었고, 일반 객체 맵이라 :constructor: 도 치환됐다.
    try {
      const pick = (name) => app.match(new RegExp(`function ${name}\\b[\\s\\S]*?\\n\\}`))?.[0];
      const fns = new Function(`const escapeHtmlText = (v) => String(v).replace(/"/g, "&quot;");
        ${pick("replaceCustomEmoji")}\n${pick("emojiMapOf")}\nreturn { replaceCustomEmoji, emojiMapOf };`)();
      const map = fns.emojiMapOf({ emojis: [{ name: "smile", url: "/uploads/s.png" }] });
      const link = fns.replaceCustomEmoji('<a href="https://x.com/:smile:" target="_blank" rel="noopener">go :smile:</a>', map);
      return link.startsWith('<a href="https://x.com/:smile:" target="_blank" rel="noopener">go <img')
        && fns.replaceCustomEmoji(":constructor: :toString:", map) === ":constructor: :toString:";
    } catch { return false; }
  })(), "커스텀 이모지는 태그 밖 글자만 바꾸고 상속 속성 이름을 이모지로 보지 않는다 (runtime)"],
  [/function renderMarkdown\([^)]*\) \{[\s\S]{0,300}\.replace\(\/\[\\u0000-\\u0002\]\/g, ""\)/.test(app)
    && /const blk = codeMatch && codeBlocks\[Number\(codeMatch\[1\]\)\];\s*if \(blk\)/.test(app)
    && app.split("(https?:\\/\\/(?:[^\\s)\\u0001\\u0002]|\\u0001X\\d+\\u0001)+)").length === 3
    && /function inlineChat\([^)]*\) \{\n[^\n]*\.replace\(\/\[\\u0000-\\u0002\]\/g, ""\)/.test(app),
    "마크다운 렌더러가 자리표시자 문자를 입력에서 지우고 링크 주소에 삼키지 않는다"],
  [(() => {
    // OT 기록이 무한히 쌓이면 큰 삽입·삭제 반복으로 메모리를 채운다 — 개수·글자 수로 자른다.
    try {
      const src = server.match(/const OT_HISTORY_MAX_OPS[\s\S]*?\nfunction trimOpHistory\(history, maxChars = OT_HISTORY_MAX_CHARS\) \{[\s\S]*?\n\}/)?.[0];
      const trim = new Function(`${src.replace(/const OT_HISTORY_MAX_CHARS = \d+;/, "const OT_HISTORY_MAX_CHARS = 1000000;")}\nreturn trimOpHistory;`)();
      const many = Array.from({ length: 600 }, () => [1]);
      const big = [["x".repeat(600000)], ["y".repeat(600000)], [3]];
      const huge = [["z".repeat(2000000)]];
      const junk = Array.from({ length: 10 }, () => Array(300000).fill(1)); // 글자 없는 컴포넌트 더미도 크기로 센다
      return trim(junk) === 7 && trim(many) === 100 && many.length === 500 && trim(big) === 1 && big.length === 2 && trim(huge) === 0 && huge.length === 1;
    } catch { return false; }
  })(), "OT 기록은 개수·글자 수 상한으로 앞을 잘라 낸다 (runtime)"],
  [/d\.base \+= trimOpHistory\(d\.history\)/.test(server) && /if \(sentRev < d\.base\) \{ resync\(/.test(server)
    && /h\.base \+= trimOpHistory\(h\.ops, TABLE_NOTE_OT_MAX_CHARS\)/.test(server) && !/rev: d\.history\.length/.test(server),
    "메모·메모지가 잘린 기록보다 옛 rev 를 전체 상태로 다시 맞춘다"],
  [(() => {
    // AI방 그림판 참조: 획을 PNG 로 그린다(지우개는 그 레이어만, 숨긴 레이어 제외). 터무니없는 문서도 멈추지 않고 생략으로 끝난다.
    try {
      const zlib = require("node:zlib");
      const { rasterizeDrawDoc } = require("../data-store.js");
      const { png, width, height, images, skipped } = rasterizeDrawDoc({ width: 200, height: 200, layers: [
        { visible: true, strokes: [
          { tool: "pen", color: "#ff0000", size: 20, points: [[20, 100], [180, 100]] },
          { tool: "eraser", color: "#000", size: 20, points: [[100, 100]] },
          { tool: "image", src: "data:image/png;base64,bm90LWFuLWltYWdl", x: 0, y: 0, w: 10, h: 10 },
        ] },
        { visible: false, strokes: [{ tool: "pen", color: "#0000ff", size: 20, points: [[100, 50], [120, 50]] }] },
      ] });
      const at = png.indexOf("IDAT");
      const raw = zlib.inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
      const px = (x, y) => [...raw.subarray(y * (width * 3 + 1) + 1 + x * 3, y * (width * 3 + 1) + 4 + x * 3)].join(",");
      const huge = rasterizeDrawDoc({ width: 4000, height: 4000, layers: [{ strokes: [
        { tool: "pen", size: NaN, color: "rgb(1,2)", points: [[NaN, 1], [1e308, -1e308], [0, 0]] },
        ...Array(30).fill({ tool: "pen", size: 300, points: Array.from({ length: 8000 }, (_, i) => [i % 2 ? 0 : 4000, i / 2]) }),
        { tool: "pen", size: 4, points: [[0, 0]] }, // 무거운 획 뒤의 가벼운 획은 그린다
      ] }] });
      // 채우기 = 붙인 PNG(2×2 초록, Sub·Paeth 필터 줄) → 레이어에 획 순서대로 그려 넣고 뒤의 지우개가 그 위를 지운다
      const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); return Buffer.concat([l, Buffer.from(t), d, Buffer.alloc(4)]); };
      const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
      const fillPng = Buffer.concat([png.subarray(0, 8), chunk("IHDR", ihdr),
        chunk("IDAT", zlib.deflateSync(Buffer.from([1, 0, 255, 0, 255, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0]))), chunk("IEND", Buffer.alloc(0))]);
      const filled = rasterizeDrawDoc({ width: 200, height: 200, layers: [{ strokes: [
        { tool: "image", src: `data:image/png;base64,${fillPng.toString("base64")}`, x: 0, y: 0, w: 200, h: 200 },
        { tool: "eraser", color: "#000", size: 20, points: [[150, 150]] },
      ] }] });
      const fat = filled.png.indexOf("IDAT");
      const fraw = zlib.inflateSync(filled.png.subarray(fat + 4, fat + 4 + filled.png.readUInt32BE(fat - 4)));
      const fpx = (x, y) => [...fraw.subarray(y * 601 + 1 + x * 3, y * 601 + 4 + x * 3)].join(",");
      return png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        && png.readUInt32BE(16) === 200 && png.readUInt32BE(20) === 200 && width === 200 && height === 200
        && px(40, 100) === "255,0,0" && px(100, 100) === "255,255,255" && px(100, 50) === "255,255,255" && px(40, 150) === "255,255,255"
        && images.length === 0 && skipped === 1 && huge.width === 1024 && huge.truncated === 30
        && fpx(50, 50) === "0,255,0" && fpx(150, 50) === "0,255,0" && fpx(50, 150) === "0,255,0" && fpx(150, 150) === "255,255,255"
        && filled.images.length === 0 && filled.skipped === 0;
    } catch { return false; }
  })(), "AI방 그림판 참조: 획·채우기(PNG)를 그리고 지우개·숨긴 레이어·작업량 상한을 지킨다 (runtime)"],
];

for (const [ok, label] of reviews) {
  if (!ok) {
    failed = true;
    console.error(`review failed: ${label}`);
  } else {
    console.log(`review: ${label}`);
  }
}

if (failed) process.exit(1);
