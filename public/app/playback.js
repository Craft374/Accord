// ===== 상대 소리 재생 · 음량 =====
function setupRemotePlayback(peer, track, role, streamId = track.id) {
  const key = role === "system" ? "system" : "mic";
  cleanupPlayback(peer.remote[key]);

  const audio = document.createElement("audio");
  audio.autoplay = true;
  audio.playsInline = true;
  audio.dataset.peerId = peer.id;
  audio.dataset.role = key;

  const sourceStream = new MediaStream([track]);
  const playback = {
    peerId: peer.id,
    role: key,
    streamId,
    track,
    audio,
    sourceStream,
    renderStream: sourceStream,
    pipeline: null,
    volumeGain: 1,
    level: 0,
    outputLevel: 0,
    levelProbe: null,
  };
  peer.remote[key] = playback;
  audio.srcObject = sourceStream;
  dom.remoteAudios.append(audio);
  playback.levelProbe = startPlaybackLevelProbe(playback);
  applyPlaybackVolume(playback);
  applySinkToAudio(audio).finally(() => {
    audio.play().catch(() => {});
  });

  track.addEventListener("ended", () => {
    cleanupPlayback(playback);
    if (peer.remote[key] === playback) peer.remote[key] = null;
    if (key === "mic") {
      dom.remoteState.textContent = "대기";
      dom.remoteMeter.style.setProperty("--level", "0%");
    }
  });
}

function setupRemoteScreenPlayback(peer, track, streamId = track.id) {
  cleanupScreenPlayback(peer.remote.screen);
  const sourceStream = new MediaStream([track]);
  const playback = {
    peerId: peer.id,
    role: "screen",
    streamId,
    track,
    sourceStream,
  };
  const isNewShare = !peer.remote.screen;
  peer.remote.screen = playback;
  // 자동 시청 금지 — 사용자가 직접 "화면 보기"를 눌러야 시청 상태가 된다.
  if (isNewShare) setMessage(`${peer.name}님이 화면 공유를 시작했습니다.`);
  renderParticipants();
  renderScreenStage();
  track.addEventListener("ended", () => {
    cleanupScreenPlayback(playback);
    // 공유 재시작으로 이미 새 트랙이 붙었다면 시청 상태를 건드리지 않는다.
    if (peer.remote.screen !== playback) return;
    peer.remote.screen = null;
    renderParticipants();
    renderScreenStage();
  });
}

function cleanupScreenPlayback(playback) {
  if (!playback) return;
  if (dom.screenViewer?.srcObject === playback.sourceStream) {
    dom.screenViewer.pause?.();
    dom.screenViewer.srcObject = null;
  }
}

function applyReceiverLatency(peer) {
  // jitterBufferTarget 단위는 밀리초(0~4000). 초 단위 값(0.005 등)을 넣으면 0ms로
  // 잘려 지터버퍼가 최소로 강제되고 오디오가 계속 끊긴다.
  // 저지연 모드는 null(NetEq 적응 최소 지연)로 두고, 일반 모드는 40ms 바닥을 준다.
  // 바닥은 목표치일 뿐이라 네트워크 지터가 크면 NetEq가 알아서 더 키운다.
  const targetMs = dom.lowLatencyToggle.checked ? null : 40;
  const hint = dom.lowLatencyToggle.checked ? 0 : 0.02;
  for (const receiver of peer.pc.getReceivers()) {
    if (receiver.track?.kind !== "audio") continue;
    if ("jitterBufferTarget" in receiver) {
      try {
        receiver.jitterBufferTarget = targetMs;
      } catch {}
    }
    if ("playoutDelayHint" in receiver) {
      try {
        receiver.playoutDelayHint = hint;
      } catch {}
    }
  }
}

function cleanupPlayback(playback) {
  if (!playback) return;
  playback.audio?.remove();
  playback.levelProbe?.stop?.();
  closePlaybackPipeline(playback);
}

function closePlaybackPipeline(playback) {
  if (!playback?.pipeline) return;
  playback.pipeline?.source?.disconnect?.();
  playback.pipeline?.gainNode?.disconnect?.();
  playback.pipeline = null;
}

function ensurePlaybackPipeline(playback) {
  if (playback.pipeline?.context?.state === "closed") playback.pipeline = null;
  if (playback.pipeline) return playback.pipeline;
  playback.pipeline = makePlaybackPipeline(playback.sourceStream);
  return playback.pipeline;
}

