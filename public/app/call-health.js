// ===== 통화 상태 점검 (통계 타이머 · 연결 복구) =====
function startStatsTimer() {
  stopStatsTimer();
  state.statsTimer = window.setInterval(updateStats, 1000);
  updateStats().catch(() => {});
}

function stopStatsTimer() {
  if (state.statsTimer) window.clearInterval(state.statsTimer);
  state.statsTimer = 0;
  state.previousStats.clear();
  state.previousCounters.clear();
}

function startHealthTimer() {
  stopHealthTimer();
  state.healthTimer = window.setInterval(() => {
    checkMediaHealth().catch(() => {});
  }, 2200);
  checkMediaHealth().catch(() => {});
}

function stopHealthTimer() {
  if (state.healthTimer) window.clearInterval(state.healthTimer);
  state.healthTimer = 0;
  state.healthChecking = false;
  state.senderHealth.clear();
  state.mediaRepairCooldowns.clear();
}

async function checkMediaHealth() {
  if (!state.currentRoom || state.applyingSettings || state.healthChecking) return;
  state.healthChecking = true;
  try {
    // 모바일 뮤트 상태에선 마이크 캡처를 의도적으로 놓아둔다 — 재시작 금지.
    const micReleased = shouldReleaseMicWhileMuted();
    // 안전망: 음소거인데 마이크가 잡혀 있으면(권한으로 강제 음소거 등 어떤 경로든) 놓는다.
    if (micReleased && state.rawMicTrack) await syncMobileMicCapture();
    if (!micReleased) {
      if (
        !state.rawMicTrack ||
        state.rawMicTrack.readyState !== "live" ||
        !state.micTrack ||
        state.micTrack.readyState !== "live"
      ) {
        scheduleMicRestart("마이크가 끊겨 다시 연결합니다.");
        return;
      }

      if (await checkLocalMicSendLevel()) return;
    }

    for (const peer of state.peers.values()) {
      if (!isPeerReadyForMediaHealth(peer)) {
        logClientEvent("media-health-skipped", makePeerDebugDetail(peer, getPeerHealthBlockReason(peer)));
        continue;
      }

      let needsOffer = false;
      applyMicTrackEnabled();

      if (micReleased) {
        // 해제 상태에서는 mic sender를 손대지 않는다.
      } else if (!peer.senders.mic || !peer.localStreams.mic) {
        if (peer.senders.mic) peer.pc.removeTrack(peer.senders.mic);
        peer.senders.mic = addLocalTrack(peer, state.micTrack, "mic");
        tuneSender(peer.senders.mic, "mic");
        needsOffer = true;
      } else if (peer.senders.mic.track !== state.micTrack || peer.senders.mic.track?.readyState !== "live") {
        await peer.senders.mic.replaceTrack(state.micTrack);
        sendTrackInfo(peer, peer.localStreams.mic.id, "mic");
        tuneSender(peer.senders.mic, "mic");
      }

      if (state.systemTrack && (!peer.senders.system || !peer.localStreams.system)) {
        if (peer.senders.system) peer.pc.removeTrack(peer.senders.system);
        peer.senders.system = addLocalTrack(peer, state.systemTrack, "system");
        tuneSender(peer.senders.system, "system");
        needsOffer = true;
      } else if (
        state.systemTrack &&
        (peer.senders.system.track !== state.systemTrack || peer.senders.system.track?.readyState !== "live")
      ) {
        await peer.senders.system.replaceTrack(state.systemTrack);
        sendTrackInfo(peer, peer.localStreams.system.id, "system");
        tuneSender(peer.senders.system, "system");
      }

      if (state.screenTrack && (!peer.senders.screen || !peer.localStreams.screen)) {
        if (peer.senders.screen) peer.pc.removeTrack(peer.senders.screen);
        peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
        tuneSender(peer.senders.screen, "screen");
        needsOffer = true;
      } else if (
        state.screenTrack &&
        (peer.senders.screen.track !== state.screenTrack || peer.senders.screen.track?.readyState !== "live")
      ) {
        await peer.senders.screen.replaceTrack(state.screenTrack);
        sendTrackInfo(peer, peer.localStreams.screen.id, "screen");
        tuneSender(peer.senders.screen, "screen");
      }

      if (needsOffer) await makeOffer(peer);
      await checkSenderFlow(peer, "mic");
      await checkSenderFlow(peer, "system");
      await checkSenderFlow(peer, "screen");
      sendMediaStatus(peer);
      checkRemoteMediaExpectation(peer);
    }
  } finally {
    state.healthChecking = false;
  }
}

