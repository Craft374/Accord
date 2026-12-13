// ===== WebRTC 피어 연결 · 협상 =====
function createPeer(peerId, peerName, userId) {
  const polite = state.clientId > peerId;
  const pc = new RTCPeerConnection({
    iceServers: state.config.iceServers || [],
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require",
    iceCandidatePoolSize: 4,
  });

  const peer = {
    id: peerId,
    name: peerName || "Guest",
    userId: userId || "",
    pc,
    polite,
    createdAt: Date.now(),
    connectedAt: 0,
    initialOfferSent: false,
    handlingRemoteDescription: false,
    makingOffer: false,
    offerChain: Promise.resolve(),
    offerRetryTimer: 0,
    reconnectTimer: 0,
    pendingOfferOptions: null,
    signalChain: Promise.resolve(),
    ignoredOffer: false,
    pendingCandidates: [],
    candidateCounts: {
      local: { host: 0, srflx: 0, relay: 0, prflx: 0, other: 0 },
      remote: { host: 0, srflx: 0, relay: 0, prflx: 0, other: 0 },
    },
    iceRestartAttempts: 0,
    lastIceFailureAt: 0,
    lastSelectedPairText: "",
    trackRoles: new Map(),
    pendingRemoteTracks: new Map(),
    remoteStreamTracks: new Map(),
    acceptedRemoteRoles: new Map(),
    remoteStatus: {
      mic: { live: false, streamId: "", muted: false, level: 0 },
      system: { live: false, streamId: "", muted: false, level: 0 },
      screen: { live: false, streamId: "", muted: false, level: 0 },
      updatedAt: 0,
    },
    remoteMissing: { mic: 0, system: 0, screen: 0 },
    remoteSilent: { mic: 0, system: 0 },
    senders: { mic: null, system: null, screen: null },
    localStreams: { mic: null, system: null, screen: null },
    remote: { mic: null, system: null, screen: null },
    state: "연결 중",
  };

  if (state.micTrack) {
    peer.senders.mic = addLocalTrack(peer, state.micTrack, "mic");
    tuneSender(peer.senders.mic, "mic");
  }
  if (state.systemTrack) {
    peer.senders.system = addLocalTrack(peer, state.systemTrack, "system");
    tuneSender(peer.senders.system, "system");
  }
  if (state.screenTrack) {
    peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
    tuneSender(peer.senders.screen, "screen");
  }

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const type = countIceCandidate(peer, "local", event.candidate);
      logClientEvent("ice-candidate-send", `${peer.name} ${type} ${event.candidate.protocol || ""} ${getCandidateCountText(peer)}`.trim());
      if (type === "relay") logClientEvent("relay-candidate-local", makePeerDebugDetail(peer));
      sendSignal(peer.id, { candidate: event.candidate });
    } else {
      logClientEvent("ice-gathering-complete", makePeerDebugDetail(peer, getCandidateCountText(peer)));
      logClientEvent("candidate-counts", makePeerDebugDetail(peer, getCandidateCountText(peer)));
      if (!hasRelayCandidate(peer)) logClientEvent("relay-candidate-missing", makePeerDebugDetail(peer));
    }
  };

  pc.ontrack = (event) => {
    const streamId = event.streams[0]?.id || event.track.id;
    peer.remoteStreamTracks.set(streamId, event.track);
    const role = peer.trackRoles.get(streamId) || (event.track.kind === "video" ? "screen" : (!peer.remote.mic ? "mic" : "system"));
    if (peer.trackRoles.has(streamId)) {
      acceptRemoteTrack(peer, event.track, role, streamId);
    } else {
      peer.pendingRemoteTracks.set(streamId, event.track);
      window.setTimeout(() => {
        const pendingTrack = peer.pendingRemoteTracks.get(streamId);
        if (!pendingTrack) return;
        peer.pendingRemoteTracks.delete(streamId);
        const fallbackRole = peer.trackRoles.get(streamId) || (pendingTrack.kind === "video" ? "screen" : (!peer.remote.mic ? "mic" : "system"));
        acceptRemoteTrack(peer, pendingTrack, fallbackRole, streamId);
      }, 150);
    }
  };

  pc.onconnectionstatechange = () => {
    logClientEvent("peer-connection-state", makePeerDebugDetail(peer, `connection=${pc.connectionState}`));
    updatePeerConnectionState(peer);
  };

  pc.oniceconnectionstatechange = () => {
    logClientEvent("peer-ice-state", makePeerDebugDetail(peer, `ice=${pc.iceConnectionState}`));
    updatePeerConnectionState(peer);
  };

  pc.onsignalingstatechange = () => {
    logClientEvent("peer-signaling-state", makePeerDebugDetail(peer, `signaling=${pc.signalingState}`));
  };

  pc.onnegotiationneeded = () => {
    schedulePeerOffer(peer, {}, 150);
  };

  state.peers.set(peerId, peer);
  renderParticipants();
  return peer;
}

