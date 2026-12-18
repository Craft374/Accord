// ===== 통화 화면 (통화로 부르기 · 참가자 · 컨트롤 · 통화 캡슐) =====
function showCallRing(message) {
  if (state.currentRoom?.id === message.roomId) return;
  document.querySelector(".call-ring")?.remove();
  const box = el("div", "call-ring");
  box.setAttribute("role", "alertdialog");
  const text = el("div", "call-ring-text");
  text.append(el("b", "", `${message.from?.name || "누군가"}님이 부릅니다`), el("small", "", `${message.channelName} · ${message.roomName} (${message.count}명 통화 중)`));
  const join = el("button", "primary", "참가");
  const later = el("button", "ghost", "나중에");
  join.type = later.type = "button";
  box.append(text, join, later);
  const close = () => { clearTimeout(timer); box.remove(); };
  const timer = setTimeout(close, 30000);
  later.addEventListener("click", close);
  join.addEventListener("click", () => {
    close();
    if (!state.channels.some((c) => c.id === message.channelId)) return;
    closeDmMode();
    selectChannel(message.channelId);
    openRoom(message.roomId, "voice");
  });
  document.body.append(box);
  playUiSound("dm");
}

function renderCurrentRoom() {
  if (!state.currentRoom) {
    dom.currentRoomName.textContent = "통화 없음";
    dom.currentRoomMeta.textContent = "방에 들어가면 마이크가 켜집니다.";
    markRoomNameClickable(dom.currentRoomName, null);
    stopCallRuntimeTimer();
    return;
  }
  dom.currentRoomName.textContent = state.currentRoom.name;
  markRoomNameClickable(dom.currentRoomName, state.channels.find((c) => c.id === state.currentRoom.channelId));
  dom.currentRoomMeta.textContent = currentRoomMetaText();
  startCallRuntimeTimer();
}

function currentRoomMetaText() {
  const r = state.currentRoom;
  if (!r) return "";
  const started = r.startedAt || state.roomsMeta?.[r.id]?.startedAt || 0;
  const runtime = started ? ` · 통화 ${formatDuration(Date.now() - started)}` : "";
  return `${r.count}/${r.limit}명${runtime}`;
}

// 통화 경과 시간을 1초마다 갱신한다(방에 있을 때만).
function startCallRuntimeTimer() {
  if (state.callRuntimeTimer) return;
  state.callRuntimeTimer = window.setInterval(() => {
    if (!state.currentRoom) { stopCallRuntimeTimer(); return; }
    dom.currentRoomMeta.textContent = currentRoomMetaText();
    const time = dom.callCapsule?.querySelector(".call-capsule-time");
    if (time) time.textContent = callCapsuleTime();
  }, 1000);
}

function stopCallRuntimeTimer() {
  if (state.callRuntimeTimer) { clearInterval(state.callRuntimeTimer); state.callRuntimeTimer = 0; }
}

// 통화 도크의 ▾ 캐럿 → 설정 팝오버(사운드 · 화면 공유) 토글. 바깥 클릭·Esc 로 닫힌다.
function bindCallDockPopovers() {
  const dock = document.querySelector("#callDock");
  if (!dock) return;
  const closeAll = () => dock.querySelectorAll(".call-dock-pop").forEach((p) => { p.hidden = true; });
  dock.addEventListener("click", (event) => {
    const caret = event.target?.closest?.("[data-dock-pop]");
    if (caret) {
      const pop = dock.querySelector(`#${caret.dataset.dockPop}`);
      const willOpen = pop && pop.hidden;
      closeAll();
      if (pop) pop.hidden = !willOpen;
      if (willOpen && pop.id === "callDockPopScreen") refreshScreenTargets();
      return;
    }
    if (event.target?.closest?.("[data-dock-pop-close]")) closeAll();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target?.closest?.("#callDock")) closeAll();
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAll();
  });
}

function renderParticipants() {
  dom.participantList.innerHTML = "";
  if (!state.currentRoom) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "참가자가 없습니다.";
    dom.participantList.append(empty);
    return;
  }
  appendParticipant({
    id: "local",
    name: getUserName(),
    note: state.rawMicTrack ? "" : "마이크 없음",
    muted: state.muted || !state.rawMicTrack,
    sharing: state.screenSharing,
    self: true,
    userId: state.auth.user?.id || "",
  });
  for (const peer of state.peers.values()) {
    appendParticipant({
      id: peer.id,
      name: peer.name,
      // 연결 문제(연결 중·재연결 중)만 이름표에 덧붙인다
      note: peer.state !== "연결됨" ? peer.state : "",
      muted: Boolean(peer.remoteStatus?.mic?.muted),
      sharing: peer.remote.screen?.track?.readyState === "live",
      peer,
      userId: peer.userId || "",
    });
  }
  // 인원수에 맞춰 칸이 화면을 꽉 채우게 열 수를 정한다(1명 1열, 2~4명 2열, 5~9명 3열 …).
  dom.participantList.style.setProperty("--cols", String(Math.ceil(Math.sqrt(state.peers.size + 1))));
  paintPeerVolumes();
  updateParticipantMeters();
  renderCallCapsule();
}