function shouldSendMediaStatus(peer) {
  if (!peer) return false;
  if (!peer.initialOfferSent && !peer.pc.remoteDescription) return false;
  return peer.pc.signalingState === "stable";
}

function isPeerReadyForMediaHealth(peer) {
  if (!peer || !isPeerConnected(peer)) return false;
  if (peer.pc.signalingState !== "stable") return false;
  if (!peer.connectedAt) return false;
  return Date.now() - peer.connectedAt >= 5000;
}

function getPeerHealthBlockReason(peer) {
  if (!peer) return "no-peer";
  if (!isPeerConnected(peer)) return "not-connected";
  if (peer.pc.signalingState !== "stable") return `signaling-${peer.pc.signalingState}`;
  if (!peer.connectedAt) return "no-connected-time";
  const remaining = Math.max(0, 5000 - (Date.now() - peer.connectedAt));
  return remaining > 0 ? `grace-${remaining}ms` : "ready";
}

async function checkLocalMicSendLevel() {
  if (state.muted || isMicSendProtected()) {
    state.micSendSilentStrikes = 0;
    return false;
  }

  const rawLevel = state.liveEchoGuard.micLevel || 0;
  const sendLevel = state.liveEchoGuard.sendMicLevel || 0;
  if (rawLevel < 0.035) {
    state.micSendSilentStrikes = 0;
    return false;
  }

  if (sendLevel >= Math.max(0.005, rawLevel * 0.1)) {
    state.micSendSilentStrikes = 0;
    return false;
  }

  state.micSendSilentStrikes += 1;
  if (state.micSendSilentStrikes < 2) return false;

  state.micSendSilentStrikes = 0;
  setMessage("마이크 입력은 있지만 송신 레벨이 없어 마이크 송신을 다시 연결합니다.");
  await replaceMicTrack();
  return true;
}

async function checkSenderFlow(peer, role) {
  if ((role === "mic" && state.muted) || !isPeerConnected(peer)) return;
  const sender = peer.senders[role];
  if (!sender) return;

  if (sender.track?.readyState !== "live") {
    state.senderHealth.delete(`${peer.id}:${role}`);
    await repairLocalTrackForPeer(peer, role, { restart: role === "mic" });
    return;
  }

  if (role === "system") return;
  if (role === "screen") return;
  if (!sender.getStats) return;

  const stats = await sender.getStats();
  let bytes = 0;
  stats.forEach((report) => {
    if (report.type === "outbound-rtp" && report.kind === "audio") {
      bytes += report.bytesSent || 0;
    }
  });
  const key = `${peer.id}:${role}`;
  const previous = state.senderHealth.get(key);
  if (!previous || bytes > previous.bytes) {
    state.senderHealth.set(key, { bytes, stalled: 0 });
    return;
  }

  const stalled = previous.stalled + 1;
  state.senderHealth.set(key, { bytes, stalled });
  if (stalled < 2) return;

  state.senderHealth.delete(key);
  setMessage(role === "mic"
    ? "마이크 송신이 멈춰 자동으로 다시 연결합니다."
    : "컴퓨터 사운드 송신이 멈춰 자동으로 다시 연결합니다.");
  await repairLocalTrackForPeer(peer, role, { restart: role === "mic" });
}

function sendMediaStatus(peer) {
  if (!shouldSendMediaStatus(peer)) {
    logClientEvent("media-status-deferred", makePeerDebugDetail(peer, getPeerHealthBlockReason(peer)));
    return;
  }
  sendSignal(peer.id, {
    mediaStatus: {
      mic: {
        live: state.micTrack?.readyState === "live",
        streamId: peer.localStreams.mic?.id || "",
        muted: state.muted,
        level: state.liveEchoGuard.sendMicLevel || 0,
      },
      system: {
        live: state.systemSharing && state.systemTrack?.readyState === "live",
        streamId: peer.localStreams.system?.id || "",
        muted: false,
        level: state.liveEchoGuard.systemLevel || 0,
      },
      screen: {
        live: state.screenSharing && state.screenTrack?.readyState === "live",
        streamId: peer.localStreams.screen?.id || "",
        muted: false,
        level: 0,
      },
    },
  });
}

