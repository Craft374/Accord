// ===== 진단 · 클라이언트 로그 =====
function bindClientDiagnostics() {
  window.addEventListener("error", (event) => {
    recordClientError("window-error", event.message || "unknown error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    recordClientError("unhandled-rejection", event.reason?.message || String(event.reason || "unknown rejection"));
  });
}

function bindScreenTestDiagnostics() {
  if (!desktop.isDesktop || typeof desktop.onScreenTestLog !== "function") return;
  desktop.onScreenTestLog((payload) => {
    addClientLog("info", payload?.event || "minimal-screen-test-log", payload?.detail || "");
  });
}

async function openMinimalScreenTest() {
  if (!desktop.isDesktop || typeof desktop.openScreenTestWindow !== "function") {
    setMessage("최소 화면 테스트는 데스크톱 앱에서만 사용할 수 있습니다.");
    return;
  }
  try {
    logClientEvent("minimal-screen-test-request", [
      `electron=${desktop.electronVersion || "-"}`,
      `captureMode=separate-window`,
      `preview=not used`,
      `probe=not used`,
      `webRtc=not used`,
    ].join(" "));
    await desktop.openScreenTestWindow();
    setMessage("최소 화면 테스트 창을 열었습니다. 닫으려면 테스트 창에서 Esc를 누르세요.");
  } catch (error) {
    recordClientError("minimal-screen-test-open-failed", getErrorText(error));
    setMessage(error.message || "최소 화면 테스트를 열지 못했습니다.");
  }
}

async function copyDiagnostics() {
  const text = buildDiagnosticsText();
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      copyTextWithFallback(text);
    }
    setMessage("진단 정보를 복사했습니다.");
  } catch (error) {
    copyTextWithFallback(text);
    setMessage("진단 정보를 복사했습니다.");
  }
}

async function copyClientLogs() {
  const text = getClientLogText();
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else copyTextWithFallback(text);
  } catch {
    copyTextWithFallback(text);
  }
  setMessage("진단 로그를 복사했습니다.");
}

function clearClientLogs() {
  state.clientLogs = [];
  renderClientLogs();
  setMessage("진단 로그를 지웠습니다.");
}

function addClientLog(level, event, detail = "") {
  const entry = {
    at: new Date().toISOString(),
    session: state.callSessionId || "",
    level,
    event: String(event || "").slice(0, 80),
    detail: getLogDetail(detail, 3000),
  };
  state.clientLogs.push(entry);
  if (state.clientLogs.length > 500) state.clientLogs.splice(0, state.clientLogs.length - 500);
  renderClientLogs();
}

function renderClientLogs() {
  if (!dom.clientLogOutput) return;
  dom.clientLogOutput.textContent = getClientLogText() || "로그 없음";
}

function getClientLogText() {
  return state.clientLogs
    .map((entry) => `[${entry.at}] ${entry.level.toUpperCase()}${entry.session ? ` sid=${entry.session}` : ""} ${entry.event}${entry.detail ? ` ${entry.detail}` : ""}`)
    .join("\n");
}

function copyTextWithFallback(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  return copied;
}

async function writeTextToClipboard(text) {
  if (window.voiceDesktop?.copyText) {
    const result = await window.voiceDesktop.copyText(String(text || ""));
    if (result?.ok) return;
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(String(text || ""));
    return;
  }
  if (!copyTextWithFallback(String(text || ""))) throw new Error("copy failed");
}

function buildDiagnosticsText() {
  const lines = [
    `Accord server=${withBuildCommit(state.config.version || "-")} client=${clientVersionLabel()}`,
    `time=${new Date().toISOString()}`,
    `session=${state.callSessionId || "-"}`,
    getClientEnvironmentSummary(),
    `socket=${getSocketStateText()}`,
    `security=${dom.statSecurity?.textContent || "-"}`,
    `connection=${dom.statConnection?.textContent || "-"}`,
    `ice=${getIceServerSummary()}`,
    `quality=${dom.statHealth?.textContent || "-"}`,
    `screen=${dom.statScreenShare?.textContent || "-"}`,
    `screenSetup=${[
      `captureMode=${state.screenCaptureMode}`,
      `captureMethod=${state.screenCaptureMethod || "-"}`,
      `electron=${desktop.electronVersion || state.screenDesktopDiagnostics?.electronVersion || "-"}`,
      `resolution=${state.screenResolution}`,
      `fps=${state.screenFps}`,
      getScreenPreviewDebugText(),
      getScreenProbeDebugText(),
      getScreenCaptureSourceText(),
      getScreenCaptureSizeComparisonText(),
      `requested=${formatCompactJson(state.screenCaptureRequested)}`,
      state.screenStats.bottleneck || "bottleneck=pending",
    ].join(" ")}`,
    `screenDesktop=${getScreenDesktopDiagnosticsText()}`,
    `input=${dom.statInput?.textContent || "-"}`,
    `setup=${dom.statSetup?.textContent || "-"}`,
    getCallDebugSummary(),
    `recentErrors=${state.recentErrors.map((item) => item.text).join(" | ") || "-"}`,
    `logCount=${state.clientLogs.length}`,
  ];

  for (const peer of state.peers.values()) {
    lines.push(makePeerDebugDetail(peer, "peer"));
  }
  return lines.join("\n");
}

function getLogDetail(detail, limit = 1000) {
  let text = "";
  if (detail instanceof Error) {
    text = detail.stack || detail.message || String(detail);
  } else if (typeof detail === "object" && detail !== null) {
    try {
      text = JSON.stringify(detail);
    } catch {
      text = String(detail);
    }
  } else {
    text = String(detail || "");
  }
  return text.replace(/\s+/g, " ").slice(0, limit);
}