// 통화 칸 하나(시안 Accord-mockups/call-ui-2.html): 사람마다 다른 색 바탕 · 큰 얼굴(말하면 초록 링) ·
// 아래 받침에 이름표와 소리 막대 두 줄(목소리 · 컴퓨터 소리). 남의 막대는 곧 볼륨 조절기. 프로필·관리는 ⋯(우클릭도 같음).
// 화면 공유 중이면 LIVE, 아직 안 보는 공유는 칸 전체가 "화면 보기" 버튼.
function appendParticipant({ id, name, note = "", muted = false, sharing = false, self = false, peer = null, userId = "" }) {
  const card = document.createElement("div");
  card.className = "participant-card";
  card.dataset.participantId = String(id);
  let hue = 0;
  for (const ch of userId || name || "") hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  card.style.setProperty("--c", `hsl(${hue} 50% 58%)`);

  const avatar = document.createElement("span");
  avatar.className = "participant-avatar";
  avatar.textContent = (name || "?").trim().slice(0, 1) || "?";
  const member = userId && state.channels.find((c) => c.id === state.currentRoom?.channelId)?.members?.find((m) => m.id === userId);
  if (member?.avatar) setAvatar(avatar, member);

  const tag = document.createElement("span");
  tag.className = "participant-tag";
  const title = document.createElement("strong");
  title.textContent = name;
  if (userId) {
    title.classList.add("profile-link");
    title.dataset.profileUser = userId;
    title.title = "프로필 보기";
  }
  tag.append(title);
  const small = [self ? "(나)" : "", note].filter(Boolean).join(" · ");
  if (small) tag.insertAdjacentHTML("beforeend", `<small>${escapeHtml(small)}</small>`);
  const foot = document.createElement("div");
  foot.className = "participant-foot";
  foot.append(tag);
  foot.insertAdjacentHTML("beforeend", `<div class="participant-levels">${volumeLineHtml(peer, "mic", muted)}${volumeLineHtml(peer, "system")}</div>`);
  card.append(avatar, foot);

  const watching = peer && sharing && state.selectedScreenPeerId === peer.id;
  if (sharing) card.insertAdjacentHTML("beforeend", `<span class="participant-live">${watching ? "보는 중" : "LIVE"}</span>`);
  if (peer) {
    card.dataset.peerId = peer.id;
    card.classList.toggle("watching", Boolean(watching));
    if (sharing && !watching) {
      card.classList.add("live");
      card.dataset.screenPeerId = peer.id;
      card.insertAdjacentHTML("beforeend", `<button class="participant-watch" type="button">${uiIcon("eye")}화면 보기</button>`);
    }
    if (participantMenuItems(peer).length) card.insertAdjacentHTML("beforeend", `<button class="participant-more" type="button" data-participant-more title="더 보기" aria-label="더 보기">${uiIcon("more")}</button>`);
  }
  dom.participantList.append(card);
}

// 소리 막대 한 줄. 남(peer)이면 막대가 곧 볼륨 조절기(0~200%, 흰 손잡이), 나(peer 없음)는 소리만 보인다.
// 소리 크기(--lv)는 updateParticipantMeters, 볼륨(--vr · % 글자)은 paintPeerVolumes 가 칠한다.
function volumeLineHtml(peer, role, muted = false) {
  const icon = role === "mic" ? (muted ? "micoff" : "mic") : "snd";
  const label = role === "mic" ? "목소리" : "컴퓨터 소리";
  if (!peer) return `<div class="vol-line${muted ? " off" : ""}" data-role="${role}"><span class="vol-ico" title="${label}">${uiIcon(icon)}</span><span class="vol-track"><i class="vol-level"></i></span></div>`;
  const id = escapeHtml(peer.id);
  return `<div class="vol-line${muted ? " src-muted" : ""}" data-role="${role}" data-vol-peer="${id}">` +
    `<button class="vol-ico" type="button" data-vol-mute title="${label} 끄기 · 켜기" aria-label="${escapeHtml(peer.name)} ${label} 끄기 · 켜기">${uiIcon(icon)}</button>` +
    `<span class="vol-track" title="끌거나 휠로 조절 · 두 번 누르면 100%"><i class="vol-level"></i><input type="range" min="0" max="200" step="5" aria-label="${escapeHtml(peer.name)} ${label} 크기"></span><em></em></div>`;
}