function addLocalTrack(peer, track, role) {
  const stream = new MediaStream([track]);
  peer.localStreams[role] = stream;
  const sender = peer.pc.addTrack(track, stream);
  if (role === "screen") preferScreenShareCodecs(peer, sender);
  sendTrackInfo(peer, stream.id, role);
  return sender;
}

function preferScreenShareCodecs(peer, sender) {
  // 기본 협상은 VP8(libvpx 소프트웨어 인코더)이 선택되어 4K에서 CPU를 소진한다.
  // H.264를 앞세우면 Windows(NVENC/QuickSync)·macOS(VideoToolbox) 하드웨어 인코더를 탄다.
  try {
    const transceiver = peer.pc.getTransceivers().find((item) => item.sender === sender);
    if (!transceiver?.setCodecPreferences) return;
    const codecs = window.RTCRtpReceiver?.getCapabilities?.("video")?.codecs || [];
    const isH264 = (codec) => /video\/h264/i.test(codec.mimeType || "");
    if (!codecs.some(isH264)) return;
    const rank = (codec) => {
      if (!isH264(codec)) return 2;
      return /packetization-mode=1/i.test(codec.sdpFmtpLine || "") ? 0 : 1;
    };
    const preferred = codecs
      .map((codec, index) => ({ codec, index }))
      .sort((a, b) => rank(a.codec) - rank(b.codec) || a.index - b.index)
      .map((item) => item.codec);
    transceiver.setCodecPreferences(preferred);
    logClientEvent("screen-codec-preference", preferred.slice(0, 3)
      .map((codec) => `${codec.mimeType}${codec.sdpFmtpLine ? `(${codec.sdpFmtpLine})` : ""}`)
      .join(" | "));
  } catch (error) {
    recordClientError("screen-codec-preference-failed", getErrorText(error));
  }
}

async function syncLocalSendersForPeer(peer, { forceOffer = false } = {}) {
  if (!peer || peer.pc.signalingState === "closed") return false;
  applyMicTrackEnabled();

  let needsOffer = false;
  needsOffer = await ensureLocalSender(peer, "mic", state.micTrack) || needsOffer;
  needsOffer = await ensureLocalSender(peer, "system", state.systemTrack) || needsOffer;
  needsOffer = await ensureLocalSender(peer, "screen", state.screenTrack) || needsOffer;

  sendMediaStatus(peer);
  if (needsOffer || forceOffer) schedulePeerOffer(peer, {}, 150);
  return needsOffer;
}

async function ensureLocalSender(peer, role, track) {
  const sender = peer.senders[role];
  const localStream = peer.localStreams[role];
  if (!track || track.readyState !== "live") {
    if (!sender) return false;
    peer.pc.removeTrack(sender);
    peer.senders[role] = null;
    peer.localStreams[role] = null;
    return true;
  }

  if (!sender || !localStream) {
    if (sender) peer.pc.removeTrack(sender);
    peer.senders[role] = addLocalTrack(peer, track, role);
    tuneSender(peer.senders[role], role);
    return true;
  }

  if (sender.track !== track || sender.track?.readyState !== "live") {
    await sender.replaceTrack(track);
    sendTrackInfo(peer, localStream.id, role);
    tuneSender(sender, role);
  }
  return false;
}

function sendTrackInfo(peer, streamId, role) {
  sendSignal(peer.id, { trackInfo: { streamId, role } });
}

