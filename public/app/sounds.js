// ===== 알림 소리 =====
const UI_SOUND_FILES = {
  in: "in", out: "out", dm: "DM", chat: "chat",
  micOn: "mic_on", micOff: "mic_off",
  screenOn: "screen_on", screenOff: "screen_off",
  soundOn: "sound_on", soundOff: "sound_off",
};
// 설정 탭에서 묶어서 켜고끄고/음량 조절하는 단위. on/off 짝은 같은 카테고리로 묶는다.
const UI_SOUND_CATEGORY = {
  in: "connect", out: "connect",
  micOn: "mic", micOff: "mic",
  screenOn: "screen", screenOff: "screen",
  soundOn: "sound", soundOff: "sound",
  chat: "chat", dm: "dm",
};
const UI_SOUND_CATEGORY_LABELS = {
  connect: "입장 · 퇴장", mic: "마이크 켜짐 · 꺼짐",
  screen: "화면 공유 시작 · 종료", sound: "소리 공유 시작 · 종료",
  chat: "채팅 메시지", dm: "DM · 맨션",
};

// 디코딩된 효과음 버퍼 캐시 — 매번 새로 받아오지 않아 재생이 밀리지 않는다.
const UI_SOUND_BUFFERS = {};

function preloadUiSounds() {
  for (const file of new Set(Object.values(UI_SOUND_FILES))) loadUiSoundBuffer(file);
}

async function loadUiSoundBuffer(file) {
  if (UI_SOUND_BUFFERS[file]) return UI_SOUND_BUFFERS[file];
  const context = getPlaybackAudioContext();
  if (!context) return null;
  try {
    const res = await fetch(`/sound/${file}.mp3`);
    const bytes = await res.arrayBuffer();
    const buffer = await context.decodeAudioData(bytes);
    UI_SOUND_BUFFERS[file] = buffer;
    return buffer;
  } catch {
    return null;
  }
}

function getSoundPref(category) {
  const p = state.soundPrefs[category] || {};
  const volume = Number(p.volume);
  return {
    enabled: p.enabled !== false,
    volume: Number.isFinite(volume) ? Math.max(0, Math.min(200, volume)) : 100,
  };
}

function setSoundPref(category, patch) {
  state.soundPrefs[category] = { ...getSoundPref(category), ...patch };
  localStorage.setItem("accordSoundPrefs", JSON.stringify(state.soundPrefs));
}

function renderSoundPrefs() {
  if (!dom.soundPrefsList) return;
  dom.soundPrefsList.innerHTML = "";
  for (const [category, label] of Object.entries(UI_SOUND_CATEGORY_LABELS)) {
    const pref = getSoundPref(category);
    const row = document.createElement("div");
    row.className = "sound-pref-row";

    const toggle = document.createElement("label");
    toggle.className = "switch";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = pref.enabled;
    checkbox.dataset.soundCategory = category;
    const toggleLabel = document.createElement("span");
    toggleLabel.textContent = label;
    toggle.append(checkbox, toggleLabel);

    const volume = document.createElement("input");
    volume.type = "range";
    volume.min = "0";
    volume.max = "200";
    volume.step = "5";
    volume.value = String(pref.volume);
    volume.dataset.soundCategory = category;
    const volumeValue = document.createElement("b");
    volumeValue.textContent = `${pref.volume}%`;

    row.append(toggle, volume, volumeValue);
    dom.soundPrefsList.append(row);
  }
}

// 화면/카메라/컴퓨터 사운드 공유 버튼: 실제 공유(OS 픽커·getUserMedia·재협상)를 기다리지 않고
// 클릭을 인식한 순간 나(로컬)와 방에 있는 다른 사람 모두에게 즉시 소리로 알린다.
function announceMediaIntent(sound) {
  if (!state.currentRoom) return;
  playUiSound(sound, state.currentRoom.id);
  sendSocket({ type: "media:intent", sound });
}

// roomId를 주면(입장·퇴장/채팅 등 특정 방에 속한 알림) 그 방이 음소거됐는지도 함께 확인한다.
function playUiSound(name, roomId) {
  const file = UI_SOUND_FILES[name];
  if (!file) return;
  if (roomId && isRoomMuted(roomId)) return;
  const pref = getSoundPref(UI_SOUND_CATEGORY[name]);
  if (!pref.enabled || pref.volume <= 0) return;
  const context = getPlaybackAudioContext();
  if (!context) {
    // ponytail: Web Audio API 없는 아주 오래된 브라우저용 폴백, 100% 이상 증폭·출력장치 선택은 못 함
    const audio = new Audio(`/sound/${file}.mp3`);
    audio.volume = Math.min(1, pref.volume / 100);
    audio.play().catch(() => {});
    return;
  }
  const cached = UI_SOUND_BUFFERS[file];
  if (cached) {
    playUiSoundBuffer(context, cached, pref.volume);
  } else {
    loadUiSoundBuffer(file).then((buffer) => { if (buffer) playUiSoundBuffer(context, buffer, pref.volume); });
  }
}

function playUiSoundBuffer(context, buffer, volumePercent) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  const gainNode = context.createGain();
  gainNode.gain.value = Math.max(0, volumePercent / 100);
  source.connect(gainNode);
  gainNode.connect(context.destination);
  source.start(0);
}