function paintPeerVolumes() {
  document.querySelectorAll(".vol-line[data-vol-peer]").forEach((line) => {
    const v = getPeerVolume(line.dataset.volPeer, line.dataset.role);
    line.style.setProperty("--vr", String(v / 200));
    line.classList.toggle("changed", v !== 100);
    line.classList.toggle("zero", v === 0);
    line.classList.toggle("off", v === 0 || line.classList.contains("src-muted"));
    const input = line.querySelector("input");
    if (input && Number(input.value) !== v) input.value = String(v);
    line.querySelector("em").textContent = `${v}%`;
  });
}

function changePeerVolume(peerId, role, value) {
  setPeerVolume(peerId, role, value);
  const peer = state.peers.get(peerId);
  if (peer) applyPlaybackVolume(peer.remote[role]);
  paintPeerVolumes();
}

// 막대 조절: 끌기(range) · 휠 5%씩 · 두 번 누르면 100% · 아이콘은 끄기/되돌리기. 통화 칸과 캡슐 판이 같이 쓴다.
function bindVolumeLines(root) {
  if (!root) return;
  const lineOf = (event) => event.target?.closest?.(".vol-line[data-vol-peer]");
  root.addEventListener("input", (event) => {
    const line = lineOf(event);
    if (line && event.target.type === "range") changePeerVolume(line.dataset.volPeer, line.dataset.role, event.target.value);
  });
  root.addEventListener("wheel", (event) => {
    const line = lineOf(event);
    if (!line || !event.deltaY) return;
    event.preventDefault();
    const { volPeer, role } = line.dataset;
    changePeerVolume(volPeer, role, getPeerVolume(volPeer, role) + (event.deltaY < 0 ? 5 : -5));
  }, { passive: false });
  root.addEventListener("dblclick", (event) => {
    const line = lineOf(event);
    if (line && event.target.type === "range") changePeerVolume(line.dataset.volPeer, line.dataset.role, 100);
  });
  root.addEventListener("click", (event) => {
    const line = event.target?.closest?.("[data-vol-mute]") && lineOf(event);
    if (!line) return;
    const { volPeer, role } = line.dataset;
    const key = `${volPeer}:${role}`;
    const v = getPeerVolume(volPeer, role);
    if (v) state.peerVolumeBeforeMute[key] = v;
    changePeerVolume(volPeer, role, v ? 0 : state.peerVolumeBeforeMute[key] || 100);
  });
}

// 참가자 ⋯ 메뉴(⋯ 버튼·우클릭 공용): 프로필 · (대표자면) 관리. 볼륨은 칸의 소리 막대에서 바로 조절한다.
function openParticipantMenu(peer, pos) {
  const items = participantMenuItems(peer);
  if (items.length) openChatContextMenu(items, pos);
}

function participantMenuItems(peer) {
  const items = [];
  if (peer.userId) {
    items.push({ label: "프로필 보기", action: () => {
      const anchor = dom.participantList.querySelector(`[data-peer-id="${cssEscape(peer.id)}"] [data-profile-user]`);
      openProfileCard(peer.userId, anchor, { id: peer.userId, displayName: peer.name, code: "----" });
    } });
  }
  // 관리는 대표자만, 그리고 다른 대표자에게는 쓸 수 없다(서버도 같은 규칙으로 재확인함).
  if (canModerateCall() && !isPeerCallOwner(peer)) {
    items.push({ label: "마이크 끄기", action: () => handleCallModeration("force-mute", peer.id) });
    if (peer.remote.screen?.track?.readyState === "live") {
      items.push({ label: "화면 공유 끄기", action: () => handleCallModeration("force-screen-off", peer.id) });
    }
    if (peer.remote.system?.track?.readyState === "live") {
      items.push({ label: "소리 공유 끄기", action: () => handleCallModeration("force-sound-off", peer.id) });
    }
    items.push({ label: "통화방에서 내보내기", danger: true, action: () => handleCallModeration("kick", peer.id) });
  }
  return items;
}

// 현재 통화가 속한 채널(권한 판단용). state.currentChannelId 가 아니라 통화방 채널을 쓴다.
function currentCallChannel() {
  const id = state.currentRoom?.channelId;
  return id ? state.channels.find((c) => c.id === id) || null : null;
}

function canModerateCall() {
  return isChannelOwner(currentCallChannel());
}

function isPeerCallOwner(peer) {
  const ch = currentCallChannel();
  if (!ch || !peer?.userId) return false;
  return ch.ownerId === peer.userId || (ch.managerIds || []).includes(peer.userId);
}