function acceptRemoteTrack(peer, track, role, streamId = track.id) {
  const previousRole = peer.acceptedRemoteRoles.get(streamId);
  if (previousRole && previousRole !== role) {
    cleanupRemoteRole(peer, previousRole);
    peer.remote[previousRole] = null;
  }

  peer.acceptedRemoteRoles.set(streamId, role);
  if (role === "screen" || track.kind === "video") {
    setupRemoteScreenPlayback(peer, track, streamId);
    peer.state = "연결됨";
    updateCallStatus();
    renderParticipants();
    renderScreenStage();
    return;
  }
  setupRemotePlayback(peer, track, role, streamId);
  applyReceiverLatency(peer);
  peer.state = "연결됨";
  updateCallStatus();
  startRemoteMeter();
  renderParticipants();
}

function cleanupRemoteRole(peer, role) {
  if (role === "screen") cleanupScreenPlayback(peer.remote.screen);
  else cleanupPlayback(peer.remote[role]);
}

function ensurePeer(peerId, peerName, userId) {
  if (state.peers.has(peerId)) {
    const peer = state.peers.get(peerId);
    peer.name = peerName || peer.name;
    if (userId) peer.userId = userId;
    return peer;
  }
  return createPeer(peerId, peerName, userId);
}

async function createOfferForPeer(peerInfo, options = {}) {
  const peer = ensurePeer(peerInfo.id, peerInfo.name, peerInfo.userId);
  await syncLocalSendersForPeer(peer);
  await makeOffer(peer, options);
}

async function makeOffer(peer, options = {}) {
  if (shouldDeferOffer(peer, options)) {
    deferPeerOffer(peer, options, "initial-connection-not-ready");
    return peer.offerChain;
  }
  if (peer.makingOffer || peer.handlingRemoteDescription) {
    deferPeerOffer(peer, options, peer.makingOffer ? "offer-in-progress" : "remote-description-in-progress");
    return peer.offerChain;
  }
  peer.offerChain = peer.offerChain
    .catch(() => {})
    .then(() => makeOfferNow(peer, options));
  return peer.offerChain;
}

function schedulePeerOffer(peer, options = {}, delay = 350) {
  if (!peer || peer.pc.signalingState === "closed" || peer.pc.connectionState === "closed") return;
  peer.pendingOfferOptions = { ...(peer.pendingOfferOptions || {}), ...options };
  if (shouldDeferOffer(peer, options)) {
    logClientEvent("offer-deferred", makePeerDebugDetail(peer, "initial-connection-not-ready"));
    return;
  }
  if (peer.offerRetryTimer) return;

  peer.offerRetryTimer = window.setTimeout(() => {
    const retryOptions = peer.pendingOfferOptions || {};
    peer.pendingOfferOptions = null;
    peer.offerRetryTimer = 0;
    makeOffer(peer, retryOptions).catch((error) => {
      logClientEvent("offer-retry-error", error.message || String(error));
    });
  }, delay);
}

function shouldDeferOffer(peer, options = {}) {
  if (!peer || peer.pc.signalingState === "closed") return true;
  if (peer.handlingRemoteDescription || peer.makingOffer) return true;
  if ((peer.pc.connectionState === "failed" || peer.pc.iceConnectionState === "failed" || peer.pc.iceConnectionState === "disconnected") && !shouldRetryIce(peer)) return true;
  if (peer.pc.signalingState !== "stable") return true;
  if (options.iceRestart) return false;
  if (!peer.initialOfferSent && !peer.pc.localDescription) return false;
  return isPeerInInitialConnectionWindow(peer);
}

function isPeerInInitialConnectionWindow(peer) {
  if (isPeerConnected(peer)) return false;
  const connection = peer.pc.connectionState;
  const ice = peer.pc.iceConnectionState;
  return connection === "new" ||
    connection === "connecting" ||
    ice === "new" ||
    ice === "checking";
}

function deferPeerOffer(peer, options, reason) {
  peer.pendingOfferOptions = { ...(peer.pendingOfferOptions || {}), ...(options || {}) };
  logClientEvent("offer-deferred", makePeerDebugDetail(peer, reason));
}

