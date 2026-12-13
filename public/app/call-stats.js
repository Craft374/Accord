// ===== 통화 통계 · 품질 표시 =====
async function updateStats() {
  let sendBps = 0;
  let receiveBps = 0;
  let rttTotal = 0;
  let rttCount = 0;
  let jitterTotal = 0;
  let jitterCount = 0;
  let bufferTotal = 0;
  let bufferCount = 0;
  let concealedSamples = 0;
  let totalSamples = 0;
  let audioLevelTotal = 0;
  let audioLevelCount = 0;
  let packetsLost = 0;
  let packetsReceived = 0;
  let codec = "";
  let screenSendBps = 0;
  let screenReceiveBps = 0;
  let screenBytesSent = 0;
  let screenBytesReceived = 0;
  let screenSenderFps = 0;
  let screenSourceFps = 0; // 캡처 트랙이 송신기에 넘긴 fps(media-source 통계) — 인코딩 전 단계
  let screenReceiverFps = 0;
  let screenFramesEncoded = 0;
  let screenFramesSent = 0;
  let screenFramesDecoded = 0;
  let screenFramesDropped = 0;
  let screenFreezeCount = 0;
  let screenJitterBufferMs = 0; // 받는 쪽: 프레임이 지터버퍼에 머문 평균 시간
  let screenProcessingMs = 0; // 받는 쪽: 첫 패킷 수신 → 디코드 완료 평균(지터버퍼 + 디코드)
  let screenSendDelayMs = 0; // 보내는 쪽: 패킷이 송신 대기열(페이서)에 머문 평균 시간
  let screenHugeFrames = 0;
  let screenQpSum = 0;
  let screenBytesSentDelta = 0;
  let screenFramesEncodedDelta = 0;
  let screenFramesSentDelta = 0;
  let screenQpSumDelta = 0;
  let screenEncodeTimeDelta = 0;
  let screenKeyFramesDelta = 0;
  let screenPliDelta = 0; // 받는 쪽이 키프레임을 다시 요청한 횟수(PLI+FIR) — 패킷 손실 신호
  let screenNackDelta = 0;
  let screenResolutionChanges = 0;
  let screenEncodedSize = "";
  let screenQualityDurations = {};
  const screenQualityReasons = new Set();
  const screenEncoders = new Set();
  const screenPowerEfficientEncoders = new Set();
  const screenSenderDiagnostics = [];
  const processedScreenOutboundReports = new Set();
  let screenOutboundReportCount = 0;
  let candidateText = "";

  const processScreenOutboundReport = (peer, report, now, source, stats) => {
    if (!isVideoOutboundReport(report)) return;
    const reportKey = `${peer.id}:${report.id}`;
    if (processedScreenOutboundReports.has(reportKey)) return;
    processedScreenOutboundReports.add(reportKey);
    screenOutboundReportCount += 1;
    const bytesSent = Number(report.bytesSent || 0);
    const framesEncoded = Number(report.framesEncoded || 0);
    const framesSent = Number(report.framesSent || 0);
    const qpSum = Number(report.qpSum || 0);
    const totalEncodeTime = Number(report.totalEncodeTime || 0);
    screenBytesSent += bytesSent;
    screenSendBps += getBitrate(`${peer.id}:${report.id}:video`, bytesSent, now);
    screenSenderFps = Math.max(screenSenderFps, Number(report.framesPerSecond || 0));
    screenSourceFps = Math.max(screenSourceFps, Number(stats.get(report.mediaSourceId)?.framesPerSecond || 0));
    screenFramesEncoded += framesEncoded;
    screenFramesSent += framesSent;
    screenHugeFrames += Number(report.hugeFramesSent || 0);
    screenQpSum += qpSum;
    screenBytesSentDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-bytesSent`, bytesSent);
    screenFramesEncodedDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-framesEncoded`, framesEncoded);
    screenFramesSentDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-framesSent`, framesSent);
    screenQpSumDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-qpSum`, qpSum);
    screenEncodeTimeDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-totalEncodeTime`, totalEncodeTime);
    screenKeyFramesDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-keyFrames`, Number(report.keyFramesEncoded || 0));
    screenPliDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-pli`, Number(report.pliCount || 0) + Number(report.firCount || 0));
    screenNackDelta += getStatsCounterDelta(`${peer.id}:${report.id}:screen-nack`, Number(report.nackCount || 0));
    const sendDelay = getCounterAverageDelta(`${peer.id}:${report.id}:screen-send-delay`, Number(report.totalPacketSendDelay || 0), Number(report.packetsSent || 0));
    screenSendDelayMs = Math.max(screenSendDelayMs, (sendDelay || 0) * 1000);
    screenResolutionChanges += Number(report.qualityLimitationResolutionChanges || 0);
    if (report.frameWidth) screenEncodedSize = `${report.frameWidth}x${report.frameHeight}`;
    if (report.qualityLimitationReason) screenQualityReasons.add(report.qualityLimitationReason);
    addQualityLimitationDurations(screenQualityDurations, report.qualityLimitationDurations);
    if (report.encoderImplementation) screenEncoders.add(report.encoderImplementation);
    if (typeof report.powerEfficientEncoder === "boolean") screenPowerEfficientEncoders.add(String(report.powerEfficientEncoder));
    if (source) screenSenderDiagnostics.push(`peer=${peer.name || peer.id} stats=${source}`);
  };

  for (const peer of state.peers.values()) {
    const now = Date.now();
    if (state.screenSharing) {
      screenSenderDiagnostics.push(getScreenSenderDiagnostic(peer));
      const sender = peer.senders?.screen;
      if (sender?.getStats) {
        try {
          const senderStats = await sender.getStats();
          senderStats.forEach((report) => processScreenOutboundReport(peer, report, now, "sender.getStats", senderStats));
        } catch (error) {
          screenSenderDiagnostics.push(`peer=${peer.name || peer.id} senderStatsError=${getErrorText(error)}`);
        }
      } else if (sender) {
        screenSenderDiagnostics.push(`peer=${peer.name || peer.id} senderStatsApi=missing`);
      }
    }

    const stats = await peer.pc.getStats();

    stats.forEach((report) => {
      if (report.type === "outbound-rtp" && report.kind === "audio") {
        sendBps += getBitrate(`${peer.id}:${report.id}`, report.bytesSent, now);
      }
      processScreenOutboundReport(peer, report, now, "pc.getStats", stats);
      if (report.type === "inbound-rtp" && report.kind === "audio") {
        receiveBps += getBitrate(`${peer.id}:${report.id}`, report.bytesReceived, now);
        packetsLost += report.packetsLost || 0;
        packetsReceived += report.packetsReceived || 0;
        const concealDelta = getCounterDelta(`${peer.id}:${report.id}:conceal`, report.concealedSamples || 0, report.totalSamplesReceived || 0);
        concealedSamples += concealDelta.value;
        totalSamples += concealDelta.count;
        if (typeof report.audioLevel === "number") {
          audioLevelTotal += report.audioLevel;
          audioLevelCount += 1;
        }
        if (
          typeof report.jitterBufferDelay === "number" &&
          typeof report.jitterBufferEmittedCount === "number" &&
          report.jitterBufferEmittedCount > 0
        ) {
          const bufferSeconds = getCounterAverageDelta(
            `${peer.id}:${report.id}:jitter-buffer`,
            report.jitterBufferDelay,
            report.jitterBufferEmittedCount,
          );
          if (typeof bufferSeconds === "number") {
            const bufferMs = bufferSeconds * 1000;
            bufferTotal += bufferMs;
            bufferCount += 1;
            handleLatencySample(peer, bufferMs);
          }
        }
        if (typeof report.jitter === "number") {
          jitterTotal += report.jitter;
          jitterCount += 1;
        }
        const codecReport = stats.get(report.codecId);
        if (codecReport?.mimeType) codec = codecReport.mimeType.replace("audio/", "");
      }
      if (report.type === "inbound-rtp" && report.kind === "video") {
        screenBytesReceived += Number(report.bytesReceived || 0);
        screenReceiveBps += getBitrate(`${peer.id}:${report.id}:video`, report.bytesReceived || 0, now);
        screenReceiverFps = Math.max(screenReceiverFps, Number(report.framesPerSecond || 0));
        screenFramesDecoded += Number(report.framesDecoded || 0);
        screenFramesDropped += Number(report.framesDropped || 0);
        screenFreezeCount += Number(report.freezeCount || 0);
        const jitterBuffer = getCounterAverageDelta(`${peer.id}:${report.id}:video-jitter-buffer`, Number(report.jitterBufferDelay || 0), Number(report.jitterBufferEmittedCount || 0));
        const processing = getCounterAverageDelta(`${peer.id}:${report.id}:video-processing`, Number(report.totalProcessingDelay || 0), Number(report.framesDecoded || 0));
        screenJitterBufferMs = Math.max(screenJitterBufferMs, (jitterBuffer || 0) * 1000);
        screenProcessingMs = Math.max(screenProcessingMs, (processing || 0) * 1000);
        // 화면 보기 왼쪽 위 표시용(정지 화면이라 새 프레임이 없으면 직전 값을 그대로 둔다)
        if (peer.remote.screen && processing !== null) peer.remote.screen.receiveDelayMs = processing * 1000;
      }
      if (report.type === "candidate-pair" && report.state === "succeeded" && typeof report.currentRoundTripTime === "number") {
        rttTotal += report.currentRoundTripTime;
        rttCount += 1;
        const local = stats.get(report.localCandidateId);
        const remote = stats.get(report.remoteCandidateId);
        if (!candidateText && local && remote) {
          candidateText = `${peer.name} ${formatCandidate(local)} -> ${formatCandidate(remote)}`;
        }
      }
      if (report.type === "remote-inbound-rtp" && typeof report.roundTripTime === "number") {
        rttTotal += report.roundTripTime;
        rttCount += 1;
      }
    });
  }

  dom.statSend.textContent = `${Math.round(sendBps / 1000)} kbps`;
  dom.statReceive.textContent = `${Math.round(receiveBps / 1000)} kbps`;
  dom.statRtt.textContent = rttCount ? `${Math.round((rttTotal / rttCount) * 1000)} ms` : "-";
  dom.statJitter.textContent = jitterCount ? `${Math.round((jitterTotal / jitterCount) * 1000)} ms` : "-";
  const totalPackets = packetsLost + packetsReceived;
  const lossPercent = totalPackets ? (packetsLost / totalPackets) * 100 : 0;
  const concealPercent = totalSamples ? (concealedSamples / totalSamples) * 100 : 0;
  const bufferMs = bufferCount ? bufferTotal / bufferCount : 0;
  const levelPercent = audioLevelCount ? (audioLevelTotal / audioLevelCount) * 100 : 0;
  const sendLevelPercent = Math.round((state.liveEchoGuard.sendMicLevel || 0) * 100);
  setCompactStat(dom.statLoss, totalPackets ? `${((packetsLost / totalPackets) * 100).toFixed(1)}%` : "-");
  setCompactStat(dom.statCodec, codec || "-");
  setCompactStat(dom.statBuffer, bufferCount ? `${Math.round(bufferMs)} ms` : "-");
  setCompactStat(dom.statConcealment, totalSamples ? `${concealPercent.toFixed(1)}%` : "-");
  setCompactStat(dom.statAudioLevel, audioLevelCount
    ? `수신 ${Math.round(levelPercent)}% / 송신 ${sendLevelPercent}%`
    : `송신 ${sendLevelPercent}%`);
  dom.statProcessing.textContent = getProcessingText(state.rawMicTrack?.getSettings?.() || {});
  dom.statProcessing.title = dom.statProcessing.textContent;
  state.screenStats.capture = getScreenCaptureStatsText();
  state.screenStats.sender = screenSendBps || screenBytesSent || screenFramesEncoded || screenSenderFps || screenQpSum
    ? [
      `sender bitrate=${Math.round(screenSendBps / 1000)}kbps`,
      `bytesSent=${screenBytesSent}`,
      `bytesDelta=${screenBytesSentDelta}`,
      `sourceFps=${Math.round(screenSourceFps)}`,
      `framesPerSecond=${Math.round(screenSenderFps) || 0}`,
      `framesEncoded=${screenFramesEncoded}`,
      `framesEncodedDelta=${screenFramesEncodedDelta}`,
      screenFramesSent ? `framesSent=${screenFramesSent}` : "",
      screenFramesSentDelta ? `framesSentDelta=${screenFramesSentDelta}` : "",
      screenHugeFrames ? `hugeFramesSent=${screenHugeFrames}` : "",
      `qpSum=${screenQpSum}`,
      screenQpSumDelta ? `qpSumDelta=${screenQpSumDelta}` : "",
      screenEncodeTimeDelta ? `encodeTimeDelta=${screenEncodeTimeDelta.toFixed(3)}s` : "",
      screenEncodedSize ? `encodedSize=${screenEncodedSize}` : "",
      `keyFramesDelta=${screenKeyFramesDelta} pliDelta=${screenPliDelta} nackDelta=${screenNackDelta}`,
      `sendDelay=${Math.round(screenSendDelayMs)}ms`,
      screenResolutionChanges ? `qualityResolutionChanges=${screenResolutionChanges}` : "",
      screenQualityReasons.size ? `qualityLimitationReason=${[...screenQualityReasons].join("+")}` : "",
      formatQualityLimitationDurations(screenQualityDurations),
      screenEncoders.size ? `encoderImplementation=${[...screenEncoders].join("+")}` : "",
      screenPowerEfficientEncoders.size ? `powerEfficientEncoder=${[...screenPowerEfficientEncoders].join("+")}` : "",
    ].filter(Boolean).join(" ")
    : getScreenSenderUnavailableText(screenSenderDiagnostics);
  state.screenStats.receiver = screenReceiveBps || screenBytesReceived || screenFramesDecoded || screenFramesDropped || screenFreezeCount
    ? `receiver bitrate=${Math.round(screenReceiveBps / 1000)}kbps bytesReceived=${screenBytesReceived} framesPerSecond=${Math.round(screenReceiverFps) || 0} framesDecoded=${screenFramesDecoded} framesDropped=${screenFramesDropped} freezeCount=${screenFreezeCount} jitterBuffer=${Math.round(screenJitterBufferMs)}ms processing=${Math.round(screenProcessingMs)}ms`
    : "";
  state.screenStats.bottleneck = getScreenBottleneckText(screenSenderFps, screenOutboundReportCount, screenSourceFps);
  updateScreenStatsLabel();
  logScreenShareStatsIfNeeded();
  updateConnectionStatsLabel({ candidateText, sendBps, receiveBps });
  checkMediaByteFlow({ sendBps, receiveBps, candidateText });
  handleScreenSenderPerformance(screenSenderFps);
  // GPU 인코더를 못 잡고 CPU(OpenH264 등)로 인코딩하면 4K에서 fps가 크게 떨어진다(9/14 1080p=GPU, 9/15 4K60=OpenH264).
  // 4K는 시작 직후 대역폭이 오르는 동안 잠깐(약 20초) CPU로 갔다가 GPU로 돌아오기도 해서, 30초 넘게 이어질 때만 알린다.
  const softwareEncoding = state.screenSharing && state.screenSource === "screen" && screenPowerEfficientEncoders.has("false");
  state.screenSoftwareEncodeStrikes = softwareEncoding ? state.screenSoftwareEncodeStrikes + 1 : 0;
  if (state.screenSoftwareEncodeStrikes === 30) {
    const encoder = [...screenEncoders].join("+") || "software";
    logClientEvent("screen-software-encoder", `${encoder} ${getScreenCaptureStatsText()}`);
    setMessage(`화면 공유를 GPU가 아닌 CPU(${encoder})로 인코딩하고 있어 끊길 수 있습니다. 해상도나 fps를 낮추면 GPU 인코더로 바뀔 수 있습니다.`);
  }
  const health = getQualityHealthText({
    receiveBps,
    rttMs: rttCount ? (rttTotal / rttCount) * 1000 : 0,
    jitterMs: jitterCount ? (jitterTotal / jitterCount) * 1000 : 0,
    bufferMs,
    lossPercent,
    concealPercent,
    levelPercent,
  });
  setCompactStat(dom.statHealth, health);
  if (dom.qualitySummary) {
    const sendText = `${Math.round(sendBps / 1000)}↑`;
    const receiveText = `${Math.round(receiveBps / 1000)}↓`;
    const rttText = rttCount ? `${Math.round((rttTotal / rttCount) * 1000)}ms` : "-";
    dom.qualitySummary.textContent = `${sendText} ${receiveText} ${rttText} ${health}`;
  }
}

function getScreenCaptureStatsText() {
  const settings = state.screenTrack?.getSettings?.();
  if (!settings) return "";
  const width = Math.round(Number(settings.width || 0));
  const height = Math.round(Number(settings.height || 0));
  const frameRate = Math.round(Number(settings.frameRate || 0));
  const size = width && height ? `${width}x${height}` : "크기 확인";
  const probeFps = Number(state.screenCaptureProbe?.fps || 0);
  const probeText = state.screenProbeEnabled ? ` captureProbe=${probeFps.toFixed(1)}fps` : " captureProbe=off";
  const probeMethod = state.screenCaptureProbe?.method ? ` probe=${state.screenCaptureProbe.method}` : "";
  return `캡처 ${size}${frameRate ? ` ${frameRate}fps` : ""}${probeText}${probeMethod} ${getScreenPreviewDebugText()} ${getScreenProbeDebugText()}`;
}

function updateScreenStatsLabel() {
  const parts = [
    state.screenStats.capture,
    state.screenStats.sender,
    state.screenStats.receiver,
    state.screenStats.bottleneck,
  ].filter(Boolean);
  setCompactStat(dom.statScreenShare, parts.length ? parts.join(" / ") : "-");
}

function scheduleScreenShareStatsLog(event) {
  window.setTimeout(() => {
    if (!hasAnyScreenShareStats()) return;
    logScreenShareStats(event);
  }, 5000);
}

function logScreenShareStatsIfNeeded() {
  if (!hasAnyScreenShareStats()) {
    state.lastScreenStatsLogAt = 0;
    return;
  }
  const now = Date.now();
  if (now - state.lastScreenStatsLogAt < 5000) return;
  logScreenShareStats("screen-stats");
}

function logScreenShareStats(event) {
  if (!hasAnyScreenShareStats()) return;
  state.lastScreenStatsLogAt = Date.now();
  logClientEvent(event, [
    `captureMode=${state.screenCaptureMode}`,
    `captureMethod=${state.screenCaptureMethod || "-"}`,
    `electron=${desktop.electronVersion || state.screenDesktopDiagnostics?.electronVersion || "-"}`,
    `resolutionSetting=${state.screenResolution}`,
    `fpsSetting=${state.screenFps}`,
    getScreenPreviewDebugText(),
    getScreenProbeDebugText(),
    getScreenCaptureSourceText(),
    `requested=${formatCompactJson(state.screenCaptureRequested)}`,
    getScreenCaptureStatsText(),
    getScreenCaptureSizeComparisonText(),
    state.screenStats.sender || "sender=-",
    state.screenStats.receiver || "receiver=-",
    state.screenStats.bottleneck || "bottleneck=pending",
    `track=${getTrackDebugText(state.screenTrack)}`,
    `devicePixelRatio=${window.devicePixelRatio || 1}`,
  ].filter(Boolean).join(" / "));
}

function hasAnyScreenShareStats() {
  return state.screenSharing ||
    hasActiveRemoteScreen() ||
    Boolean(state.screenStats.sender) ||
    Boolean(state.screenStats.receiver);
}

function hasActiveRemoteScreen() {
  for (const peer of state.peers.values()) {
    if (peer.remote?.screen?.track?.readyState === "live") return true;
  }
  return false;
}

function handleScreenSenderPerformance(senderFps) {
  if (!state.screenSharing || Number(state.screenFps || 30) < 60) {
    state.screenLowFpsStrikes = 0;
    return;
  }
  if (!senderFps || senderFps >= 45) {
    state.screenLowFpsStrikes = 0;
    return;
  }

  state.screenLowFpsStrikes += 1;
  if (state.screenLowFpsStrikes < 3) return;
  state.screenLowFpsStrikes = 0;
  logClientEvent("screen-low-fps", state.screenStats.sender || getScreenCaptureStatsText());
  // 게임 중엔 저FPS가 계속 이어져 3초마다 토스트가 쌓였다 — 공유 한 번에 한 번만 알린다.
  if (state.screenLowFpsWarned) return;
  state.screenLowFpsWarned = true;
  setMessage("화면공유 60fps 인코딩 FPS가 낮습니다. 끊기면 30fps로 낮추는 게 안정적입니다.");
}

function updateConnectionStatsLabel({ candidateText, sendBps, receiveBps }) {
  const turnText = hasTurnServer() ? "TURN 있음" : "TURN 없음";
  const bytesText = `A ${Math.round(sendBps / 1000)}↑/${Math.round(receiveBps / 1000)}↓`;
  setCompactStat(dom.statConnection, [candidateText, bytesText, turnText].filter(Boolean).join(" / ") || "-");
}

function formatCandidate(candidate) {
  const type = candidate.candidateType || candidate.type || "?";
  const protocol = candidate.protocol || "";
  const address = candidate.address || candidate.ip || "";
  return [type, protocol, address].filter(Boolean).join(":");
}

function isVideoOutboundReport(report) {
  return report?.type === "outbound-rtp" &&
    (report.kind === "video" || report.mediaType === "video") &&
    !report.isRemote;
}

function getScreenSenderDiagnostic(peer) {
  const pc = peer?.pc;
  const pcState = pc
    ? `pc=${pc.connectionState}/${pc.iceConnectionState}/${pc.signalingState}`
    : "pc=none";
  const name = peer?.name || peer?.id || "unknown";
  const sender = peer?.senders?.screen;
  if (!sender) return `peer=${name} screenSender=missing ${pcState}`;
  const track = sender.track;
  if (!track) return `peer=${name} screenSender=no-track ${pcState}`;
  if (track !== state.screenTrack) {
    return `peer=${name} screenSender=track-mismatch senderTrack=${getTrackDebugText(track)} localTrack=${getTrackDebugText(state.screenTrack)} ${pcState}`;
  }
  const connected = pc?.connectionState === "connected" || pc?.iceConnectionState === "connected" || pc?.iceConnectionState === "completed";
  return `peer=${name} screenSender=ok connected=${connected ? "1" : "0"} track=${getTrackDebugText(track)} ${pcState}`;
}

function getScreenSenderUnavailableText(diagnostics) {
  if (!state.screenSharing) return "";
  const reasons = diagnostics.length ? diagnostics.join("; ") : "peer=none";
  return `sender stats unavailable reason=${reasons}`;
}

function getScreenBottleneckText(senderFps, screenOutboundReportCount, sourceFps = 0) {
  if (!state.screenSharing) return "";
  // 캡처 fps: Probe가 꺼져 있으면 media-source 통계(캡처 트랙이 송신기에 넘긴 프레임)로 대신한다.
  const captureFps = Number(state.screenCaptureProbe?.fps || 0) || sourceFps;
  const targetFps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  const lowThreshold = Math.min(45, targetFps * 0.75);
  if (!screenOutboundReportCount) return "bottleneck=pending sender stats unavailable";
  if (!captureFps) return "bottleneck=pending capture fps unavailable";
  if (captureFps < lowThreshold && senderFps < lowThreshold) return "bottleneck=capture-gpu";
  if (captureFps >= lowThreshold && senderFps < lowThreshold) return "bottleneck=encoder-sender";
  if (senderFps >= lowThreshold) return "bottleneck=no-low-fps";
  return "bottleneck=pending";
}

function checkMediaByteFlow({ sendBps, receiveBps, candidateText }) {
  if (!state.currentRoom || ![...state.peers.values()].some(isPeerConnected)) {
    state.mediaZeroHealth.clear();
    return;
  }

  const expectedSend = !state.muted && state.micTrack?.readyState === "live";
  updateMediaZeroStrike("audio-send", expectedSend && sendBps <= 0, `WebRTC connected but audio bytesSent is 0. ${candidateText || getCallDebugSummary()}`);
  updateMediaZeroStrike("audio-receive", state.peers.size > 0 && receiveBps <= 0, `WebRTC connected but audio bytesReceived is 0. ${candidateText || getCallDebugSummary()}`);
}

function updateMediaZeroStrike(key, active, detail) {
  const next = active ? (state.mediaZeroHealth.get(key) || 0) + 1 : 0;
  if (next <= 0) {
    state.mediaZeroHealth.delete(key);
    return;
  }
  state.mediaZeroHealth.set(key, next);
  if (next === 3) recordClientError(`media-${key}-zero`, detail);
}

function handleLatencySample(peer, bufferMs) {
  if (!dom.lowLatencyToggle.checked || !Number.isFinite(bufferMs)) return;
  const previous = state.latencyHealth.get(peer.id) || { high: 0 };
  const high = bufferMs > 30 ? previous.high + 1 : 0;
  state.latencyHealth.set(peer.id, { high });
  if (high < 1) return;

  applyReceiverLatency(peer);
  nudgePlaybackLatency(peer, bufferMs);
  state.latencyHealth.set(peer.id, { high: 0 });
}

function nudgePlaybackLatency(peer, bufferMs = 0) {
  const key = peer.id;
  if (state.latencyNudges.get(key)) return;
  const playbacks = [peer.remote.mic, peer.remote.system].filter(Boolean);
  if (!playbacks.length) return;

  const rate = bufferMs >= 180 ? 1.26 : bufferMs >= 90 ? 1.18 : 1.1;
  const duration = bufferMs >= 180 ? 3000 : bufferMs >= 90 ? 2200 : 1300;
  state.latencyNudges.set(key, true);
  for (const playback of playbacks) {
    try {
      playback.audio.preservesPitch = false;
      playback.audio.playbackRate = rate;
    } catch {}
  }
  window.setTimeout(() => {
    for (const playback of playbacks) {
      try {
        playback.audio.playbackRate = 1;
      } catch {}
    }
    state.latencyNudges.delete(key);
  }, duration);
}

function getQualityHealth(stats) {
  if (!state.currentRoom) return "-";
  if (stats.receiveBps === 0 && state.peers.size > 0) return "수신 없음";
  if (stats.lossPercent >= 5 || stats.concealPercent >= 8) return "손실 높음";
  if (stats.bufferMs >= 180 || stats.rttMs >= 220) return "지연 높음";
  if (stats.jitterMs >= 45) return "지터 높음";
  if (stats.levelPercent > 0 && stats.levelPercent < 1) return "입력 약함";
  return "좋음";
}

function getQualityHealthText(stats) {
  const parts = [getQualityHealth(stats)];
  const repair = getRemoteRepairStatusText();
  const bleed = getBleedSuppressionStatusText();
  if (repair) parts.push(repair);
  if (bleed) parts.push(bleed);
  return parts.join(" / ");
}

function getRemoteRepairStatusText() {
  let missing = 0;
  let silent = 0;
  let screenMissing = 0;
  for (const peer of state.peers.values()) {
    missing = Math.max(missing, peer.remoteMissing?.mic || 0);
    silent = Math.max(silent, peer.remoteSilent?.mic || 0);
    screenMissing = Math.max(screenMissing, peer.remoteMissing?.screen || 0);
  }
  if (silent > 0) return `마이크 무음복구 ${silent}/3`;
  if (missing > 0) return `마이크 수신복구 ${missing}/2`;
  if (screenMissing > 0) return `화면 수신복구 ${screenMissing}/2`;
  return "";
}

function getBleedSuppressionStatusText() {
  return "";
}

function getBitrate(key, bytes, now) {
  const previous = state.previousStats.get(key);
  state.previousStats.set(key, { bytes, now });
  if (!previous) return 0;
  const diff = bytes - previous.bytes;
  const elapsed = now - previous.now;
  return elapsed > 0 ? (diff * 8 * 1000) / elapsed : 0;
}

function getCounterAverageDelta(key, value, count) {
  const previous = state.previousCounters.get(key);
  state.previousCounters.set(key, { value, count });
  if (!previous) return null;
  const valueDiff = value - previous.value;
  const countDiff = count - previous.count;
  if (valueDiff < 0 || countDiff <= 0) return null;
  return valueDiff / countDiff;
}

function getCounterDelta(key, value, count) {
  const previous = state.previousCounters.get(key);
  state.previousCounters.set(key, { value, count });
  if (!previous) return { value: 0, count: 0 };
  return {
    value: Math.max(0, value - previous.value),
    count: Math.max(0, count - previous.count),
  };
}

function getStatsCounterDelta(key, value) {
  const previous = state.previousCounters.get(key);
  state.previousCounters.set(key, { value });
  if (!previous) return 0;
  return Math.max(0, value - previous.value);
}

function addQualityLimitationDurations(target, durations) {
  if (!durations || typeof durations !== "object") return;
  for (const [key, value] of Object.entries(durations)) {
    const numeric = Number(value || 0);
    if (Number.isFinite(numeric) && numeric > 0) target[key] = (target[key] || 0) + numeric;
  }
}

function formatQualityLimitationDurations(durations) {
  const parts = Object.entries(durations)
    .filter(([, value]) => Number(value) > 0)
    .map(([key, value]) => `${key}:${Number(value).toFixed(1)}s`);
  return parts.length ? `qualityLimitationDurations=${parts.join(",")}` : "";
}

function updateTrackStats() {
  const mic = state.rawMicTrack?.getSettings?.() || {};
  const system = state.systemTrack?.getSettings?.() || {};
  const micInputName = dom.inputDeviceSelect.selectedOptions[0]?.textContent || "-";
  const systemInputName = state.systemCaptureKind === "program"
    ? getSelectedProgramAudioLabel()
    : dom.systemInputDeviceSelect.selectedOptions[0]?.textContent || "-";
  const outputName = dom.outputDeviceSelect.selectedOptions[0]?.textContent || "-";
  setCompactStat(dom.statSampleRate, state.systemSharing
    ? `마이크 ${formatSampleRate(mic.sampleRate)} / 컴퓨터 ${formatSampleRate(system.sampleRate)}`
    : formatSampleRate(mic.sampleRate));
  setCompactStat(dom.statChannels, state.systemSharing
    ? `마이크 ${mic.channelCount || "-"}ch / 컴퓨터 ${system.channelCount || "-"}ch`
    : mic.channelCount ? `${mic.channelCount}ch` : "-");
  setCompactStat(dom.statProcessing, getProcessingText(mic));
  const inputText = state.systemSharing
    ? `마이크 ${micInputName} / 컴퓨터 ${systemInputName} / 출력 ${outputName}`
    : `마이크 ${micInputName} / 출력 ${outputName}`;
  setCompactStat(dom.statInput, inputText);
  state.screenStats.capture = getScreenCaptureStatsText();
  updateScreenStatsLabel();
  updateSetupStatus();
  updateSecurityStatus();
}

function setCompactStat(element, text) {
  if (!element) return;
  const value = String(text || "-");
  element.textContent = value;
  element.title = value;
}

function formatSampleRate(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "-";
  if (number >= 1000) return `${Math.round(number / 1000)}kHz`;
  return `${number}Hz`;
}

function getSelectedProgramAudioLabel() {
  const names = getSelectedProgramAudioPids().map((pid) => {
    const item = state.programAudioSources.find((source) => Number(source.pid) === pid);
    return item?.name || `PID ${pid}`;
  });
  if (!names.length) return "선택한 프로그램";
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} 외 ${names.length - 2}개`;
}

function resetStatsView() {
  dom.statSend.textContent = "0 kbps";
  dom.statReceive.textContent = "0 kbps";
  dom.statRtt.textContent = "-";
  dom.statJitter.textContent = "-";
  dom.statLoss.textContent = "-";
  dom.statCodec.textContent = "-";
  dom.statBuffer.textContent = "-";
  dom.statConcealment.textContent = "-";
  dom.statAudioLevel.textContent = "-";
  dom.statSampleRate.textContent = "-";
  dom.statChannels.textContent = "-";
  dom.statProcessing.textContent = "-";
  dom.statInput.textContent = "-";
  dom.statSetup.textContent = "-";
  dom.statSecurity.textContent = "-";
  dom.statScreenShare.textContent = "-";
  dom.statConnection.textContent = "-";
  updateLastErrorLabel();
  dom.statHealth.textContent = "-";
  if (dom.qualitySummary) dom.qualitySummary.textContent = "대기";
}