// 모바일 브라우저(특히 iOS)는 동시에 살아있는 AudioContext 수가 제한되어,
// 재생마다 새 컨텍스트를 만들면 늦게 생성된 것부터 suspended로 남아 무음이 된다.
// 모든 재생 파이프라인과 레벨 프로브는 이 공유 컨텍스트 하나를 사용한다.
function getPlaybackAudioContext() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return null;
  if (state.playbackAudioContext?.state === "closed") state.playbackAudioContext = null;
  if (!state.playbackAudioContext) {
    try {
      state.playbackAudioContext = new AudioContext({ latencyHint: "interactive" });
    } catch {
      return null;
    }
    applyPlaybackContextSink();
    const resume = () => {
      state.playbackAudioContext?.resume?.().catch(() => {});
    };
    document.addEventListener("pointerdown", resume, { passive: true });
    document.addEventListener("keydown", resume);
  }
  if (state.playbackAudioContext.state !== "running") {
    state.playbackAudioContext.resume().catch(() => {});
  }
  return state.playbackAudioContext;
}

function applyPlaybackContextSink() {
  const context = state.playbackAudioContext;
  if (!context || typeof context.setSinkId !== "function") return;
  context.setSinkId(dom.outputDeviceSelect.value || "").catch(() => {});
}

function makePlaybackPipeline(stream) {
  const context = getPlaybackAudioContext();
  if (!context) return null;
  try {
    const source = context.createMediaStreamSource(stream);
    const gainNode = context.createGain();
    gainNode.gain.value = 1;
    source.connect(gainNode);
    gainNode.connect(context.destination);
    return { context, source, gainNode };
  } catch {
    return null;
  }
}

function applyRemoteVolumes() {
  if (dom.remoteMicVolumeValue && dom.remoteMicVolumeInput) {
    dom.remoteMicVolumeValue.textContent = `${dom.remoteMicVolumeInput.value}%`;
  }
  if (dom.remoteSystemVolumeValue && dom.remoteSystemVolumeInput) {
    dom.remoteSystemVolumeValue.textContent = `${dom.remoteSystemVolumeInput.value}%`;
  }
  for (const peer of state.peers.values()) {
    applyPlaybackVolume(peer.remote.mic);
    applyPlaybackVolume(peer.remote.system);
  }
}

function applyPlaybackVolume(playback) {
  if (!playback) return;
  // 듣기 권한이 없으면(스피커 차단) 원격 오디오를 음소거한다.
  const blocked = Boolean(state.listenBlocked || state.deafened);
  playback.audio.muted = blocked;

  const raw = getPlaybackVolumePercent(playback);
  const gain = Math.max(0, Math.min(2, raw / 100));
  playback.volumeGain = gain;
  const effGain = blocked ? 0 : gain;

  const pipeline = ensurePlaybackPipeline(playback);
  if (!pipeline) {
    if (playback.audio.srcObject !== playback.sourceStream) {
      playback.audio.srcObject = playback.sourceStream;
    }
    playback.audio.volume = effGain;
    playback.audio.play().catch(() => {});
    updatePlaybackOutputLevel(playback);
    return;
  }

  if (playback.audio.srcObject !== playback.sourceStream) {
    playback.audio.srcObject = playback.sourceStream;
  }
  playback.pipeline.gainNode.gain.value = effGain;
  playback.audio.volume = 0;
  playback.pipeline.context.resume()
    .catch(() => {})
    .finally(() => playback.audio.play().catch(() => {}));

  updatePlaybackOutputLevel(playback);
}

function getPlaybackVolumePercent(playback) {
  if (playback?.peerId) return getPeerVolume(playback.peerId, playback.role);
  const fallback = playback?.role === "system" ? dom.remoteSystemVolumeInput : dom.remoteMicVolumeInput;
  return Number(fallback?.value || 100);
}

function updatePlaybackOutputLevel(playback) {
  if (!playback) return;
  const muted = playback.audio?.muted || (playback.audio?.volume === 0 && !playback.pipeline);
  playback.outputLevel = muted ? 0 : (playback.level || 0) * (playback.volumeGain ?? 1);
}

function shouldMutePlaybackForEchoGuard() {
  return false;
}