function getErrorDetail(error) {
  return getLogDetail(error instanceof Error ? error : error?.stack || error?.message || error, 3000);
}

function getSocketStateText() {
  const stateText = ["connecting", "open", "closing", "closed"][state.socket?.readyState ?? 3] || "unknown";
  return `${stateText} ${serverUrl}`;
}

function getClientEnvironmentSummary() {
  return [
    `desktop=${desktop.isDesktop ? desktop.platform || "unknown" : "web"}`,
    `secure=${window.isSecureContext ? "1" : "0"}`,
    `protocol=${location.protocol}`,
    `host=${location.host}`,
    `devicePixelRatio=${window.devicePixelRatio || 1}`,
    `ua=${navigator.userAgent || ""}`,
  ].join(" ");
}

function getIceServerSummary() {
  const servers = state.config.iceServers || [];
  const counts = { stun: 0, turn: 0, turns: 0, other: 0 };
  const urls = [];
  let turnUsername = false;
  let turnCredential = false;

  for (const server of servers) {
    const serverUrls = Array.isArray(server.urls) ? server.urls : [server.urls];
    for (const rawUrl of serverUrls) {
      const url = String(rawUrl || "");
      if (!url) continue;
      const lower = url.toLowerCase();
      if (lower.startsWith("stun:")) counts.stun += 1;
      else if (lower.startsWith("turns:")) counts.turns += 1;
      else if (lower.startsWith("turn:")) counts.turn += 1;
      else counts.other += 1;
      urls.push(url.replace(/([?&]credential=)[^&]+/i, "$1hidden"));
    }
    if (server.username) turnUsername = true;
    if (server.credential) turnCredential = true;
  }

  return [
    `servers=${servers.length}`,
    `stun=${counts.stun}`,
    `turn=${counts.turn}`,
    `turns=${counts.turns}`,
    `other=${counts.other}`,
    `username=${turnUsername ? "set" : "empty"}`,
    `credential=${turnCredential ? "set" : "empty"}`,
    `urls=${urls.join(",") || "none"}`,
  ].join(" ");
}

function hasTurnServer() {
  if (state.config.turnConfigured) return true;
  return (state.config.iceServers || []).some((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some((url) => String(url || "").toLowerCase().startsWith("turn:") || String(url || "").toLowerCase().startsWith("turns:"));
  });
}

function recordClientError(event, detail = "") {
  const text = `${event}: ${getLogDetail(detail, 600)}`;
  state.lastErrorAt = Date.now();
  state.recentErrors.unshift({ at: state.lastErrorAt, text });
  state.recentErrors = state.recentErrors.slice(0, 6);
  updateLastErrorLabel();
  addClientLog("error", event, detail);
  console.warn(text);
  logClientEvent(event, detail, { local: false });
}

function updateLastErrorLabel() {
  const latest = state.recentErrors[0]?.text || "-";
  setCompactStat(dom.statLastError, latest);
}

function makePeerDebugDetail(peer, prefix = "") {
  if (!peer) return prefix;
  const senders = ["mic", "system", "screen"].map((role) => {
    const sender = peer.senders?.[role];
    const track = sender?.track;
    return `${role}:${track ? `${track.kind}/${track.readyState}/${track.enabled ? "on" : "off"}` : "none"}`;
  }).join(",");
  const remote = ["mic", "system", "screen"].map((role) => {
    const track = peer.remote?.[role]?.track;
    return `${role}:${track ? track.readyState : "none"}`;
  }).join(",");
  return [
    prefix,
    `peer=${peer.name || peer.id}`,
    `pc=${peer.pc.connectionState}`,
    `ice=${peer.pc.iceConnectionState}`,
    `sig=${peer.pc.signalingState}`,
    getCandidateCountText(peer),
    `senders=${senders}`,
    `remote=${remote}`,
  ].filter(Boolean).join(" ");
}

function getTrackDebugText(track) {
  if (!track) return "none";
  const settings = track.getSettings?.() || {};
  return [
    track.kind,
    track.readyState,
    track.enabled ? "on" : "off",
    settings.width && settings.height ? `${settings.width}x${settings.height}` : "",
    settings.frameRate ? `${settings.frameRate}fps` : "",
    settings.displaySurface ? `surface=${settings.displaySurface}` : "",
  ].filter(Boolean).join("/");
}

function getCallDebugSummary() {
  return [
    `room=${state.currentRoom?.id || "none"}`,
    `peers=${state.peers.size}`,
    `mic=${state.micTrack?.readyState || "none"}`,
    `system=${state.systemTrack?.readyState || "none"}`,
    `screen=${state.screenTrack?.readyState || "none"}`,
    `secure=${window.isSecureContext ? "1" : "0"}`,
    `turn=${hasTurnServer() ? "1" : "0"}`,
  ].join(" ");
}

async function setDesktopScreenShareActive(active) {
  if (!desktop.isDesktop || typeof desktop.setScreenShareActive !== "function") return;
  await desktop.setScreenShareActive(Boolean(active)).catch((error) => {
    logClientEvent("screen-power-save-error", error.message || String(error));
  });
}

function logClientEvent(event, detail = "", { local = true } = {}) {
  if (local) addClientLog("info", event, detail);
  const payload = {
    type: "client-log",
    session: state.callSessionId || "",
    event: String(event || "").slice(0, 80),
    detail: getLogDetail(detail, 500),
  };
  if (state.socket?.readyState === WebSocket.OPEN) {
    state.socket.send(JSON.stringify(payload));
  }
}