function handleCallModeration(action, peerId) {
  if (!state.currentRoom || !peerId) return;
  const peer = state.peers.get(peerId);
  if (!peer) return;
  if (action === "force-mute") {
    sendSocket({ type: "room:force-mute", roomId: state.currentRoom.id, targetId: peerId });
    setMessage(`${peer.name}님을 음소거했습니다.`);
  } else if (action === "force-screen-off") {
    sendSocket({ type: "room:force-screen-off", roomId: state.currentRoom.id, targetId: peerId });
    setMessage(`${peer.name}님의 화면 공유를 껐습니다.`);
  } else if (action === "force-sound-off") {
    sendSocket({ type: "room:force-sound-off", roomId: state.currentRoom.id, targetId: peerId });
    setMessage(`${peer.name}님의 소리 공유를 껐습니다.`);
  } else if (action === "kick") {
    if (!confirm(`${peer.name}님을 통화방에서 내보낼까요?`)) return;
    sendSocket({ type: "room:kick-user", roomId: state.currentRoom.id, targetId: peerId });
  }
}

function updateParticipantMeters() {
  // 말하는 중이면 얼굴에 초록 링(talking) — 통화 칸과 캡슐 볼륨 판 둘 다.
  const talking = (level) => (level || 0) * 420 > 8;
  dom.participantList?.querySelector('[data-participant-id="local"]')?.classList.toggle("talking", talking(state.liveEchoGuard.sendMicLevel));

  let remoteMicLevel = 0;
  for (const peer of state.peers.values()) {
    const mic = peer.remote.mic?.level || 0;
    remoteMicLevel = Math.max(remoteMicLevel, mic);
    const sel = `[data-peer-id="${cssEscape(peer.id)}"]`;
    dom.participantList?.querySelector(sel)?.classList.toggle("talking", talking(mic));
    dom.callCapsule?.querySelector(`.call-capsule-mixr${sel}`)?.classList.toggle("talking", talking(mic));
  }
  dom.remoteMeter?.style?.setProperty("--level", `${Math.min(100, Math.round(remoteMicLevel * 420))}%`);

  // 소리 막대 · 캡슐 물결: 여러 소리 루프가 매 프레임 부르므로 30fps 정도로만 칠한다.
  const now = performance.now();
  if (now - state.meterPaintAt < 33) return;
  state.meterPaintAt = now;
  const norm = (level) => Math.min(1, (level || 0) * 4.2);
  for (const root of [dom.participantList, dom.callCapsule]) {
    root?.querySelectorAll(".vol-line").forEach((line) => {
      const role = line.dataset.role;
      const level = line.dataset.volPeer
        ? state.peers.get(line.dataset.volPeer)?.remote[role]?.level
        : role === "mic" ? state.liveEchoGuard.sendMicLevel : state.liveEchoGuard.systemLevel;
      line.style.setProperty("--lv", norm(level).toFixed(2));
    });
  }
  const loud = norm(Math.max(remoteMicLevel, state.liveEchoGuard.sendMicLevel || 0));
  dom.callCapsule?.querySelectorAll(".call-capsule-eq i").forEach((bar, i) => {
    bar.style.setProperty("--h", (loud * [0.6, 1, 0.75, 0.45][i] * (0.7 + Math.random() * 0.3)).toFixed(2));
  });
}