function flushDeferredPeerOffer(peer) {
  if (!peer?.pendingOfferOptions || shouldDeferOffer(peer, peer.pendingOfferOptions)) return;
  const options = peer.pendingOfferOptions;
  peer.pendingOfferOptions = null;
  schedulePeerOffer(peer, options, 100);
}

async function makeOfferNow(peer, options = {}) {
  if (peer.pc.signalingState === "closed") return;
  if (shouldDeferOffer(peer, options)) {
    deferPeerOffer(peer, options, "initial-connection-not-ready");
    return;
  }

  const stable = await waitForStableSignaling(peer.pc);
  if (!stable) {
    schedulePeerOffer(peer, options, 700);
    return;
  }

  try {
    peer.makingOffer = true;
    if (peer.pc.signalingState !== "stable") {
      schedulePeerOffer(peer, options, 350);
      return;
    }
    // 보낼 트랙이 하나도 없으면(모바일 음소거 입장) m-line 없는 빈 offer 가 되어
    // max-bundle 에서 "no BUNDLE group" 으로 협상이 깨진다. 받기 전용 오디오 줄을 하나 넣는다.
    // 나중에 addTrack 하면 이 transceiver 를 그대로 재사용한다.
    if (!peer.pc.getTransceivers().length) peer.pc.addTransceiver("audio", { direction: "recvonly" });
    const offer = await peer.pc.createOffer(options);
    offer.sdp = tuneOpus(offer.sdp);
    if (peer.pc.signalingState !== "stable") {
      schedulePeerOffer(peer, options, 350);
      return;
    }
    await peer.pc.setLocalDescription(offer);
    peer.initialOfferSent = true;
    logClientEvent("offer-created", makePeerDebugDetail(peer));
    sendSignal(peer.id, { description: peer.pc.localDescription });
    sendMediaStatus(peer);
  } catch (error) {
    if (isRetryableOfferError(error)) {
      logClientEvent("offer-retryable-error", error.message || String(error));
      schedulePeerOffer(peer, options, 700);
      return;
    }
    peer.state = "협상 실패";
    setMessage(error.message || "연결 재협상에 실패했습니다.");
    renderParticipants();
    throw error;
  } finally {
    peer.makingOffer = false;
  }
}

function isRetryableOfferError(error) {
  const text = String(error?.message || error?.name || error || "").toLowerCase();
  return text.includes("wrong state") ||
    text.includes("invalidstate") ||
    text.includes("signaling") ||
    text.includes("have-remote-offer");
}

function waitForStableSignaling(pc, timeout = 5000) {
  if (pc.signalingState === "stable") return Promise.resolve(true);

  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeout);

    const onChange = () => {
      if (pc.signalingState !== "stable") return;
      cleanup();
      resolve(true);
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("signalingstatechange", onChange);
    };

    pc.addEventListener("signalingstatechange", onChange);
  });
}

async function handleSignal(peerId, peerName, data) {
  if (!data || !peerId) return;
  const peer = ensurePeer(peerId, peerName);
  peer.signalChain = peer.signalChain
    .catch(() => {})
    .then(() => handleSignalNow(peer, data).catch((error) => {
      recordClientError("signaling-failed", `${getErrorText(error)} / ${makePeerDebugDetail(peer)}`);
      throw error;
    }));
  await peer.signalChain;
}