async function handleMediaStatus(peer, status) {
  const isFirstUpdate = peer.remoteStatus.updatedAt === 0;
  const wasMicMuted = Boolean(peer.remoteStatus?.mic?.muted);
  peer.remoteStatus.updatedAt = Date.now();
  for (const role of ["mic", "system", "screen"]) {
    const value = normalizeRemoteMediaStatus(status[role]);
    peer.remoteStatus[role] = value;
    if (role === "screen" && !value.live && peer.remote.screen) {
      cleanupScreenPlayback(peer.remote.screen);
      peer.remote.screen = null;
      renderParticipants();
      renderScreenStage();
    }
    if (value.streamId) {
      peer.trackRoles.set(value.streamId, role);
      acceptRemoteStatusTrack(peer, role, value.streamId);
    }
  }
  const nowMicMuted = Boolean(peer.remoteStatus?.mic?.muted);
  // 화면·컴퓨터 사운드 공유는 media:intent(버튼 클릭 즉시 방 전체 브로드캐스트)가 소리를 전담한다.
  // 여기서 또 재생하면 실제 트랙 협상이 끝난 뒤 소리가 한 번 더 늦게 울린다. 마이크는 협상 지연이 없어 그대로 둔다.
  if (!isFirstUpdate && wasMicMuted !== nowMicMuted) {
    playUiSound(nowMicMuted ? "micOff" : "micOn", state.currentRoom?.id);
  }
  if (wasMicMuted !== nowMicMuted) renderParticipants();
  checkRemoteMediaExpectation(peer);
}

function acceptRemoteStatusTrack(peer, role, streamId) {
  const track = peer.remoteStreamTracks.get(streamId);
  if (!track) return;
  const acceptedRole = peer.acceptedRemoteRoles.get(streamId);
  if (acceptedRole === role && peer.remote[role]?.track === track) return;
  acceptRemoteTrack(peer, track, role, streamId);
}

function normalizeRemoteMediaStatus(value) {
  return {
    live: Boolean(value?.live),
    streamId: String(value?.streamId || ""),
    muted: Boolean(value?.muted),
    level: clampAudioLevel(value?.level),
  };
}