function updateControls() {
  const inRoom = Boolean(state.currentRoom);
  const wasInCall = document.body.classList.contains("in-call");
  document.body.classList.toggle("in-call", inRoom);
  if (wasInCall !== inRoom) remeasureMemoEditors();
  // 들어온 순간만 칸·도크가 떠오른다(채팅에서 통화 화면으로 돌아올 때는 안 움직인다)
  if (!wasInCall && inRoom) {
    document.body.classList.add("call-entering");
    setTimeout(() => document.body.classList.remove("call-entering"), 800);
  }
  if (!inRoom) document.body.classList.remove("home-open");
  const canShareSystem = isDirectSystemAudioSupported() || isVirtualSystemAudioSupported();
  const canSendScreen = isScreenShareSendSupported();
  // 통화방 권한(발언·소리공유·화면공유). 대표/관리자는 항상 전권.
  const rp = inRoom ? currentRoomPerms() : null;
  const denyVoice = Boolean(rp) && !rp.owner && rp.voice === false;
  const denySound = Boolean(rp) && !rp.owner && rp.sound === false;
  const denyScreen = Boolean(rp) && !rp.owner && rp.screen === false;
  // 발언 금지 시 강제 음소거, 듣기 금지 시 원격 오디오 음소거.
  if (denyVoice && !state.muted) {
    state.muted = true;
    applyMicTrackEnabled();
  }
  applyListenBlock(denyVoice);
  dom.leaveButton.disabled = !inRoom;
  // 마이크는 통화방 밖에서도 켜고 끌 수 있다(다음 입장 때 적용될 선호로 저장됨). 권한으로 막힌 경우만 잠근다.
  dom.muteButton.disabled = denyVoice;
  dom.muteButton.title = denyVoice
    ? "이 통화방에서 마이크·스피커 권한이 없습니다."
    : state.muted ? "마이크 꺼짐 · 클릭해서 켜기" : "마이크 켜짐 · 클릭해서 끄기";
  dom.repairAudioButton.disabled = !inRoom || !state.rawMicTrack || state.applyingSettings;
  // 라벨은 "마이크" 고정 — 켜짐/꺼짐은 색(빨강)과 슬래시 아이콘으로만 표시한다.
  dom.muteButton.classList.toggle("is-off", state.muted);
  dom.muteButton.setAttribute("aria-pressed", state.muted ? "true" : "false");
  dom.systemAudioAction.hidden = !canShareSystem || denySound;
  dom.systemAudioToggle.disabled = !canShareSystem || state.applyingSettings || denySound;
  dom.systemAudioToggle.checked = state.systemSharing || (!inRoom && dom.systemAudioToggle.checked);
  if (!canShareSystem || denySound) dom.systemAudioToggle.checked = false;
  const sharingScreen = state.screenSharing && state.screenSource === "screen";
  const sharingCamera = state.screenSharing && state.screenSource === "camera";
  dom.screenShareButton.hidden = !canSendScreen || denyScreen;
  dom.screenSharePanel.hidden = !canSendScreen || denyScreen;
  // 카메라 공유 중에는 화면 공유 버튼을 잠가(한 슬롯 공유), 반대도 마찬가지.
  dom.screenShareButton.disabled = !canSendScreen || !inRoom || state.applyingSettings || denyScreen || sharingCamera;
  if (dom.openScreenTestButton) dom.openScreenTestButton.disabled = !canSendScreen || typeof desktop.openScreenTestWindow !== "function";
  dom.screenShareButton.classList.toggle("is-active", sharingScreen);
  dom.screenShareButton.title = sharingScreen ? "화면 공유 중 · 클릭해서 중지" : "화면 공유 시작";
  if (dom.cameraShareButton) {
    dom.cameraShareButton.hidden = !canSendScreen || denyScreen;
    dom.cameraShareButton.disabled = !canSendScreen || !inRoom || state.applyingSettings || denyScreen || sharingScreen;
    dom.cameraShareButton.textContent = sharingCamera ? "카메라 끄기" : "카메라";
  }
  dom.systemInputField.hidden = !isVirtualSystemAudioSupported();
  dom.systemInputDeviceSelect.disabled = !isVirtualSystemAudioSupported() || state.applyingSettings;
  if (dom.refreshProgramAudioButton) dom.refreshProgramAudioButton.disabled = state.applyingSettings;
  updateProgramAudioControls();
  updateSetupStatus();

  // 우상단 통화 상태 아이콘. 마이크는 통화방 밖에서도 항상 표시, 화면·소리공유는 통화 중에만
  // (설정에서 전체를 껐다 켤 수 있음).
  if (dom.callStatusIcons) {
    dom.callStatusIcons.hidden = false;
    dom.callIconScreen.hidden = !inRoom || state.callStatusIconsHidden || dom.screenShareButton.hidden;
    dom.callIconScreen.disabled = dom.screenShareButton.disabled;
    dom.callIconScreen.setAttribute("aria-pressed", String(sharingScreen));
    dom.callIconScreen.title = sharingScreen ? "화면 공유 중 · 클릭해서 끄기" : "화면 공유 켜기";
    dom.callIconSound.hidden = !inRoom || state.callStatusIconsHidden || dom.systemAudioAction.hidden;
    dom.callIconSound.disabled = dom.systemAudioToggle.disabled;
    dom.callIconSound.setAttribute("aria-pressed", String(state.systemSharing));
    dom.callIconSound.title = state.systemSharing ? "컴퓨터 사운드 공유 중 · 클릭해서 끄기" : "컴퓨터 사운드 공유 켜기";
    dom.callIconMic.disabled = dom.muteButton.disabled;
    dom.callIconMic.classList.toggle("muted", state.muted);
    dom.callIconMic.title = state.muted ? "마이크 꺼짐 · 클릭해서 켜기" : "마이크 켜짐 · 클릭해서 끄기";
    const micSlash = dom.callIconMic.querySelector(".mic-slash");
    if (micSlash) micSlash.hidden = !state.muted;
  }
  if (dom.deafenButton) {
    dom.deafenButton.disabled = !inRoom || denyVoice;
    dom.deafenButton.classList.toggle("is-off", Boolean(state.deafened));
    dom.deafenButton.setAttribute("aria-pressed", state.deafened ? "true" : "false");
    dom.deafenButton.title = state.deafened ? "소리 꺼짐 · 클릭해서 다시 듣기" : "소리 끄기 · 다른 사람 목소리를 듣지 않습니다";
  }
  renderCallCapsule();
}