async function handleSignalNow(peer, data) {
  addClientLog("info", "signal-received", `${getSignalPayloadKind(data)} from=${peer.name || peer.id} ${makePeerDebugDetail(peer)}`);

  if (data.trackInfo) {
    peer.trackRoles.set(data.trackInfo.streamId, data.trackInfo.role);
    const pendingTrack = peer.pendingRemoteTracks.get(data.trackInfo.streamId);
    if (pendingTrack) {
      peer.pendingRemoteTracks.delete(data.trackInfo.streamId);
      acceptRemoteTrack(peer, pendingTrack, data.trackInfo.role, data.trackInfo.streamId);
      return;
    }

    const acceptedTrack = peer.remoteStreamTracks.get(data.trackInfo.streamId);
    const acceptedRole = peer.acceptedRemoteRoles.get(data.trackInfo.streamId);
    if (acceptedTrack && acceptedRole && acceptedRole !== data.trackInfo.role) {
      acceptRemoteTrack(peer, acceptedTrack, data.trackInfo.role, data.trackInfo.streamId);
    }
    return;
  }

  if (data.mediaStatus) {
    await handleMediaStatus(peer, data.mediaStatus);
    return;
  }

  if (data.repairRequest) {
    await handleRepairRequest(peer, data.repairRequest);
    return;
  }

  if (data.description) {
    const description = new RTCSessionDescription(data.description);
    logClientEvent(`${description.type}-received`, makePeerDebugDetail(peer));
    if (description.type === "answer" && peer.pc.signalingState !== "have-local-offer") {
      logClientEvent("stale-answer-ignored", `${peer.name}:${peer.pc.signalingState}`);
      return;
    }
    peer.handlingRemoteDescription = true;
    const offerCollision =
      description.type === "offer" &&
      (peer.makingOffer || peer.pc.signalingState !== "stable");

    peer.ignoredOffer = !peer.polite && offerCollision;
    if (peer.ignoredOffer) {
      logClientEvent("offer-ignored", makePeerDebugDetail(peer, "impolite-glare"));
      peer.handlingRemoteDescription = false;
      return;
    }

    try {
      if (offerCollision) {
        logClientEvent("offer-rollback", makePeerDebugDetail(peer, "polite-glare"));
        await peer.pc.setLocalDescription({ type: "rollback" }).catch(() => {});
      }

      await peer.pc.setRemoteDescription(description);
      logClientEvent(`${description.type}-remote-set`, makePeerDebugDetail(peer));
      await flushPendingCandidates(peer);

      if (description.type === "offer") {
        await syncLocalSendersForPeer(peer);
        const answer = await peer.pc.createAnswer();
        answer.sdp = tuneOpus(answer.sdp);
        if (peer.pc.signalingState !== "have-remote-offer") return;
        await peer.pc.setLocalDescription(answer);
        logClientEvent("answer-created", makePeerDebugDetail(peer));
        sendSignal(peer.id, { description: peer.pc.localDescription });
        sendMediaStatus(peer);
      }
    } finally {
      peer.handlingRemoteDescription = false;
    }
    return;
  }

  if (data.candidate) {
    const candidate = new RTCIceCandidate(data.candidate);
    const type = countIceCandidate(peer, "remote", candidate);
    logClientEvent("ice-candidate-received", `${peer.name} ${type} ${candidate.protocol || ""} ${getCandidateCountText(peer)}`.trim());
    if (type === "relay") logClientEvent("relay-candidate-remote", makePeerDebugDetail(peer));
    if (peer.pc.remoteDescription) {
      await peer.pc.addIceCandidate(candidate).catch((error) => {
        recordClientError("ice-candidate-failed", `${getErrorText(error)} / ${makePeerDebugDetail(peer)}`);
      });
    } else {
      peer.pendingCandidates.push(candidate);
    }
  }
}

async function flushPendingCandidates(peer) {
  const candidates = peer.pendingCandidates.splice(0);
  for (const candidate of candidates) {
    await peer.pc.addIceCandidate(candidate).catch((error) => {
      recordClientError("pending-ice-candidate-failed", `${getErrorText(error)} / ${makePeerDebugDetail(peer)}`);
    });
  }
}

function countIceCandidate(peer, direction, candidate) {
  const type = getIceCandidateType(candidate);
  const bucket = peer?.candidateCounts?.[direction];
  if (bucket) bucket[type] = (bucket[type] || 0) + 1;
  return type;
}

function getIceCandidateType(candidate) {
  const explicit = String(candidate?.type || candidate?.candidateType || "").toLowerCase();
  if (["host", "srflx", "relay", "prflx"].includes(explicit)) return explicit;
  const text = String(candidate?.candidate || "");
  const match = text.match(/\btyp\s+(host|srflx|relay|prflx)\b/i);
  return match ? match[1].toLowerCase() : "other";
}

function getCandidateCountText(peer) {
  const local = peer?.candidateCounts?.local || {};
  const remote = peer?.candidateCounts?.remote || {};
  return [
    `local host=${local.host || 0} srflx=${local.srflx || 0} relay=${local.relay || 0}`,
    `remote host=${remote.host || 0} srflx=${remote.srflx || 0} relay=${remote.relay || 0}`,
  ].join(" / ");
}