function clampAudioLevel(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function checkRemoteMediaExpectation(peer) {
  if (!isPeerReadyForMediaHealth(peer)) {
    logClientEvent("remote-expectation-deferred", makePeerDebugDetail(peer, getPeerHealthBlockReason(peer)));
    return;
  }

  for (const role of ["mic", "system", "screen"]) {
    const expected = peer.remoteStatus[role];
    if (!expected?.live || expected.muted) {
      peer.remoteMissing[role] = 0;
      if (role !== "screen") peer.remoteSilent[role] = 0;
      continue;
    }

    const playback = peer.remote[role];
    const live = playback?.track?.readyState === "live";
    const streamMatches = !expected.streamId || playback?.streamId === expected.streamId;
    if (live && streamMatches) {
      peer.remoteMissing[role] = 0;
      if (role === "screen") continue;
      if (hasRemoteSilentMismatch(role, expected, playback)) {
        peer.remoteSilent[role] += 1;
        // 무음 복구는 상대 마이크를 통째로 재시작하므로 3회(~6.6초) 연속일 때만 요청한다.
        if (peer.remoteSilent[role] >= 3) {
          peer.remoteSilent[role] = 0;
          requestRemoteRepair(peer, role, "silent");
        }
      } else {
        peer.remoteSilent[role] = 0;
      }
      continue;
    }

    peer.remoteMissing[role] += 1;
    if (peer.remoteMissing[role] < 2) continue;
    requestRemoteRepair(peer, role, "missing");
  }
}

function hasRemoteSilentMismatch(role, expected, playback) {
  if (role !== "mic") return false;
  if (expected.level < 0.035) return false;
  // 레벨 프로브가 없거나 멈춰 있으면(백그라운드 스로틀, 컨텍스트 suspended 등) 판단 불가 —
  // 이 상태에서 무음으로 단정하면 상대 마이크가 이유 없이 재시작된다.
  if (!playback?.levelProbe) return false;
  if (!playback.levelUpdatedAt || Date.now() - playback.levelUpdatedAt > 1500) return false;
  const receivedLevel = Math.max(playback.level || 0, playback.recentPeakLevel || 0);
  return receivedLevel < Math.max(0.004, expected.level * 0.08);
}

function requestRemoteRepair(peer, role, reason = "missing") {
  if (!isPeerReadyForMediaHealth(peer)) {
    logClientEvent("repair-request-blocked", makePeerDebugDetail(peer, `${role}:${reason}:${getPeerHealthBlockReason(peer)}`));
    return;
  }
  const key = `${peer.id}:${role}`;
  const now = Date.now();
  const last = state.mediaRepairCooldowns.get(key) || 0;
  if (now - last < 6000) return;

  state.mediaRepairCooldowns.set(key, now);
  sendSignal(peer.id, { repairRequest: { role, reason } });
  // 복구는 조용히 진행한다 — 토스트로 알리면 오탐 때마다 사용자만 불안해진다.
  logClientEvent("repair-request-sent", makePeerDebugDetail(peer, `${role}:${reason}`));
}

async function handleRepairRequest(peer, request) {
  if (!state.currentRoom || state.applyingSettings) return;
  const role = request?.role === "screen" ? "screen" : request?.role === "system" ? "system" : "mic";
  if (!isPeerReadyForMediaHealth(peer)) {
    logClientEvent("repair-request-received-blocked", makePeerDebugDetail(peer, `${role}:${request?.reason || "missing"}:${getPeerHealthBlockReason(peer)}`));
    return;
  }
  logClientEvent("repair-request", makePeerDebugDetail(peer, `${role}:${request?.reason || "missing"}`));
  await repairLocalTrackForPeer(peer, role, { restart: request?.reason === "silent" });
}

async function repairLocalTrackForPeer(peer, role, options = {}) {
  if (role === "mic") {
    if (
      options.restart ||
      !state.rawMicTrack ||
      state.rawMicTrack.readyState !== "live" ||
      !state.micTrack ||
      state.micTrack.readyState !== "live"
    ) {
      await replaceMicTrack();
    }
    if (!state.micTrack) return;

    if (!peer.senders.mic || !peer.localStreams.mic) {
      if (peer.senders.mic) peer.pc.removeTrack(peer.senders.mic);
      peer.senders.mic = addLocalTrack(peer, state.micTrack, "mic");
    } else {
      await peer.senders.mic.replaceTrack(state.micTrack);
      sendTrackInfo(peer, peer.localStreams.mic.id, "mic");
    }
    tuneSender(peer.senders.mic, "mic");
    await makeOffer(peer);
    sendMediaStatus(peer);
    return;
  }

  if (role === "screen") {
    if (!state.screenSharing) return;
    if (!state.screenTrack || state.screenTrack.readyState !== "live") {
      sendMediaStatus(peer);
      return;
    }

    if (!peer.senders.screen || !peer.localStreams.screen) {
      if (peer.senders.screen) peer.pc.removeTrack(peer.senders.screen);
      peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
    } else {
      await peer.senders.screen.replaceTrack(state.screenTrack);
      sendTrackInfo(peer, peer.localStreams.screen.id, "screen");
    }
    tuneSender(peer.senders.screen, "screen");
    await makeOffer(peer);
    sendMediaStatus(peer);
    return;
  }

  if (!state.systemSharing) return;
  if (!state.systemTrack || state.systemTrack.readyState !== "live") {
    await restartSystemAudio();
    sendMediaStatus(peer);
    return;
  }

  if (!peer.senders.system || !peer.localStreams.system) {
    if (peer.senders.system) peer.pc.removeTrack(peer.senders.system);
    peer.senders.system = addLocalTrack(peer, state.systemTrack, "system");
  } else {
    await peer.senders.system.replaceTrack(state.systemTrack);
    sendTrackInfo(peer, peer.localStreams.system.id, "system");
  }
  tuneSender(peer.senders.system, "system");
  await makeOffer(peer);
  sendMediaStatus(peer);
}