// 통화 중에 다른 방을 보고 있으면 작은 통화 줄을 띄운다(보이기 여부는 CSS: body.in-call + *-open).
// 시안 Accord-mockups/call-ui-2.html A: 손잡이 · 방 이름+물결 | 마이크 · 소리 · 공유 · 나가기.
// 공유 버튼은 화면/컴퓨터 소리 스위치 판, 방 이름에 올려 두면 사람별 볼륨 판.
function renderCallCapsule() {
  const cap = dom.callCapsule;
  if (!cap) return;
  const room = state.currentRoom;
  if (!room) {
    cap.innerHTML = "";
    state.capsuleSig = "";
    cap.classList.remove("mix-open", "share-open");
    return;
  }
  const channel = state.channels.find((c) => c.id === room.channelId);
  const label = escapeHtml(room.channelId !== state.currentChannelId && channel ? `${room.name} · ${channel.name}` : room.name);
  const share = getActiveScreenShares().find((s) => s.id !== "local");
  const watching = share && state.selectedScreenPeerId && state.selectedScreenPeerId !== "local";
  const soundOk = !dom.systemAudioAction?.hidden;
  const sharing = Number(Boolean(state.screenSharing)) + Number(soundOk && Boolean(state.systemSharing));
  const peers = [...state.peers.values()];
  const html = `
    <span class="call-capsule-grip" title="끌어서 옮기기"><svg viewBox="0 0 8 16" aria-hidden="true"><circle cx="2" cy="3" r="1.3"/><circle cx="6" cy="3" r="1.3"/><circle cx="2" cy="8" r="1.3"/><circle cx="6" cy="8" r="1.3"/><circle cx="2" cy="13" r="1.3"/><circle cx="6" cy="13" r="1.3"/></svg></span>
    <button class="call-capsule-room" type="button" data-cap="call" aria-label="통화 화면으로">${share && !watching ? '<span class="call-capsule-live"></span>' : ""}<b>${label}</b><span class="call-capsule-eq"><i></i><i></i><i></i><i></i></span><svg class="call-capsule-ring" aria-hidden="true"><rect pathLength="100"/></svg></button>
    <span class="call-capsule-sep"></span>
    <button class="call-capsule-btn${state.muted ? " off" : ""}" type="button" data-cap="mute" title="${state.muted ? "마이크 켜기" : "마이크 끄기"} (Ctrl+Shift+M)">${uiIcon(state.muted ? "micoff" : "mic")}</button>
    <button class="call-capsule-btn${state.deafened ? " off" : ""}" type="button" data-cap="deafen" title="${state.deafened ? "소리 켜기" : "소리 끄기"}">${uiIcon(state.deafened ? "spkoff" : "spk")}</button>
    <button class="call-capsule-btn${sharing ? " on" : ""}" type="button" data-cap="sharemenu" title="${sharing ? "공유 중" : "공유"}">${uiIcon("cast")}${sharing > 1 ? '<span class="call-capsule-cnt">2</span>' : ""}</button>
    <button class="call-capsule-btn end" type="button" data-cap="leave" title="통화 나가기">${uiIcon("end")}</button>
    <div class="call-capsule-pop share">
      <button class="call-capsule-row${state.screenSharing ? " on" : ""}" type="button" data-cap="share">${uiIcon("scr")}내 화면 공유<span class="call-capsule-tg"></span></button>
      ${soundOk ? `<button class="call-capsule-row${state.systemSharing ? " on" : ""}" type="button" data-cap="sound"${dom.systemAudioToggle?.disabled ? " disabled" : ""}>${uiIcon("snd")}컴퓨터 소리 공유<span class="call-capsule-tg"></span></button>` : ""}
    </div>
    <div class="call-capsule-pop mix">
      <div class="call-capsule-mixh"><b>${label}</b><span class="call-capsule-time"></span>${share && !watching ? `<button type="button" data-cap="watch">${uiIcon("eye")}${escapeHtml(share.name)} 화면 보기</button>` : ""}</div>
      ${peers.map((p) => `<div class="call-capsule-mixr" data-peer-id="${escapeHtml(p.id)}"><span class="call-capsule-face"></span><b>${escapeHtml(p.name)}</b><div class="participant-levels">${volumeLineHtml(p, "mic", Boolean(p.remoteStatus?.mic?.muted))}${volumeLineHtml(p, "system")}</div></div>`).join("")}
      <div class="call-capsule-hint">${peers.length ? "끌거나 휠 · 두 번 누르면 100% · 아이콘 누르면 끄기" : "아직 혼자입니다."}</div>
    </div>`;
  if (state.capsuleSig !== html) {
    cap.innerHTML = html;
    state.capsuleSig = html;
    cap.querySelectorAll(".call-capsule-mixr").forEach((row) => {
      const peer = state.peers.get(row.dataset.peerId);
      setAvatar(row.querySelector(".call-capsule-face"), channel?.members?.find((m) => m.id === peer?.userId) || { displayName: peer?.name });
    });
    paintPeerVolumes();
  }
  cap.querySelector(".call-capsule-time").textContent = callCapsuleTime();
  placeCallCapsule();
}
// 캡슐은 .layout 안에서 지금 보이는 가운데 칸(채팅 · 메모 · 그림판 …)의 아래 가운데에 뜬다.
// 칸 크기는 창 · 옆 칸 접기 · 옆 채팅으로 바뀌므로 칸들을 지켜보다 다시 맞춘다.
// 캡슐이 붙는 칸: 지금 보이는 가운데 칸 중 가장 왼쪽(메모 옆 채팅이면 메모).
function capsulePanel() {
  return [...document.querySelectorAll(".main-empty, .chat-panel, .memo-panel, .draw-panel, .table-panel, .log-panel, .ai-panel, .dm-panel")]
    .filter((p) => p.offsetWidth > 0)
    .sort((a, b) => a.offsetLeft - b.offsetLeft)[0];
}
// .layout 기준 세로 위치(CSS px). .app 의 zoom 때문에 rect 대신 offset 을 더한다.
function layoutTop(el) {
  let y = 0;
  for (let n = el; n && n !== dom.layout; n = n.offsetParent) y += n.offsetTop;
  return y;
}
// 캡슐 자리: 칸의 위/아래(t·b) × 왼·가운데·오른(l·c·r). 기본은 아래 가운데 = 입력칸 바로 위. 끌어서 바꾸면 기억한다.
function placeCallCapsule() {
  const cap = dom.callCapsule;
  if (!cap || cap.classList.contains("dragging")) return;
  if (!state.capsuleObserver && window.ResizeObserver) {
    state.capsuleObserver = new ResizeObserver(() => placeCallCapsule());
    document.querySelectorAll(".main-empty, .chat-panel, .memo-panel, .draw-panel, .table-panel, .log-panel, .ai-panel, .dm-panel").forEach((p) => state.capsuleObserver.observe(p));
  }
  const panel = capsulePanel();
  if (!panel) return;
  const anchor = /^[tb][lcr]$/.test(localStorage.getItem("accordCapsuleAnchor") || "") ? localStorage.getItem("accordCapsuleAnchor") : "bc";
  const { x, y } = capsuleSpot(panel, anchor);
  cap.style.setProperty("--cap-x", `${x}px`);
  cap.style.setProperty("--cap-y", `${y}px`);
  const wasTop = document.body.classList.contains("capsule-top");
  document.body.classList.toggle("capsule-top", anchor[0] === "t");
  if (wasTop !== (anchor[0] === "t")) remeasureMemoEditors();
  cap.classList.toggle("anchor-right", anchor[1] === "r");
}
// 자리(anchor) → 캡슐 가운데 x · 위 y(.layout 기준 CSS px).
function capsuleSpot(panel, [v, h]) {
  const cap = dom.callCapsule;
  const pad = 12;
  const half = cap.offsetWidth / 2;
  const x = h === "l" ? panel.offsetLeft + pad + half
    : h === "r" ? panel.offsetLeft + panel.offsetWidth - pad - half
    : panel.offsetLeft + panel.offsetWidth / 2;
  let y;
  if (v === "t") {
    // 제목 줄(메모는 그 밑 탭 줄까지) 바로 밑.
    const head = [...panel.querySelectorAll(":scope > header, :scope > .memo-tabs, .dm-conv-head:not([hidden])")].filter((el) => el.offsetHeight > 0).at(-1);
    y = (head ? layoutTop(head) + head.offsetHeight : layoutTop(panel)) + 10;
  } else {
    // 입력칸이 있는 칸(채팅·DM·AI)은 입력칸 바로 위, 없으면 칸 바닥.
    const composer = panel.querySelector(".chat-composer, .ai-composer, .dm-composer:not([hidden])");
    y = (composer ? layoutTop(composer) : layoutTop(panel) + panel.offsetHeight) - cap.offsetHeight - 10;
  }
  return { x: Math.round(x), y: Math.round(y) };
}
// 지금 캡슐 위치에서 가장 가까운 자리.
function capsuleAnchorAt(panel) {
  const cap = dom.callCapsule;
  const rel = (cap.offsetLeft - panel.offsetLeft) / panel.offsetWidth;
  const mid = cap.offsetTop + cap.offsetHeight / 2;
  return (mid < layoutTop(panel) + panel.offsetHeight / 2 ? "t" : "b") + (rel < 1 / 3 ? "l" : rel > 2 / 3 ? "r" : "c");
}
// 캡슐을 끌어 옮기고, 놓으면 가장 가까운 자리(위/아래 × 왼·가운데·오른)로 붙는다.
// 끄는 동안엔 놓으면 붙을 자리 하나만 흐린 윤곽(.call-capsule-ghost)으로 보인다.
function startCapsuleDrag(event) {
  const cap = dom.callCapsule;
  if (event.button !== 0 || !cap || !event.target?.closest?.(".call-capsule-grip")) return; // 손잡이(⋮⋮)만 잡힌다
  event.preventDefault();
  const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
  const sx = event.clientX, sy = event.clientY;
  const x0 = cap.offsetLeft, y0 = cap.offsetTop; // left 가 가운데 x(translateX(-50%)는 offset 에 안 잡힘)
  const panel = capsulePanel();
  let dragging = false;
  let ghost = null;
  const move = (e) => {
    const dx = (e.clientX - sx) / scale, dy = (e.clientY - sy) / scale;
    if (!dragging) {
      if (Math.hypot(dx, dy) < 5) return; // 살짝 흔들린 클릭은 버튼 누름으로 둔다
      dragging = true;
      cap.classList.add("dragging");
      if (panel) {
        ghost = document.createElement("div");
        ghost.className = "call-capsule-ghost";
        ghost.style.width = `${cap.offsetWidth}px`;
        ghost.style.height = `${cap.offsetHeight}px`;
        cap.before(ghost);
      }
    }
    cap.style.setProperty("--cap-x", `${Math.round(x0 + dx)}px`);
    cap.style.setProperty("--cap-y", `${Math.round(y0 + dy)}px`);
    if (ghost) {
      const { x, y } = capsuleSpot(panel, capsuleAnchorAt(panel));
      ghost.style.left = `${x}px`;
      ghost.style.top = `${y}px`;
    }
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    ghost?.remove();
    if (!dragging) return;
    cap.dataset.dragged = "1";
    setTimeout(() => delete cap.dataset.dragged, 0); // 놓을 때 따라오는 click 한 번만 막는다
    if (panel) localStorage.setItem("accordCapsuleAnchor", capsuleAnchorAt(panel));
    cap.classList.remove("dragging");
    placeCallCapsule(); // 붙는 자리로 미끄러져 간다(CSS transition)
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}
function callCapsuleTime() {
  const r = state.currentRoom;
  const started = r?.startedAt || state.roomsMeta?.[r?.id]?.startedAt || 0;
  return started ? formatDuration(Date.now() - started) : `${r?.count || 1}명`;
}
// 캡슐에서 통화 화면으로 돌아가기: DM · 다른 채널 · 열어 둔 방을 닫고 통화방을 연다.
function showCallView() {
  const room = state.currentRoom;
  if (!room) return;
  closeDmMode();
  if (room.channelId) selectChannel(room.channelId);
  openRoom(room.id, "voice");
}
function toggleDeafen() {
  state.deafened = !state.deafened;
  applyRemoteVolumes();
  updateControls();
}

function savePeerVolumes() {
  localStorage.setItem("voiceChatPeerVolumes", JSON.stringify(state.peerVolumes));
}

// 사람별 볼륨은 계정(userId) 기준으로 저장한다 — 연결 id 는 접속마다 바뀌어 다음 통화에 초기화된다.
// shortcut: 같은 계정의 두 기기는 볼륨 하나를 같이 쓴다, 기기별로 나눠야 하면 키에 기기 구분을 더할 것.
function peerVolumeKey(peerId) {
  return state.peers.get(peerId)?.userId || peerId;
}

function getPeerVolume(peerId, role) {
  const value = Number(state.peerVolumes?.[peerVolumeKey(peerId)]?.[role]);
  if (Number.isFinite(value)) return Math.max(0, Math.min(200, value));
  return 100;
}

function setPeerVolume(peerId, role, value) {
  if (!peerId || (role !== "mic" && role !== "system")) return;
  const percent = Math.max(0, Math.min(200, Number(value) || 0));
  const key = peerVolumeKey(peerId);
  state.peerVolumes[key] = {
    mic: getPeerVolume(peerId, "mic"),
    system: getPeerVolume(peerId, "system"),
    ...(state.peerVolumes[key] || {}),
    [role]: percent,
  };
  savePeerVolumes();
}

function isRoomMuted(roomId) {
  return Boolean(roomId) && state.mutedRooms.has(roomId);
}

function toggleRoomMute(roomId) {
  if (!roomId) return;
  if (state.mutedRooms.has(roomId)) state.mutedRooms.delete(roomId);
  else state.mutedRooms.add(roomId);
  localStorage.setItem("accordMutedRooms", JSON.stringify([...state.mutedRooms]));
  renderRooms();
}