function hasRelayCandidate(peer) {
  return Boolean((peer?.candidateCounts?.local?.relay || 0) + (peer?.candidateCounts?.remote?.relay || 0));
}

async function renegotiatePeers() {
  await Promise.all([...state.peers.values()].map((peer) => makeOffer(peer).catch((error) => {
    logClientEvent("renegotiate-error", error.message || String(error));
  })));
}

async function restartPeerIce(peer) {
  if (!shouldRetryIce(peer)) {
    logClientEvent("ice-restart-skipped", makePeerDebugDetail(peer, getIceFailureReason(peer)));
    return;
  }
  if (peer.pc.signalingState !== "stable") {
    schedulePeerOffer(peer, { iceRestart: true }, 800);
    return;
  }
  peer.iceRestartAttempts += 1;
  logClientEvent("ice-restart", makePeerDebugDetail(peer, `attempt=${peer.iceRestartAttempts}`));
  await makeOffer(peer, { iceRestart: true }).catch(() => {});
}

function updatePeerConnectionState(peer) {
  if (!peer || peer.pc.signalingState === "closed") return;
  const connection = peer.pc.connectionState;
  const ice = peer.pc.iceConnectionState;

  if (isPeerConnected(peer)) {
    clearPeerReconnectTimer(peer);
    if (!peer.connectedAt) peer.connectedAt = Date.now();
    flushDeferredPeerOffer(peer);
    peer.state = "연결됨";
    logSelectedCandidatePair(peer, "selected-candidate-pair").catch((error) => {
      logClientEvent("selected-candidate-pair-error", error.message || String(error));
    });
    updateCallStatus();
    syncLocalSendersForPeer(peer).catch((error) => {
      logClientEvent("connected-sync-error", error.message || String(error));
    });
    renderParticipants();
    return;
  }

  if (connection === "failed" || ice === "failed") {
    peer.state = getIceFailureReason(peer) === "turn-needed" ? "TURN 설정 필요" : "재연결 중";
    cleanupStalePeerScreen(peer);
    reportIceFailure(peer).catch((error) => {
      logClientEvent("ice-failed-report-error", error.message || String(error));
    });
    if (shouldRetryIce(peer)) schedulePeerReconnect(peer, 1200);
  } else if (connection === "disconnected" || ice === "disconnected") {
    peer.state = hasPeerLiveRemoteTrack(peer) ? "연결 확인 중" : "재연결 중";
    if (shouldRetryIce(peer)) schedulePeerReconnect(peer, 3500);
  } else if (connection === "connecting" || ice === "checking") {
    peer.state = hasPeerLiveRemoteTrack(peer) ? "연결 확인 중" : "연결 중";
  } else if (connection === "closed") {
    peer.state = "종료";
  }

  updateCallStatus();
  renderParticipants();
}

function cleanupStalePeerScreen(peer) {
  if (!peer?.remote?.screen) return;
  cleanupScreenPlayback(peer.remote.screen);
  peer.remote.screen = null;
  if (state.selectedScreenPeerId === peer.id) state.selectedScreenPeerId = "";
  renderScreenStage();
}

function isPeerConnected(peer) {
  const connection = peer?.pc?.connectionState;
  const ice = peer?.pc?.iceConnectionState;
  return connection === "connected" || ice === "connected" || ice === "completed";
}

function hasPeerLiveRemoteTrack(peer) {
  return ["mic", "system", "screen"].some((role) => peer?.remote?.[role]?.track?.readyState === "live");
}

function shouldRetryIce(peer) {
  if (!peer || peer.pc.signalingState === "closed") return false;
  if (getIceFailureReason(peer) === "turn-needed") return false;
  return (peer.iceRestartAttempts || 0) < 1;
}

function getIceFailureReason(peer) {
  if (!hasTurnServer() && !hasRelayCandidate(peer)) return "turn-needed";
  if (hasTurnServer() && !hasRelayCandidate(peer)) return "relay-missing";
  return "ice-failed";
}

async function reportIceFailure(peer) {
  const now = Date.now();
  if (now - (peer.lastIceFailureAt || 0) < 3000) return;
  peer.lastIceFailureAt = now;
  const selectedPair = await getSelectedCandidatePairText(peer);
  const reason = getIceFailureReason(peer);
  const detail = [
    makePeerDebugDetail(peer, reason),
    getCandidateCountText(peer),
    selectedPair,
  ].join(" / ");
  logClientEvent("selected-candidate-pair", makePeerDebugDetail(peer, selectedPair));
  if (reason === "turn-needed") {
    recordClientError("turn-needed", detail);
    setMessage("TURN 서버 필요 가능성이 높습니다. Mac 서버에 TURN 설정이 없어 Windows/Parallels 접속 실패 가능성이 높습니다. start-server-mac.command를 실행하세요.");
    return;
  }
  if (reason === "relay-missing") {
    recordClientError("relay-missing", detail);
    setMessage("ICE failed인데 relay candidate가 없습니다. Mac TURN 서버/포트/계정 확인 필요");
    return;
  }
  recordClientError("ice-failed", detail);
}

async function getSelectedCandidatePairText(peer) {
  try {
    const stats = await peer.pc.getStats();
    let selectedPair = null;
    stats.forEach((report) => {
      if (report.type === "transport" && report.selectedCandidatePairId) {
        selectedPair = stats.get(report.selectedCandidatePairId) || selectedPair;
      }
    });
    if (!selectedPair) {
      stats.forEach((report) => {
        if (report.type !== "candidate-pair") return;
        if (report.selected || report.nominated || report.state === "succeeded") selectedPair = selectedPair || report;
      });
    }
    if (!selectedPair) return "selectedCandidatePair=none";
    const local = stats.get(selectedPair.localCandidateId);
    const remote = stats.get(selectedPair.remoteCandidateId);
    return [
      `selectedCandidatePair=${formatCandidate(local)}->${formatCandidate(remote)}`,
      selectedPair.state ? `state=${selectedPair.state}` : "",
      typeof selectedPair.currentRoundTripTime === "number" ? `rtt=${Math.round(selectedPair.currentRoundTripTime * 1000)}ms` : "",
      typeof selectedPair.bytesSent === "number" ? `bytesSent=${selectedPair.bytesSent}` : "",
      typeof selectedPair.bytesReceived === "number" ? `bytesReceived=${selectedPair.bytesReceived}` : "",
    ].filter(Boolean).join(" ");
  } catch (error) {
    return `selectedCandidatePair=error:${getErrorText(error)}`;
  }
}

async function logSelectedCandidatePair(peer, event = "selected-candidate-pair") {
  const selectedPair = await getSelectedCandidatePairText(peer);
  if (event === "selected-candidate-pair" && peer.lastSelectedPairText === selectedPair) return;
  peer.lastSelectedPairText = selectedPair;
  logClientEvent(event, makePeerDebugDetail(peer, selectedPair));
}

function schedulePeerReconnect(peer, delay) {
  if (!peer || peer.pc.signalingState === "closed") return;
  if (!shouldRetryIce(peer)) return;
  if (peer.reconnectTimer) return;
  peer.reconnectTimer = window.setTimeout(() => {
    peer.reconnectTimer = 0;
    if (!state.currentRoom || peer.pc.signalingState === "closed") return;
    if (isPeerConnected(peer)) {
      updatePeerConnectionState(peer);
      return;
    }
    restartPeerIce(peer).catch((error) => {
      logClientEvent("ice-restart-error", error.message || String(error));
    });
  }, delay);
}

function clearPeerReconnectTimer(peer) {
  if (!peer?.reconnectTimer) return;
  window.clearTimeout(peer.reconnectTimer);
  peer.reconnectTimer = 0;
}

function updateCallStatus() {
  if (!state.currentRoom) return;
  if ([...state.peers.values()].some((peer) => peer.state === "재연결 중")) {
    setStatus("재연결 중", "idle");
    dom.remoteState.textContent = "재연결 중";
    return;
  }
  setStatus("통화 중", "good");
  dom.remoteState.textContent = state.peers.size ? "연결됨" : "대기";
}
