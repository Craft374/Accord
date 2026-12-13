const desktop = window.voiceDesktop || { isDesktop: false, platform: "" };
const serverUrl = location.origin;

// 클라이언트(앱) 버전. 서버 버전(server.js VERSION, n.n.n)과 헷갈리지 않도록 **그냥 정수**(1, 2, 3 …)로 올린다.
// package.json 의 version 은 electron-builder 가 semver 를 요구해 "N.0.0" 형태로 두고, 그 major 가 이 값과 같아야 한다.
// (scripts/check-v2.js 가 둘이 어긋나지 않는지 검사한다)
const CLIENT_VERSION = "14";

// 클라 버전 표시: 실제로 깔린 앱(데스크톱·안드로이드)의 버전과 빌드 커밋을 보여 준다(서버 주소 화면과 같은 값).
// 웹 브라우저로 열었으면 깔린 앱이 없으니 서버가 준 이 app.js 의 CLIENT_VERSION 을 쓴다.
function clientVersionLabel() {
  const raw = desktop.appVersion || window.AccordAndroid?.appVersion?.() || "";
  if (!raw) return withBuildCommit(CLIENT_VERSION);
  return `${parseInt(raw, 10) || raw}${desktop.appCommit ? `(${desktop.appCommit})` : ""}`;
}

// 정식 릴리스 커밋이 아니면 서버가 짧은 커밋 id 를 준다(build-info.js) — 이 웹 클라이언트도 그 커밋의 public/ 이다.
function withBuildCommit(version) {
  const commit = state.config?.commit;
  return commit ? `${version}(${commit})` : String(version);
}

// 프로필 배경 그라데이션 템플릿. 키는 서버에 저장되고, 실제 CSS는 여기서 매핑한다.
// init() 이 setBanner/renderGradientSwatches 를 부르는 시점보다 먼저 초기화돼야 하므로 파일 최상단에 둔다(TDZ 방지).
const BANNER_GRADIENTS = [
  { key: "aurora", label: "오로라", css: "linear-gradient(135deg, #5b3fd1, #2f6fed 55%, #21c1c9)" },
  { key: "sunset", label: "노을", css: "linear-gradient(135deg, #ff7a59, #ff3d77 55%, #a83279)" },
  { key: "ocean", label: "바다", css: "linear-gradient(135deg, #0f3d6e, #1f7bce 60%, #23c6b6)" },
  { key: "forest", label: "숲", css: "linear-gradient(135deg, #1d5c3f, #3a8f4d 55%, #9fce4f)" },
  { key: "grape", label: "포도", css: "linear-gradient(135deg, #3a1c71, #6d28d9 55%, #d76d9e)" },
  { key: "ember", label: "잔불", css: "linear-gradient(135deg, #7a1e0f, #c8471f 55%, #f2b134)" },
  { key: "mono", label: "모노", css: "linear-gradient(135deg, #2b2f3a, #3f4657 60%, #5a6377)" },
  { key: "rosegold", label: "로즈골드", css: "linear-gradient(135deg, #b76e79, #e3a5a0 55%, #f6d5c0)" },
];
const BANNER_GRADIENT_MAP = Object.fromEntries(BANNER_GRADIENTS.map((g) => [g.key, g.css]));

// 메모 라이브 모드 문법요소(기울임/볼드/기울임+볼드/마크기호) 색 — 개인 취향이라 방 동기화 없이 localStorage 만.
// init() 이 bindMemoEvents 를 부르는 시점(동기 호출 경로)보다 먼저 초기화돼야 하므로 파일 최상단에 둔다(TDZ 방지, [[app-js-init-order-tdz]]).
const MEMO_LIVE_COLOR_DEFAULTS = { em: "#dbdee1", strong: "#dbdee1", strongem: "#dbdee1", marker: "#f0b232" };
let memoLiveColors = { ...MEMO_LIVE_COLOR_DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem("accordMemoLiveColors") || "null");
  if (saved && typeof saved === "object") memoLiveColors = { ...MEMO_LIVE_COLOR_DEFAULTS, ...saved };
} catch { /* 손상된 값은 기본값으로 */ }

const ROOM_TYPE_META = {
  voice: { icon: "🔊", label: "통화방" },
  chat: { icon: "#", label: "채팅방" },
  memo: { icon: "📝", label: "메모장" },
  draw: { icon: "🎨", label: "그림판" },
  table: { icon: "🧩", label: "화이트보드" },
  log: { icon: "📜", label: "전역 로그" },
  ai: { icon: "🤖", label: "AI방" },
};
// 선 아이콘(방 종류 · 통화 버튼). 방 종류 색은 CSS 의 .t-<종류> 가 --t 로 준다.
// 함수 안에 표를 두어 init 경로에서 불려도 TDZ 가 없다.
function uiIcon(name) {
  const P = {
    memo: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    voice: '<polygon points="4 9 8 9 13 4 13 20 8 15 4 15"/><path d="M17 8a5 5 0 0 1 0 8"/>',
    chat: '<path d="M5 9h14M5 15h14M10 3 8 21M16 3l-2 18"/>',
    draw: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    table: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/>',
    log: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    ai: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/>',
    micoff: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="4" y1="20" x2="20" y2="4"/>',
    spk: '<polygon points="4 9 8 9 13 4 13 20 8 15 4 15"/><path d="M17 8a5 5 0 0 1 0 8"/><path d="M19.5 5.5a9 9 0 0 1 0 13"/>',
    spkoff: '<polygon points="4 9 8 9 13 4 13 20 8 15 4 15"/><line x1="17" y1="9" x2="22" y2="14"/><line x1="22" y1="9" x2="17" y2="14"/>',
    scr: '<rect x="3" y="4" width="18" height="13" rx="2"/><line x1="9" y1="21" x2="15" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
    snd: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    full: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
    unfull: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>',
    pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
    fill: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    fit: '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>',
    x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    cast: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    end: '<path d="M3.5 9.5a16 16 0 0 1 17 0v3.2c0 .9-.7 1.6-1.6 1.6h-2.3c-.8 0-1.5-.6-1.6-1.4l-.2-1.4a12 12 0 0 0-5.6 0l-.2 1.4c-.1.8-.8 1.4-1.6 1.4H5.1c-.9 0-1.6-.7-1.6-1.6z"/>',
  };
  return `<svg class="ui-i" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.voice}</svg>`;
}
const AI_DRAFT_THROTTLE = 180; // 입력 미리보기(draft) 전송 최소 간격(ms)
const AI_DRAFT_TTL = 8000; // 남의 "입력 중" 표시가 갱신 없이 살아 있는 최대 시간(ms)
const AI_PROVIDERS = { gemini: "Gemini", anthropic: "Claude", openai: "GPT" };
const AI_THINKING_CHOICES = [["auto", "생각: 자동"], ["off", "생각: 끔"], ["high", "생각: 깊게"]];
const AI_ATTACH_MAX_FILES = 3; // 메시지 하나당 첨부 개수(서버 AI_ATTACH_MAX 와 동일)
const AI_ATTACH_MAX_BYTES = 4 * 1024 * 1024; // 서버 AI_ATTACH_IMG_MAX 와 동일 — 넘으면 업로드는 되지만 AI엔 전달 안 됨

function readCollapsedRoomGroups() {
  try {
    const list = JSON.parse(localStorage.getItem("accordCollapsedRoomGroups") || "[]");
    return new Set(Array.isArray(list) ? list.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

const state = {
  config: { iceServers: [], maxRoomLimit: 8, version: "0.2.42", secure: false, protocol: "https" },
  settingsTab: "audio",
  socket: null,
  clientId: "",
  rooms: [],
  currentRoom: null,
  peers: new Map(),
  rawMicStream: null,
  rawMicTrack: null,
  micTrack: null,
  micProcess: null,
  systemStream: null,
  systemCaptureTrack: null,
  systemTrack: null,
  systemCaptureMode: localStorage.getItem("voiceChatSystemCaptureMode") === "program" ? "program" : "full",
  systemCaptureKind: "",
  screenStream: null,
  screenTrack: null,
  screenSharing: false,
  selectedScreenPeerId: "",
  screenResolution: localStorage.getItem("voiceChatScreenResolution") || "1080",
  screenFps: localStorage.getItem("voiceChatScreenFps") || "30",
  screenCaptureMode: ["auto", "native", "handler", "browser", "electron"].includes(localStorage.getItem("voiceChatScreenCaptureMode"))
    ? localStorage.getItem("voiceChatScreenCaptureMode")
    : "auto",
  screenPreviewEnabled: localStorage.getItem("voiceChatScreenPreview") !== "off",
  screenProbeEnabled: localStorage.getItem("voiceChatScreenProbe") !== "off",
  screenStatsOverlayEnabled: localStorage.getItem("voiceChatScreenStatsOverlay") !== "off",
  screenFitMode: localStorage.getItem("voiceChatScreenFitMode") === "cover" ? "cover" : "contain",
  screenSource: "screen", // 현재 공유 슬롯의 소스: "screen"(모니터) 또는 "카메라"(웹캠/가상카메라)
  screenWindow: null, // 창 공유 대상 { id, name } — null이면 모니터(screenDisplayId) 전체
  nativeScreenCapture: null, // 네이티브 화면 캡처 중이면 preload가 보내는 프레임을 받는 window message 리스너
  screenDisplayId: "", // 공유할 모니터 id — ""이면 공유를 시작할 때 커서가 있는 모니터
  screenControlsHideTimer: 0,
  screenStats: { capture: "", sender: "", receiver: "", bottleneck: "" },
  screenStatsOverlay: { timer: 0, frameHandle: 0, frames: 0, changed: 0, prev: null, ctx: null },
  screenCaptureMethod: "",
  screenCaptureSource: null,
  screenCaptureRequested: null,
  screenDesktopDiagnostics: null,
  screenCaptureProbe: { stop: null, fps: 0, method: "", frames: 0, enabled: true, sampling: false },
  lastScreenStatsLogAt: 0,
  screenLowFpsStrikes: 0,
  screenLowFpsWarned: false,
  screenSoftwareEncodeStrikes: 0, // CPU 인코딩이 이어진 초(1초마다 도는 통계 기준)
  ignoreScreenEndedUntil: 0,
  programAudioSources: [],
  programAudioSourcesLoaded: false,
  selectedProgramAudioPids: new Set(readStoredProgramAudioPids()),
  programAudioProcess: null,
  programAudioSilenceTimer: 0,
  peerVolumes: readStoredPeerVolumes(),
  peerVolumeBeforeMute: {}, // 막대 아이콘으로 끈 볼륨을 되돌릴 값("peerId:role" → %)
  capsuleSig: "", // 캡슐 마크업이 같으면 다시 그리지 않는다(게이지·열린 판·끌던 막대 유지)
  capsuleMixTimer: 0,
  meterPaintAt: 0,
  soundPrefs: readSoundPrefs(),
  mutedRooms: readMutedRooms(),
  localStream: null,
  muted: localStorage.getItem("accordMicMutePref") === "1",
  systemSharing: false,
  outputOverrideValue: null, // 시스템사운드 공유용 임시 출력장치 전환 중이면 원래 장치를 여기에 보관(null=비활성, 영구 저장 X)
  localMeterStop: null,
  rawMicMeterStop: null,
  remoteMeterStop: null,
  systemMeterStop: null,
  statsTimer: 0,
  healthTimer: 0,
  callSessionId: makeSessionId(),
  previousStats: new Map(),
  previousCounters: new Map(),
  senderHealth: new Map(),
  micSendSilentStrikes: 0,
  latencyHealth: new Map(),
  latencyNudges: new Map(),
  mediaRepairCooldowns: new Map(),
  mediaZeroHealth: new Map(),
  recentErrors: [],
  clientLogs: [],
  lastErrorAt: 0,
  outputSink: { supported: false, failed: false, lastError: "" },
  echoProbe: { status: "", ratio: 0, baseline: 0, probe: 0 },
  liveEchoGuard: {
    status: "",
    micLevel: 0,
    sendMicLevel: 0,
    remoteLevel: 0,
    systemLevel: 0,
    strikes: 0,
    lastDetectedAt: 0,
    lastSampleAt: 0,
    protectUntil: 0,
    protectionTimer: 0,
    bleedGain: 1,
  },
  applyingSettings: false,
  ignoreMicEndedUntil: 0,
  ignoreSystemEndedUntil: 0,
  micRestartTimer: 0,
  healthChecking: false,
  repairingAudio: false,
  callStatusIconsHidden: localStorage.getItem("accordCallStatusIconsHidden") === "1",
  auth: {
    token: localStorage.getItem("accordAuthToken") || "",
    user: null,
    authed: false,
    adminUiEnabled: localStorage.getItem("accordAdminUiEnabled") !== "off",
    pendingRegisterAvatar: "",
  },
  adminUsers: [],
  adminOnline: [],
  adminCodeTarget: "",
  codeChangePending: false,
  channels: [],
  currentChannelId: "",
  qs: { results: [], sel: 0, timer: 0, reqId: 0 }, // 빠른 이동(⌘K)
  presence: {},
  roomsMeta: {}, // roomId -> { startedAt } (통화 시작 시각)
  callRuntimeTimer: 0,
  online: [],
  // AI방
  ai: null, // { roomId, channelId, name, config, sessions, activeSessionId, messages, thinking, writable, draftBy }
  aiModels: {}, // channelId -> 서버가 공급자에서 불러온 [{ id, provider }]
  aiPendingFiles: [], // 이번 메시지에 첨부해 전송 대기 중인 파일 메타(방 지식 업로드와는 별개)
  // 채팅
  activeChat: null, // { roomId, channelId, name }
  chatMessages: [],
  pendingChatScrollMsgId: "", // 검색 결과 점프: 방 전환 후 히스토리 도착 시 스크롤할 메시지 id
  chatPendingFiles: [], // 업로드 완료돼 전송 대기 중인 파일 메타
  chatUnread: {}, // roomId -> 안 읽은 메시지 수
  chatMentions: {}, // roomId -> 나를 맨션한 안 읽은 메시지 수
  chatTypers: new Map(), // userId -> { name, timer }
  chatTypingSentAt: 0,
  collapsedRoomGroups: readCollapsedRoomGroups(), // channelId:groupId 형태의 사용자별 접기 상태
  roomDragHeld: false, // 방/그룹을 끌고 있는 동안 true — 그동안 목록을 다시 그리면 드래그 대상 DOM 이 사라진다
  roomRenderPending: false, // 드래그 중 미뤄 둔 renderRooms
  // 메모장
  memo: null, // { roomId, channelId, name, rev, remotePending, saveTimer, view }
  table: null, // 열어 둔 화이트보드 방
  memoTabs: [], // 열어둔 메모방 roomId 목록(파일 탭). 패널을 완전히 닫으면 함께 비워짐
  // 전역 로그
  activeLog: null, // { roomId, channelId, name, entries: [] }
  // 로그방 검색·정렬·날짜접기 설정을 방별로 기억(닫았다 열어도, 앱 재시작해도 유지)
  logPrefs: (() => {
    try { const o = JSON.parse(localStorage.getItem("accordLogPrefs") || "{}"); return o && typeof o === "object" ? o : {}; }
    catch { return {}; }
  })(),
  // 다이렉트 메시지
  dm: {
    open: false, // DM 모드(메인 영역을 DM 패널로 전환)
    threads: [], // [{ id, userId, partner, lastAt, lastText, lastFrom }]
    activeUserId: "", // 현재 열려 있는 대화 상대
    partner: null, // 활성 상대 유저 정보
    messages: [],
    unread: {}, // userId -> 안 읽은 수
  },
};

const dom = {
  launcherButton: document.querySelector("#launcherButton"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsModal: document.querySelector("#settingsModal"),
  settingsCloseButton: document.querySelector("#settingsCloseButton"),
  versionLabel: document.querySelector("#versionLabel"),
  statusBadge: document.querySelector("#statusBadge"),
  statusText: document.querySelector("#statusText"),
  nameInput: document.querySelector("#nameInput"),
  channelRail: document.querySelector("#channelRail"),
  channelName: document.querySelector("#channelName"),
  channelMenuButton: document.querySelector("#channelMenuButton"),
  channelEmpty: document.querySelector("#channelEmpty"),
  memberList: document.querySelector("#memberList"),
  roomList: document.querySelector("#roomList"),
  channelModal: document.querySelector("#channelModal"),
  channelModalClose: document.querySelector("#channelModalClose"),
  channelTabCreate: document.querySelector("#channelTabCreate"),
  channelTabJoin: document.querySelector("#channelTabJoin"),
  channelWelcome: document.querySelector("#channelWelcome"),
  channelWho: document.querySelector("#channelWho"),
  channelMade: document.querySelector("#channelMade"),
  channelModalTitle: document.querySelector("#channelModalTitle"),
  channelCreateForm: document.querySelector("#channelCreateForm"),
  channelCreateName: document.querySelector("#channelCreateName"),
  channelJoinForm: document.querySelector("#channelJoinForm"),
  channelJoinCode: document.querySelector("#channelJoinCode"),
  channelModalMessage: document.querySelector("#channelModalMessage"),
  roomModal: document.querySelector("#roomModal"),
  roomModalClose: document.querySelector("#roomModalClose"),
  roomModalName: document.querySelector("#roomModalName"),
  roomModalParent: document.querySelector("#roomModalParent"),
  roomModalConfirm: document.querySelector("#roomModalConfirm"),
  roomTypeGrid: document.querySelector("#roomTypeGrid"),
  chatSideClose: document.querySelector("#chatSideClose"),
  quickSwitch: document.querySelector("#quickSwitch"),
  quickSwitchInput: document.querySelector("#quickSwitchInput"),
  quickSwitchList: document.querySelector("#quickSwitchList"),
  quickSwitchButton: document.querySelector("#quickSwitchButton"),
  roomPeek: document.querySelector("#roomPeek"),
  mainHome: document.querySelector("#mainHome"),
  topCrumb: document.querySelector("#topCrumb"),
  deafenButton: document.querySelector("#deafenButton"),
  callCapsule: document.querySelector("#callCapsule"),
  roomFilter: document.querySelector("#roomFilter"),
  roomFilterWrap: document.querySelector("#roomFilterWrap"),
  roomFilterCount: document.querySelector("#roomFilterCount"),
  roomModalMessage: document.querySelector("#roomModalMessage"),
  roomRenameModal: document.querySelector("#roomRenameModal"),
  roomRenameClose: document.querySelector("#roomRenameClose"),
  roomRenameInput: document.querySelector("#roomRenameInput"),
  roomRenameConfirm: document.querySelector("#roomRenameConfirm"),
  roomRenameMessage: document.querySelector("#roomRenameMessage"),
  roomLimitField: document.querySelector("#roomLimitField"),
  roomLimitInput: document.querySelector("#roomLimitInput"),
  roomReadOnlyField: document.querySelector("#roomReadOnlyField"),
  roomReadOnlyInput: document.querySelector("#roomReadOnlyInput"),
  roomPermsButton: document.querySelector("#roomPermsButton"),
  roomStatsButton: document.querySelector("#roomStatsButton"),
  roomStatsModal: document.querySelector("#roomStatsModal"),
  roomStatsClose: document.querySelector("#roomStatsClose"),
  roomStatsTitle: document.querySelector("#roomStatsTitle"),
  roomStatsTotal: document.querySelector("#roomStatsTotal"),
  roomStatsTableWrap: document.querySelector("#roomStatsTableWrap"),
  chatPanel: document.querySelector("#chatPanel"),
  chatRoomName: document.querySelector("#chatRoomName"),
  chatSubtitle: document.querySelector("#chatSubtitle"),
  chatScroll: document.querySelector("#chatScroll"),
  chatMessages: document.querySelector("#chatMessages"),
  chatTyping: document.querySelector("#chatTyping"),
  chatAttachments: document.querySelector("#chatAttachments"),
  chatAttachButton: document.querySelector("#chatAttachButton"),
  chatFileInput: document.querySelector("#chatFileInput"),
  chatInput: document.querySelector("#chatInput"),
  chatInputPreview: document.querySelector("#chatInputPreview"),
  chatMentionMenu: document.querySelector("#chatMentionMenu"),
  chatEmojiButton: document.querySelector("#chatEmojiButton"),
  chatSendButton: document.querySelector("#chatSendButton"),
  chatComposerHint: document.querySelector("#chatComposerHint"),
  chatDropOverlay: document.querySelector("#chatDropOverlay"),
  memoPanel: document.querySelector("#memoPanel"),
  memoRoomName: document.querySelector("#memoRoomName"),
  memoStatus: document.querySelector("#memoStatus"),
  memoTabs: document.querySelector("#memoTabs"),
  memoPanes: document.querySelector("#memoPanes"),
  memoSplitButton: document.querySelector("#memoSplitButton"),
  memoSplitClose: document.querySelector("#memoSplitClose"),
  tableRoomName: document.querySelector("#tableRoomName"),
  tableStatus: document.querySelector("#tableStatus"),
  tableZoomIn: document.querySelector("#tableZoomIn"),
  tableZoomOut: document.querySelector("#tableZoomOut"),
  tableZoomLabel: document.querySelector("#tableZoomLabel"),
  tablePanel: document.querySelector("#tablePanel"),
  tableNoteButton: document.querySelector("#tableNoteButton"),
  tableArrowButton: document.querySelector("#tableArrowButton"),
  tableThemeButton: document.querySelector("#tableThemeButton"),
  tableAddButton: document.querySelector("#tableAddButton"),
  tableFileInput: document.querySelector("#tableFileInput"),
  tableScroll: document.querySelector("#tableScroll"),
  tableStage: document.querySelector("#tableStage"),
  memoViewSplit: document.querySelector("#memoViewSplit"),
  memoViewEdit: document.querySelector("#memoViewEdit"),
  memoViewPreview: document.querySelector("#memoViewPreview"),
  memoViewLive: document.querySelector("#memoViewLive"),
  memoFontSelect: document.querySelector("#memoFontSelect"),
  memoFontWeightSelect: document.querySelector("#memoFontWeightSelect"),
  memoFontManageButton: document.querySelector("#memoFontManageButton"),
  memoColorPick: document.querySelector("#memoColorPick"),
  drawRoomName: document.querySelector("#drawRoomName"),
  drawStatus: document.querySelector("#drawStatus"),
  drawToolPen: document.querySelector("#drawToolPen"),
  drawToolEraser: document.querySelector("#drawToolEraser"),
  drawToolFill: document.querySelector("#drawToolFill"),
  drawToolMove: document.querySelector("#drawToolMove"),
  drawColor: document.querySelector("#drawColor"),
  drawSize: document.querySelector("#drawSize"),
  drawSizeVal: document.querySelector("#drawSizeVal"),
  drawZoomIn: document.querySelector("#drawZoomIn"),
  drawZoomOut: document.querySelector("#drawZoomOut"),
  drawZoomReset: document.querySelector("#drawZoomReset"),
  drawUndo: document.querySelector("#drawUndo"),
  drawRedo: document.querySelector("#drawRedo"),
  drawClear: document.querySelector("#drawClear"),
  drawResize: document.querySelector("#drawResize"),
  drawResizePop: document.querySelector("#drawResizePop"),
  drawResizeW: document.querySelector("#drawResizeW"),
  drawResizeH: document.querySelector("#drawResizeH"),
  drawResizeApply: document.querySelector("#drawResizeApply"),
  drawSaveCanvas: document.querySelector("#drawSaveCanvas"),
  drawSaveLayer: document.querySelector("#drawSaveLayer"),
  drawCopyCanvas: document.querySelector("#drawCopyCanvas"),
  drawMoreBtn: document.querySelector("#drawMoreBtn"),
  drawMoreMenu: document.querySelector("#drawMoreMenu"),
  drawCanvasScroll: document.querySelector("#drawCanvasScroll"),
  drawCanvasStage: document.querySelector("#drawCanvasStage"),
  drawCanvas: document.querySelector("#drawCanvas"),
  drawOverlay: document.querySelector("#drawOverlay"),
  drawLayerAdd: document.querySelector("#drawLayerAdd"),
  drawLayerList: document.querySelector("#drawLayerList"),
  drawLayerBulk: document.querySelector("#drawLayerBulk"),
  drawLayerBulkCount: document.querySelector("#drawLayerBulkCount"),
  drawLayerMergeBtn: document.querySelector("#drawLayerMergeBtn"),
  drawLayerBulkDelBtn: document.querySelector("#drawLayerBulkDelBtn"),
  drawLayersResizeHandle: document.querySelector("#drawLayersResizeHandle"),
  logRoomName: document.querySelector("#logRoomName"),
  logSubtitle: document.querySelector("#logSubtitle"),
  logScroll: document.querySelector("#logScroll"),
  logList: document.querySelector("#logList"),
  logSearchToggle: document.querySelector("#logSearchToggle"),
  logFilters: document.querySelector("#logFilters"),
  logSearchInput: document.querySelector("#logSearchInput"),
  logSearchClear: document.querySelector("#logSearchClear"),
  logFilterUser: document.querySelector("#logFilterUser"),
  logFilterRoom: document.querySelector("#logFilterRoom"),
  logFilterDate: document.querySelector("#logFilterDate"),
  logFilterSort: document.querySelector("#logFilterSort"),
  logFilterReset: document.querySelector("#logFilterReset"),
  logFilterCount: document.querySelector("#logFilterCount"),
  dmPanel: document.querySelector("#dmPanel"),
  dmBackButton: document.querySelector("#dmBackButton"),
  dmNewButton: document.querySelector("#dmNewButton"),
  dmNewRow: document.querySelector("#dmNewRow"),
  dmCodeInput: document.querySelector("#dmCodeInput"),
  dmFindButton: document.querySelector("#dmFindButton"),
  dmFindMsg: document.querySelector("#dmFindMsg"),
  dmThreadList: document.querySelector("#dmThreadList"),
  dmConvHead: document.querySelector("#dmConvHead"),
  dmConvAvatar: document.querySelector("#dmConvAvatar"),
  dmConvName: document.querySelector("#dmConvName"),
  dmConvCode: document.querySelector("#dmConvCode"),
  dmScroll: document.querySelector("#dmScroll"),
  dmMessages: document.querySelector("#dmMessages"),
  dmEmpty: document.querySelector("#dmEmpty"),
  dmComposer: document.querySelector("#dmComposer"),
  dmInput: document.querySelector("#dmInput"),
  dmSendButton: document.querySelector("#dmSendButton"),
  channelMenuModal: document.querySelector("#channelMenuModal"),
  channelMenuClose: document.querySelector("#channelMenuClose"),
  channelInviteCode: document.querySelector("#channelInviteCode"),
  copyInviteButton: document.querySelector("#copyInviteButton"),
  channelRenameInput: document.querySelector("#channelRenameInput"),
  channelRenameButton: document.querySelector("#channelRenameButton"),
  channelRolesButton: document.querySelector("#channelRolesButton"),
  channelLeaveButton: document.querySelector("#channelLeaveButton"),
  channelDeleteButton: document.querySelector("#channelDeleteButton"),
  channelMenuMessage: document.querySelector("#channelMenuMessage"),
  channelIconRow: document.querySelector("#channelIconRow"),
  channelIconPreview: document.querySelector("#channelIconPreview"),
  channelIconInput: document.querySelector("#channelIconInput"),
  cropModal: document.querySelector("#cropModal"),
  cropCanvas: document.querySelector("#cropCanvas"),
  cropTitle: document.querySelector("#cropTitle"),
  cropHint: document.querySelector("#cropHint"),
  cropCancel: document.querySelector("#cropCancel"),
  cropApply: document.querySelector("#cropApply"),
  cropZoom: document.querySelector("#cropZoom"),
  cropZoomValue: document.querySelector("#cropZoomValue"),
  currentRoomName: document.querySelector("#currentRoomName"),
  currentRoomMeta: document.querySelector("#currentRoomMeta"),
  leaveButton: document.querySelector("#leaveButton"),
  inputDeviceSelect: document.querySelector("#inputDeviceSelect"),
  outputDeviceSelect: document.querySelector("#outputDeviceSelect"),
  systemInputField: document.querySelector("#systemInputField"),
  systemInputDeviceSelect: document.querySelector("#systemInputDeviceSelect"),
  micGainInput: document.querySelector("#micGainInput"),
  micGainValue: document.querySelector("#micGainValue"),
  noiseGateInput: document.querySelector("#noiseGateInput"),
  noiseGateValue: document.querySelector("#noiseGateValue"),
  refreshDevicesButton: document.querySelector("#refreshDevicesButton"),
  testAudioButton: document.querySelector("#testAudioButton"),
  noiseSuppressionToggle: document.querySelector("#noiseSuppressionToggle"),
  autoGainToggle: document.querySelector("#autoGainToggle"),
  systemAudioToggle: document.querySelector("#systemAudioToggle"),
  systemAudioAction: document.querySelector("#systemAudioAction"),
  screenShareButton: document.querySelector("#screenShareButton"),
  cameraShareButton: document.querySelector("#cameraShareButton"),
  screenSharePanel: document.querySelector("#screenSharePanel"),
  screenResolutionSelect: document.querySelector("#screenResolutionSelect"),
  screenFpsSelect: document.querySelector("#screenFpsSelect"),
  screenCaptureModeField: document.querySelector("#screenCaptureModeField"),
  screenCaptureModeSelect: document.querySelector("#screenCaptureModeSelect"),
  screenTargetField: document.querySelector("#screenTargetField"),
  screenTargetSelect: document.querySelector("#screenTargetSelect"),
  screenPreviewToggle: document.querySelector("#screenPreviewToggle"),
  screenProbeToggle: document.querySelector("#screenProbeToggle"),
  screenStatsOverlayToggle: document.querySelector("#screenStatsOverlayToggle"),
  openScreenTestButton: document.querySelector("#openScreenTestButton"),
  screenStage: document.querySelector("#screenStage"),
  screenStageResize: document.querySelector("#screenStageResize"),
  screenViewer: document.querySelector("#screenViewer"),
  screenTileGrid: document.querySelector("#screenTileGrid"),
  screenStatsOverlay: document.querySelector("#screenStatsOverlay"),
  screenEndedNotice: document.querySelector("#screenEndedNotice"),
  screenViewerTitle: document.querySelector("#screenViewerTitle"),
  screenFitButton: document.querySelector("#screenFitButton"),
  screenPipButton: document.querySelector("#screenPipButton"),
  screenFullscreenButton: document.querySelector("#screenFullscreenButton"),
  screenViewerCloseButton: document.querySelector("#screenViewerCloseButton"),
  screenShareList: document.querySelector("#screenShareList"),
  systemCaptureFullRadio: document.querySelector("#systemCaptureFullRadio"),
  systemCaptureProgramRadio: document.querySelector("#systemCaptureProgramRadio"),
  programAudioPanel: document.querySelector("#programAudioPanel"),
  programAudioSearchInput: document.querySelector("#programAudioSearchInput"),
  refreshProgramAudioButton: document.querySelector("#refreshProgramAudioButton"),
  programAudioList: document.querySelector("#programAudioList"),
  programAudioSelectedList: document.querySelector("#programAudioSelectedList"),
  programAudioStatus: document.querySelector("#programAudioStatus"),
  lowLatencyToggle: document.querySelector("#lowLatencyToggle"),
  highQualityToggle: document.querySelector("#highQualityToggle"),
  localState: document.querySelector("#localState"),
  remoteState: document.querySelector("#remoteState"),
  localMeter: document.querySelector("#localMeter"),
  systemMeter: document.querySelector("#systemMeter"),
  remoteMeter: document.querySelector("#remoteMeter"),
  remoteMicVolumeInput: document.querySelector("#remoteMicVolumeInput"),
  remoteMicVolumeValue: document.querySelector("#remoteMicVolumeValue"),
  remoteSystemVolumeInput: document.querySelector("#remoteSystemVolumeInput"),
  remoteSystemVolumeValue: document.querySelector("#remoteSystemVolumeValue"),
  muteButton: document.querySelector("#muteButton"),
  repairAudioButton: document.querySelector("#repairAudioButton"),
  participantList: document.querySelector("#participantList"),
  statSend: document.querySelector("#statSend"),
  statReceive: document.querySelector("#statReceive"),
  statRtt: document.querySelector("#statRtt"),
  statJitter: document.querySelector("#statJitter"),
  statLoss: document.querySelector("#statLoss"),
  statCodec: document.querySelector("#statCodec"),
  statBuffer: document.querySelector("#statBuffer"),
  statConcealment: document.querySelector("#statConcealment"),
  statAudioLevel: document.querySelector("#statAudioLevel"),
  qualitySummary: document.querySelector("#qualitySummary"),
  statSampleRate: document.querySelector("#statSampleRate"),
  statChannels: document.querySelector("#statChannels"),
  statProcessing: document.querySelector("#statProcessing"),
  statInput: document.querySelector("#statInput"),
  statSetup: document.querySelector("#statSetup"),
  statSecurity: document.querySelector("#statSecurity"),
  statScreenShare: document.querySelector("#statScreenShare"),
  statConnection: document.querySelector("#statConnection"),
  statLastError: document.querySelector("#statLastError"),
  statHealth: document.querySelector("#statHealth"),
  copyDiagnosticsButton: document.querySelector("#copyDiagnosticsButton"),
  copyLogButton: document.querySelector("#copyLogButton"),
  clearLogButton: document.querySelector("#clearLogButton"),
  clientLogOutput: document.querySelector("#clientLogOutput"),
  message: document.querySelector("#message"),
  localMonitor: document.querySelector("#localMonitor"),
  remoteAudios: document.querySelector("#remoteAudios"),
  // 인증 · 프로필 · 관리자
  authOverlay: document.querySelector("#authOverlay"),
  authHeading: document.querySelector("#authHeading"),
  authTabLogin: document.querySelector("#authTabLogin"),
  authTabRegister: document.querySelector("#authTabRegister"),
  loginForm: document.querySelector("#loginForm"),
  loginUsername: document.querySelector("#loginUsername"),
  loginPassword: document.querySelector("#loginPassword"),
  registerForm: document.querySelector("#registerForm"),
  registerUsername: document.querySelector("#registerUsername"),
  registerDisplayName: document.querySelector("#registerDisplayName"),
  registerPassword: document.querySelector("#registerPassword"),
  registerEmail: document.querySelector("#registerEmail"),
  registerAvatar: document.querySelector("#registerAvatar"),
  registerAvatarPreview: document.querySelector("#registerAvatarPreview"),
  authMessage: document.querySelector("#authMessage"),
  authLead: document.querySelector("#authLead"),
  authSwitch: document.querySelector("#authSwitch"),
  authThemeToggle: document.querySelector("#authThemeToggle"),
  authGlow: document.querySelector("#authGlow"),
  authServerHost: document.querySelector("#authServerHost"),
  authServerChange: document.querySelector("#authServerChange"),
  registerUsernameHint: document.querySelector("#registerUsernameHint"),
  profileChipButton: document.querySelector("#profileChipButton"),
  profileChipAvatar: document.querySelector("#profileChipAvatar"),
  profileChipName: document.querySelector("#profileChipName"),
  profileChipCode: document.querySelector("#profileChipCode"),
  callStatusIcons: document.querySelector("#callStatusIcons"),
  callIconScreen: document.querySelector("#callIconScreen"),
  callIconSound: document.querySelector("#callIconSound"),
  callIconMic: document.querySelector("#callIconMic"),
  callStatusIconsToggle: document.querySelector("#callStatusIconsToggle"),
  settingsTabs: document.querySelector("#settingsTabs"),
  soundPrefsList: document.querySelector("#soundPrefsList"),
  layout: document.querySelector(".layout"),
  toggleRoomsButton: document.querySelector("#toggleRoomsButton"),
  toggleMembersButton: document.querySelector("#toggleMembersButton"),
  roomsResizeHandle: document.querySelector("#roomsResizeHandle"),
  membersResizeHandle: document.querySelector("#membersResizeHandle"),
  roomsCollapseToggle: document.querySelector("#roomsCollapseToggle"),
  membersCollapseToggle: document.querySelector("#membersCollapseToggle"),
  drawLayerNamesToggle: document.querySelector("#drawLayerNamesToggle"),
  drawHintToggle: document.querySelector("#drawHintToggle"),
  resetLayoutButton: document.querySelector("#resetLayoutButton"),
  uiScaleSelect: document.querySelector("#uiScaleSelect"),
  roomListActions: document.querySelector("#roomListActions"),
  memoAutocompleteToggle: document.querySelector("#memoAutocompleteToggle"),
  memoColorEm: document.querySelector("#memoColorEm"),
  memoColorStrong: document.querySelector("#memoColorStrong"),
  memoColorStrongEm: document.querySelector("#memoColorStrongEm"),
  memoColorMarker: document.querySelector("#memoColorMarker"),
  resetMemoColorsButton: document.querySelector("#resetMemoColorsButton"),
  focusBarTitle: document.querySelector("#focusBarTitle"),
  focusExitButton: document.querySelector("#focusExitButton"),
  chatFocusButton: document.querySelector("#chatFocusButton"),
  chatSearchButton: document.querySelector("#chatSearchButton"),
  chatDrawerButton: document.querySelector("#chatDrawerButton"),
  memoFocusButton: document.querySelector("#memoFocusButton"),
  drawFocusButton: document.querySelector("#drawFocusButton"),
  tableFocusButton: document.querySelector("#tableFocusButton"),
  profileModal: document.querySelector("#profileModal"),
  profileCloseButton: document.querySelector("#profileCloseButton"),
  openProfileButton: document.querySelector("#openProfileButton"),
  profileEditBanner: document.querySelector("#profileEditBanner"),
  profileEditAvatar: document.querySelector("#profileEditAvatar"),
  profileEditName: document.querySelector("#profileEditName"),
  profileEditCode: document.querySelector("#profileEditCode"),
  profileBannerInput: document.querySelector("#profileBannerInput"),
  profileBannerClear: document.querySelector("#profileBannerClear"),
  profileGradientRow: document.querySelector("#profileGradientRow"),
  accountAvatarClear: document.querySelector("#accountAvatarClear"),
  accountAvatar: document.querySelector("#accountAvatar"),
  accountName: document.querySelector("#accountName"),
  accountCode: document.querySelector("#accountCode"),
  accountDisplayNameInput: document.querySelector("#accountDisplayNameInput"),
  accountEmailInput: document.querySelector("#accountEmailInput"),
  accountAvatarInput: document.querySelector("#accountAvatarInput"),
  saveProfileButton: document.querySelector("#saveProfileButton"),
  currentPasswordInput: document.querySelector("#currentPasswordInput"),
  newPasswordInput: document.querySelector("#newPasswordInput"),
  changePasswordButton: document.querySelector("#changePasswordButton"),
  logoutButton: document.querySelector("#logoutButton"),
  accountMessage: document.querySelector("#accountMessage"),
  adminPanelButton: document.querySelector("#adminPanelButton"),
  adminModal: document.querySelector("#adminModal"),
  adminCloseButton: document.querySelector("#adminCloseButton"),
  adminUiToggle: document.querySelector("#adminUiToggle"),
  adminUiToggleRow: document.querySelector("#adminUiToggleRow"),
  codePromptModal: document.querySelector("#codePromptModal"),
  codePromptCancel: document.querySelector("#codePromptCancel"),
  codePromptSubtitle: document.querySelector("#codePromptSubtitle"),
  codePromptInput: document.querySelector("#codePromptInput"),
  codePromptMessage: document.querySelector("#codePromptMessage"),
  codePromptConfirm: document.querySelector("#codePromptConfirm"),
  adminSearchInput: document.querySelector("#adminSearchInput"),
  adminRefreshButton: document.querySelector("#adminRefreshButton"),
  adminUserList: document.querySelector("#adminUserList"),
  adminMessage: document.querySelector("#adminMessage"),
  // AI방
  aiRoomName: document.querySelector("#aiRoomName"),
  aiSubtitle: document.querySelector("#aiSubtitle"),
  aiModelSelect: document.querySelector("#aiModelSelect"),
  aiThinkingSelect: document.querySelector("#aiThinkingSelect"),
  aiRefScopeToggle: document.querySelector("#aiRefScopeToggle"),
  aiMemoryButton: document.querySelector("#aiMemoryButton"),
  aiHistoryButton: document.querySelector("#aiHistoryButton"),
  aiNewButton: document.querySelector("#aiNewButton"),
  aiSessions: document.querySelector("#aiSessions"),
  aiMemory: document.querySelector("#aiMemory"),
  aiMemoryPrompt: document.querySelector("#aiMemoryPrompt"),
  aiMemoryNotes: document.querySelector("#aiMemoryNotes"),
  aiMemorySave: document.querySelector("#aiMemorySave"),
  aiMemoryState: document.querySelector("#aiMemoryState"),
  aiFilesList: document.querySelector("#aiFilesList"),
  aiRoomFileButton: document.querySelector("#aiRoomFileButton"),
  aiRoomFileInput: document.querySelector("#aiRoomFileInput"),
  aiAttachButton: document.querySelector("#aiAttachButton"),
  aiFileInput: document.querySelector("#aiFileInput"),
  aiAttachments: document.querySelector("#aiAttachments"),
  aiScroll: document.querySelector("#aiScroll"),
  aiMessages: document.querySelector("#aiMessages"),
  aiThinking: document.querySelector("#aiThinking"),
  aiDrafts: document.querySelector("#aiDrafts"),
  aiRefMenu: document.querySelector("#aiRefMenu"),
  aiInput: document.querySelector("#aiInput"),
  aiSendButton: document.querySelector("#aiSendButton"),
  aiComposerHint: document.querySelector("#aiComposerHint"),
  aiSettingsRow: document.querySelector("#aiSettingsRow"),
  aiKeyInputs: { gemini: document.querySelector("#aiKeyGemini"), anthropic: document.querySelector("#aiKeyAnthropic"), openai: document.querySelector("#aiKeyOpenai") },
  aiModelList: document.querySelector("#aiModelList"),
  aiModelInput: document.querySelector("#aiModelInput"),
  aiSettingsSave: document.querySelector("#aiSettingsSave"),
  aiSettingsState: document.querySelector("#aiSettingsState"),
  adminAiPrompt: document.querySelector("#adminAiPrompt"),
  adminAiPromptSave: document.querySelector("#adminAiPromptSave"),
  adminAiPromptState: document.querySelector("#adminAiPromptState"),
};
var memoPanes = []; // 메모 창(분할보기면 2개). { root, body, editorHost, preview, controller, session, ... }
var activeMemoPane = null; // 입력·툴바가 향하는 창. state.memo 는 항상 이 창의 세션이다.

init().catch((error) => {
  setStatus("오류", "bad");
  recordClientError("init-failed", error.message || String(error));
  setMessage(error.message || "초기화에 실패했습니다.");
});

async function init() {
  dom.nameInput.value = localStorage.getItem("voiceChatName") || makeDefaultName();
  dom.launcherButton.hidden = !desktop.isDesktop && !isAndroidApp();
  if (isAndroidApp()) {
    // 앱은 휴대폰에서 재생 중인 소리를 통째로 공유한다 — 프로그램 선택 팝업은 쓸 일이 없다.
    const soundLabel = document.querySelector("#systemAudioAction .call-dock-btn > span");
    if (soundLabel) soundLabel.textContent = "휴대폰 사운드";
    const soundCaret = document.querySelector('[data-dock-pop="callDockPopSound"]');
    if (soundCaret) soundCaret.style.display = "none";
    // 화면 공유 설정: 캡처 방식·화면 테스트는 PC 전용
    for (const selector of ["#screenCaptureModeField", "#openScreenTestButton", ".screen-share-note"]) {
      const element = document.querySelector(selector);
      if (element) element.style.display = "none";
    }
    // 키보드·마우스가 없으니 단축키·우클릭·Esc 안내는 터치에 맞게 고친다.
    for (const hint of document.querySelectorAll(".modal-hint")) {
      if (hint.textContent.includes("Ctrl+Shift+M")) hint.hidden = true;
      else if (hint.textContent.includes("방을 우클릭하면")) hint.textContent = hint.textContent.replace("방을 우클릭하면", "방을 길게 누르면");
    }
    if (dom.focusExitButton) dom.focusExitButton.textContent = "집중모드 나가기";
    window.accordHandleBack = handleAndroidBack;
  }
  restoreSystemCaptureModeSetting();
  restoreScreenShareSettings();
  state.outputSink.supported = supportsOutputSinkSelection();
  bindEvents();
  initLayoutControls();
  bindClientDiagnostics();
  bindScreenTestDiagnostics();
  applyMicGainLabel();
  applyNoiseGateLabel();
  applyRemoteVolumes();
  updateSystemAudioAvailability();
  updateControls();
  renderProgramAudioSources();
  renderChannels();
  renderParticipants();
  await refreshDevices();
  refreshProgramAudioSources({ silent: true });
  preloadUiSounds();
  await connect();
}

// 안드로이드 뒤로가기(Esc 대신): 열린 것 중 맨 위 하나를 닫고 true, 닫을 게 없으면 false(앱이 나가기 확인을 띄운다).
function handleAndroidBack() {
  if (document.getElementById("chatContextMenu")) { closeChatContextMenu(); return true; }
  if (emojiPickerEl) { closeEmojiPicker(); return true; }
  const dockPop = document.querySelector("#callDock .call-dock-pop:not([hidden])");
  if (dockPop) { dockPop.hidden = true; return true; }
  if (profileCard.el) { closeProfileCard(); return true; }
  // 모달(설정·프로필·관리자·코드 변경·크롭·이미지 뷰어 등)은 모두 배경을 누르면 닫히니, 맨 위 것의 배경을 누른다.
  // ponytail: DOM 에서 마지막에 보이는 것을 맨 위로 본다 — z-index 가 뒤집힌 모달이 생기면 순서를 따로 정할 것.
  const backdrop = [...document.querySelectorAll(".modal-backdrop, .img-viewer-backdrop")]
    .filter((el) => !el.hidden && el.getClientRects().length)
    .pop();
  if (backdrop) { backdrop.click(); return true; }
  for (const kind of ["rooms", "members"]) {
    if (dom.layout?.classList.contains(`mobile-${kind}-open`)) { toggleMobileDrawer(kind); return true; }
  }
  if (document.body.classList.contains("focus-mode")) { exitFocusMode(); return true; }
  return false;
}

function bindEvents() {
  // 커스텀 파일 선택 버튼: 선택한 파일 이름을 옆에 표시(다른 change 핸들러보다 먼저 바인딩).
  document.querySelectorAll(".file-input").forEach((input) => {
    input.addEventListener("change", () => {
      const nameEl = input.closest(".file-picker")?.querySelector(".file-name");
      if (nameEl) nameEl.textContent = input.files?.[0]?.name || "선택된 파일 없음";
    });
  });
  dom.launcherButton.addEventListener("click", confirmServerChange);
  if (desktop.isDesktop || isAndroidApp()) {
    dom.statusBadge.classList.add("clickable");
    dom.statusBadge.title = "눌러서 다른 서버로 변경";
    dom.statusBadge.addEventListener("click", confirmServerChange);
  }
  dom.settingsButton?.addEventListener("click", () => toggleSettingsModal(true));
  dom.settingsCloseButton?.addEventListener("click", () => toggleSettingsModal(false));
  dom.settingsModal?.addEventListener("click", (event) => {
    if (event.target === dom.settingsModal) toggleSettingsModal(false);
  });
  dom.settingsTabs?.addEventListener("click", (event) => {
    const tab = event.target?.closest?.("[data-settings-tab]");
    if (tab) setSettingsTab(tab.dataset.settingsTab);
  });
  dom.chatFocusButton?.addEventListener("click", toggleFocusMode);
  dom.chatSearchButton?.addEventListener("click", openChatSearchModal);
  dom.chatDrawerButton?.addEventListener("click", openChatDrawerModal);
  dom.memoFocusButton?.addEventListener("click", toggleFocusMode);
  dom.drawFocusButton?.addEventListener("click", toggleFocusMode);
  dom.tableFocusButton?.addEventListener("click", toggleFocusMode);
  dom.focusExitButton?.addEventListener("click", exitFocusMode);
  document.addEventListener("keydown", handleGlobalHotkeys);
  bindQuickSwitchEvents();
  dom.refreshDevicesButton.addEventListener("click", () => refreshDevices());
  dom.leaveButton.addEventListener("click", () => {
    leaveRoom("방에서 나갔습니다.");
    sendAndroidControl({ type: "call", active: false }); // 직접 나갈 때만 — 재연결 중 나감은 통화 유지 서비스를 끄지 않는다
  });
  dom.muteButton.addEventListener("click", toggleMute);
  dom.deafenButton?.addEventListener("click", toggleDeafen);
  dom.callCapsule?.addEventListener("pointerdown", startCapsuleDrag);
  bindVolumeLines(dom.callCapsule);
  bindVolumeLines(dom.participantList);
  // 방 이름에 올려 두면 테두리 게이지(CSS 0.5초)가 한 바퀴 찬 뒤 사람별 볼륨 판이 열린다.
  dom.callCapsule?.addEventListener("animationend", (event) => {
    if (event.animationName === "capsule-ring") dom.callCapsule.classList.add("mix-open");
  });
  // 이름·판 밖으로 나가면 0.3초 뒤 닫는다. 판 안 막대를 끄는 중이면 그대로 둔다.
  document.addEventListener("pointerover", (event) => {
    const cap = dom.callCapsule;
    if (!cap?.classList.contains("mix-open")) return;
    clearTimeout(state.capsuleMixTimer);
    if (event.target?.closest?.(".call-capsule-room, .call-capsule-pop.mix")) return;
    state.capsuleMixTimer = setTimeout(() => {
      if (!cap.querySelector(".call-capsule-pop.mix input:active")) cap.classList.remove("mix-open");
    }, 300);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target?.closest?.("#callCapsule")) dom.callCapsule?.classList.remove("share-open");
  }, true);
  dom.callCapsule?.addEventListener("click", (event) => {
    if (dom.callCapsule.dataset.dragged) return; // 끌어 옮기고 놓은 것 — 버튼 누름이 아니다
    const act = event.target?.closest?.("[data-cap]")?.dataset.cap;
    if (act === "sharemenu") dom.callCapsule.classList.toggle("share-open");
    if (act === "call" || act === "watch") dom.callCapsule.classList.remove("mix-open", "share-open");
    if (act === "call") showCallView();
    else if (act === "mute") toggleMute();
    else if (act === "deafen") toggleDeafen();
    else if (act === "leave") dom.leaveButton.click();
    else if (act === "share") toggleScreenShare();
    else if (act === "sound") toggleSystemAudioShare();
    else if (act === "watch") {
      const share = getActiveScreenShares().find((s) => s.id !== "local");
      showCallView();
      if (share) { state.selectedScreenPeerId = share.id; renderScreenStage(); renderParticipants(); }
    }
  });
  dom.callIconMic?.addEventListener("click", toggleMute);
  dom.callIconScreen?.addEventListener("click", toggleScreenShare);
  dom.callIconSound?.addEventListener("click", toggleSystemAudioShare);
  if (dom.callStatusIconsToggle) dom.callStatusIconsToggle.checked = !state.callStatusIconsHidden;
  dom.callStatusIconsToggle?.addEventListener("change", () => {
    state.callStatusIconsHidden = !dom.callStatusIconsToggle.checked;
    localStorage.setItem("accordCallStatusIconsHidden", state.callStatusIconsHidden ? "1" : "0");
    updateControls();
  });
  dom.repairAudioButton.addEventListener("click", repairAudio);
  dom.copyDiagnosticsButton?.addEventListener("click", copyDiagnostics);
  dom.copyLogButton?.addEventListener("click", copyClientLogs);
  dom.clearLogButton?.addEventListener("click", clearClientLogs);
  dom.screenShareButton.addEventListener("click", toggleScreenShare);
  dom.cameraShareButton?.addEventListener("click", toggleCameraShare);
  dom.screenViewerCloseButton.addEventListener("click", () => {
    closeScreenViewer();
  });
  dom.screenFitButton.addEventListener("click", toggleScreenFitMode);
  dom.screenPipButton?.addEventListener("click", toggleScreenPip);
  dom.screenFullscreenButton.addEventListener("click", enterScreenFullscreen);
  dom.screenViewer?.addEventListener("enterpictureinpicture", updateScreenPipButton);
  dom.screenViewer?.addEventListener("leavepictureinpicture", updateScreenPipButton);
  updateScreenPipButton();
  dom.screenStage.addEventListener("mousemove", revealScreenControls);
  dom.screenStage.addEventListener("pointermove", revealScreenControls);
  dom.screenStage.addEventListener("touchstart", revealScreenControls, { passive: true });
  // 터치: 컨트롤이 숨은 상태의 첫 탭은 보이게만 한다 — 투명한 닫기·나가기·공유자 버튼이 대신 눌리지 않게.
  // (pointerdown 이 touchstart 보다 먼저라 이때는 아직 숨김 클래스가 남아 있다.)
  let screenRevealTap = false;
  dom.screenStage.addEventListener("pointerdown", (event) => {
    screenRevealTap = event.pointerType !== "mouse" && dom.screenStage.classList.contains("screen-controls-hidden");
  }, true);
  dom.screenStage.addEventListener("click", (event) => {
    if (!screenRevealTap) return;
    screenRevealTap = false;
    if (event.target.closest(".screen-stage-head, .screen-share-list")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  bindScreenViewerPinch();
  bindScreenStageResize();
  document.addEventListener("fullscreenchange", () => {
    updateScreenFullscreenButton();
    revealScreenControls();
  });

  bindAuthEvents();
  bindChannelEvents();
  bindChatEvents();
  bindAiEvents();
  bindMemoEvents();
  bindDrawEvents();
  bindTableEvents();
  bindDmEvents();
  bindLogEvents();
  bindCallDockPopovers();

  dom.inputDeviceSelect.addEventListener("change", () => {
    resetEchoProbe();
    localStorage.setItem("voiceChatInputDeviceId", dom.inputDeviceSelect.value);
    applyAudioSettings({ restartMic: true });
  });
  dom.outputDeviceSelect.addEventListener("change", async () => {
    resetEchoProbe();
    localStorage.setItem("voiceChatOutputDeviceId", dom.outputDeviceSelect.value);
    // 공유 중 임시 전환된 상태에서 사용자가 다시 직접 고르면, 되돌아갈 기준값도 그 선택으로 갱신한다.
    if (state.outputOverrideValue !== null) state.outputOverrideValue = dom.outputDeviceSelect.value;
    if (state.systemSharing || dom.systemAudioToggle.checked) {
      await selectSafeOutputDeviceForSystemShare();
      if (state.systemSharing) await restartSystemAudio();
    } else {
      await applyOutputDevice();
    }
    applyRemoteVolumes();
    updateTrackStats();
  });
  dom.systemInputDeviceSelect.addEventListener("change", () => {
    resetEchoProbe();
    localStorage.setItem("voiceChatSystemInputDeviceId", dom.systemInputDeviceSelect.value);
    if (state.currentRoom && state.systemSharing && isVirtualSystemAudioSupported()) restartSystemAudio();
  });
  dom.micGainInput.addEventListener("input", applyMicGainLabel);
  dom.micGainInput.addEventListener("change", () => applyAudioSettings({ restartMic: true }));
  dom.noiseGateInput.addEventListener("input", applyNoiseGateLabel);
  dom.noiseGateInput.addEventListener("change", () => applyAudioSettings({ restartMic: true }));
  dom.testAudioButton.addEventListener("click", testAudioSettings);
  dom.remoteMicVolumeInput?.addEventListener("input", applyRemoteVolumes);
  dom.remoteSystemVolumeInput?.addEventListener("input", applyRemoteVolumes);
  dom.soundPrefsList?.addEventListener("input", (event) => {
    const input = event.target?.closest?.("[data-sound-category]");
    if (!input) return;
    const category = input.dataset.soundCategory;
    if (input.type === "checkbox") setSoundPref(category, { enabled: input.checked });
    else setSoundPref(category, { volume: Number(input.value) || 0 });
    const value = input.closest(".sound-pref-row")?.querySelector("b");
    if (value) value.textContent = `${getSoundPref(category).volume}%`;
  });
  // 참가자 칸 우클릭 = ⋯ 버튼: 볼륨 · 프로필 · (대표자면) 관리 메뉴.
  dom.participantList.addEventListener("contextmenu", (event) => {
    const peer = state.peers.get(event.target?.closest?.("[data-peer-id]")?.dataset.peerId);
    if (!peer) return;
    event.preventDefault();
    openParticipantMenu(peer, { x: event.clientX, y: event.clientY });
  });
  dom.participantList.addEventListener("click", (event) => {
    if (event.target?.closest?.(".vol-line")) return; // 막대·아이콘 조절은 bindVolumeLines 가 받는다
    const more = event.target?.closest?.("[data-participant-more]");
    if (more) {
      const peer = state.peers.get(more.closest("[data-peer-id]")?.dataset.peerId);
      const r = more.getBoundingClientRect();
      if (peer) openParticipantMenu(peer, { x: r.left, y: r.bottom + 6 });
      return;
    }
    const profile = event.target?.closest?.("[data-profile-user]");
    if (profile) {
      openProfileCard(profile.dataset.profileUser, profile, { id: profile.dataset.profileUser, displayName: profile.textContent, code: "----" });
      return;
    }
    const button = event.target?.closest?.("[data-screen-peer-id]");
    if (!button) return;
    state.selectedScreenPeerId = button.dataset.screenPeerId || "";
    renderScreenStage();
    renderParticipants();
  });
  // 이름 버튼(screenShareList)과 모두 보기 격자 타일(screenTileGrid) 클릭을 함께 받는다.
  dom.screenStage.addEventListener("click", (event) => {
    const button = event.target?.closest?.("[data-screen-peer-id]");
    if (!button) return;
    state.selectedScreenPeerId = button.dataset.screenPeerId || "";
    renderScreenStage();
    renderParticipants();
  });
  dom.systemAudioToggle.addEventListener("change", () => {
    resetEchoProbe();
    handleSystemAudioToggle();
  });
  dom.screenResolutionSelect.addEventListener("change", () => {
    state.screenResolution = dom.screenResolutionSelect.value || "1080";
    localStorage.setItem("voiceChatScreenResolution", state.screenResolution);
    if (state.screenSharing) restartScreenShare();
  });
  dom.screenFpsSelect.addEventListener("change", () => {
    state.screenFps = dom.screenFpsSelect.value || "30";
    localStorage.setItem("voiceChatScreenFps", state.screenFps);
    if (state.screenSharing) restartScreenShare();
  });
  dom.screenCaptureModeSelect?.addEventListener("change", () => {
    state.screenCaptureMode = dom.screenCaptureModeSelect.value || "auto";
    localStorage.setItem("voiceChatScreenCaptureMode", state.screenCaptureMode);
    logClientEvent("screen-capture-mode", state.screenCaptureMode);
    if (state.screenSharing) restartScreenShare();
  });
  // 공유 대상(모니터·프로그램 창)은 화면 공유 설정에서 고르고, 공유 중에 바꾸면 바로 갈아탄다.
  dom.screenTargetSelect?.addEventListener("change", async () => {
    const option = dom.screenTargetSelect.selectedOptions[0];
    const value = option?.value || "";
    state.screenWindow = value.startsWith("window:") ? { id: value, name: option.textContent } : null;
    state.screenDisplayId = value.startsWith("display:") ? value.slice("display:".length) : "";
    logClientEvent("screen-target", value || "auto");
    if (!state.screenSharing) return;
    await applyScreenDisplayTarget();
    restartScreenShare();
  });
  dom.screenPreviewToggle?.addEventListener("change", () => {
    state.screenPreviewEnabled = Boolean(dom.screenPreviewToggle.checked);
    localStorage.setItem("voiceChatScreenPreview", state.screenPreviewEnabled ? "on" : "off");
    if (!state.screenPreviewEnabled && state.selectedScreenPeerId === "local") state.selectedScreenPeerId = "";
    if (state.screenPreviewEnabled && state.screenSharing && !state.selectedScreenPeerId) state.selectedScreenPeerId = "local";
    logClientEvent("screen-preview-toggle", getScreenPreviewDebugText());
    renderScreenStage();
    state.screenStats.capture = getScreenCaptureStatsText();
    updateScreenStatsLabel();
  });
  dom.screenProbeToggle?.addEventListener("change", () => {
    state.screenProbeEnabled = Boolean(dom.screenProbeToggle.checked);
    localStorage.setItem("voiceChatScreenProbe", state.screenProbeEnabled ? "on" : "off");
    logClientEvent("screen-probe-toggle", getScreenProbeDebugText());
    if (state.screenSharing && state.screenTrack?.readyState === "live") startScreenCaptureProbe(state.screenTrack);
    else stopScreenCaptureProbe();
    state.screenStats.capture = getScreenCaptureStatsText();
    updateScreenStatsLabel();
  });
  dom.screenStatsOverlayToggle?.addEventListener("change", () => {
    state.screenStatsOverlayEnabled = Boolean(dom.screenStatsOverlayToggle.checked);
    localStorage.setItem("voiceChatScreenStatsOverlay", state.screenStatsOverlayEnabled ? "on" : "off");
    updateScreenStatsOverlay();
  });
  dom.openScreenTestButton?.addEventListener("click", openMinimalScreenTest);
  dom.systemCaptureFullRadio?.addEventListener("change", () => setSystemCaptureMode("full"));
  dom.systemCaptureProgramRadio?.addEventListener("change", () => setSystemCaptureMode("program"));
  dom.programAudioSearchInput?.addEventListener("input", () => renderProgramAudioSources());
  dom.refreshProgramAudioButton?.addEventListener("click", () => refreshProgramAudioSources());
  dom.programAudioList?.addEventListener("change", (event) => {
    const input = event.target;
    if (!input?.matches?.("input[data-program-audio-pid]")) return;
    const pid = Number(input.dataset.programAudioPid);
    if (!Number.isInteger(pid)) return;
    if (input.checked) state.selectedProgramAudioPids.add(pid);
    else state.selectedProgramAudioPids.delete(pid);
    saveProgramAudioSelection();
    renderProgramAudioSources();
    if (state.systemSharing && isProgramSystemAudioMode()) restartSystemAudio();
  });

  for (const toggle of [
    dom.noiseSuppressionToggle,
    dom.autoGainToggle,
    dom.lowLatencyToggle,
    dom.highQualityToggle,
  ]) {
    toggle.addEventListener("change", () => {
      resetEchoProbe();
      applyAudioSettings({
        restartMic: true,
        renegotiate: toggle === dom.lowLatencyToggle || toggle === dom.highQualityToggle,
      });
    });
  }
}

function restoreSystemCaptureModeSetting() {
  if (dom.systemCaptureFullRadio) dom.systemCaptureFullRadio.checked = state.systemCaptureMode !== "program";
  if (dom.systemCaptureProgramRadio) dom.systemCaptureProgramRadio.checked = state.systemCaptureMode === "program";
}

function restoreScreenShareSettings() {
  if (dom.screenResolutionSelect) dom.screenResolutionSelect.value = ["720", "1080", "1440", "2160", "native"].includes(state.screenResolution) ? state.screenResolution : "1080";
  if (dom.screenFpsSelect) dom.screenFpsSelect.value = ["15", "30", "60"].includes(state.screenFps) ? state.screenFps : "30";
  if (dom.screenCaptureModeField) dom.screenCaptureModeField.hidden = !isElectronDesktopScreenCaptureSupported();
  if (dom.screenTargetField) dom.screenTargetField.hidden = !isElectronDisplayMediaHandlerSupported();
  if (dom.screenCaptureModeSelect) dom.screenCaptureModeSelect.value = ["auto", "native", "handler", "browser", "electron"].includes(state.screenCaptureMode) ? state.screenCaptureMode : "auto";
  if (dom.screenPreviewToggle) dom.screenPreviewToggle.checked = state.screenPreviewEnabled;
  if (dom.screenProbeToggle) dom.screenProbeToggle.checked = state.screenProbeEnabled;
  if (dom.screenStatsOverlayToggle) dom.screenStatsOverlayToggle.checked = state.screenStatsOverlayEnabled;
  state.screenResolution = dom.screenResolutionSelect?.value || "1080";
  state.screenFps = dom.screenFpsSelect?.value || "30";
  state.screenCaptureMode = isElectronDesktopScreenCaptureSupported() ? (dom.screenCaptureModeSelect?.value || "auto") : "browser";
  state.screenPreviewEnabled = dom.screenPreviewToggle ? Boolean(dom.screenPreviewToggle.checked) : state.screenPreviewEnabled;
  state.screenProbeEnabled = dom.screenProbeToggle ? Boolean(dom.screenProbeToggle.checked) : state.screenProbeEnabled;
  applyScreenFitMode();
}

function setSystemCaptureMode(mode) {
  const nextMode = mode === "program" && isProgramSystemAudioSupported() ? "program" : "full";
  if (state.systemCaptureMode === nextMode) {
    restoreSystemCaptureModeSetting();
    return;
  }

  state.systemCaptureMode = nextMode;
  localStorage.setItem("voiceChatSystemCaptureMode", nextMode);
  restoreSystemCaptureModeSetting();
  updateSystemAudioAvailability();
  updateTrackStats();
  if (nextMode === "program") refreshProgramAudioSources({ silent: true });
  if (state.systemSharing) restartSystemAudio();
}

// 우상단 상태 표시(statusBadge)나 설정 > 서버 변경 버튼을 눌렀을 때: 통화·DM 알림이 끊긴다는 걸 미리 알린다.
function confirmServerChange() {
  if (!desktop.backToLauncher && !isAndroidApp()) return;
  if (!window.confirm("서버를 변경하면 지금 통화가 끊기고, 나가 있는 동안 DM 알림도 받을 수 없습니다. 서버 선택 화면으로 나갈까요?")) return;
  backToLauncher();
}

function backToLauncher() {
  // 앱이 스르르 빠진 뒤 서버 선택 화면으로 간다(런처는 빛이 차오르고 카드가 올라오며 뜬다).
  document.body.classList.add("app-leaving");
  setTimeout(() => {
    if (desktop.backToLauncher) desktop.backToLauncher();
    else sendAndroidControl({ type: "launcher" });
  }, window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 320);
}

async function connect() {
  setStatus("연결 중", "idle");
  setMessage("");
  state.config = await fetchJson(`${serverUrl}/config`);
  dom.versionLabel.textContent = `Accord 서버 ${withBuildCommit(state.config.version || "-")} · 클라 ${clientVersionLabel()}`;
  dom.versionLabel.title = `서버 버전 ${withBuildCommit(state.config.version || "-")} / 클라이언트 버전 ${clientVersionLabel()}`;
  updateSecurityStatus();
  await openSocket();
  attemptAuthResume();
  logClientEvent("client-env", getClientEnvironmentSummary());
  if (isAndroidApp()) logAndroidEnvironment();
  logClientEvent("ice-server-config", getIceServerSummary());
  if (!hasTurnServer()) logClientEvent("turn-missing", "No TURN server configured; symmetric NAT or VM networks may fail.");
  setStatus("서버 연결", "good");
  updateControls();
}

let socketEverConnected = false;
let reconnectTimer = 0;
let reconnectAttempts = 0;
const RECONNECT_MAX_ATTEMPTS = 5; // 이 횟수만큼 실패하면 재연결을 포기하고 서버 선택 화면으로 나간다.

function openSocket() {
  return new Promise((resolve, reject) => {
    const url = new URL(serverUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/signal";
    url.search = "";

    state.socket = new WebSocket(url.toString());
    const failTimer = window.setTimeout(() => reject(new Error("시그널링 서버에 연결하지 못했습니다.")), 6000);

    state.socket.addEventListener("open", () => {
      window.clearTimeout(failTimer);
      socketEverConnected = true;
      logClientEvent("websocket-open", url.toString());
      resolve();
    });

    state.socket.addEventListener("message", (event) => {
      handleSocketMessage(JSON.parse(event.data)).catch((error) => {
        logClientEvent("socket-message-error", error.message || String(error));
        recordClientError("socket-message-error", error.message || String(error));
        setStatus("오류", "bad");
        setMessage(error.message || "연결 처리 중 오류가 발생했습니다.");
      });
    });

    state.socket.addEventListener("close", () => {
      logClientEvent("socket-close", "server connection closed");
      resetRoomState();
      updateControls();
      // 한 번이라도 연결됐던 경우엔 자동 재연결(유휴 끊김 대비). 최초 연결 실패는 init에서 처리.
      if (socketEverConnected) {
        scheduleReconnect();
      } else {
        setStatus("서버 끊김", "bad");
        setMessage("서버와 연결이 끊겼습니다.");
      }
    });

    state.socket.addEventListener("error", () => {
      logClientEvent("socket-error", "websocket error");
      recordClientError("socket-error", `WebSocket 실패: ${url.toString()}`);
      reject(new Error("서버 연결을 확인해 주세요."));
    });
  });
}

// 유휴 상태·서버 재시작 등으로 연결이 끊기면 지수 백오프로 다시 연결하고, 붙으면 새로고침한다.
function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectAttempts += 1;
  // 앱(폰)은 와이파이↔LTE 전환·지하철처럼 오래 끊기는 일이 잦아 포기하지 않고 15초 간격으로 계속 시도한다.
  if (reconnectAttempts > RECONNECT_MAX_ATTEMPTS && !isAndroidApp()) {
    setStatus("서버 끊김", "bad");
    if (desktop.isDesktop || isAndroidApp()) {
      setMessage("서버에 연결할 수 없습니다. 5초 후 서버 선택 화면으로 돌아갑니다.");
      window.setTimeout(backToLauncher, 5000);
    } else {
      setMessage("서버에 연결할 수 없습니다. 새로고침 후 다시 시도해 주세요.");
    }
    return;
  }
  const delay = Math.min(15000, 1000 * 2 ** Math.min(reconnectAttempts - 1, 4));
  setStatus("재연결 중", "");
  setMessage(`서버와 연결이 끊겨 다시 연결하는 중입니다… (${reconnectAttempts}회)`);
  reconnectTimer = window.setTimeout(async () => {
    reconnectTimer = 0;
    try {
      await openSocket();
      // 다시 붙으면 새로고침한다: 서버를 재시작·업데이트했으면 새 화면 코드를 받고, 로그인은 저장된 토큰으로 이어진다.
      // 통화는 끊길 때 resetRoomState에서 이미 정리됐으므로 새로고침으로 더 잃는 것은 없다.
      window.location.reload();
    } catch {
      scheduleReconnect();
    }
  }, delay);
}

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

// ===== 이미지 크롭(정사각형) — 프로필/채널 아이콘 공용 =====
const cropState = { img: null, scale: 1, fitScale: 1, offX: 0, offY: 0, dragging: false, pointerId: -1, lastX: 0, lastY: 0, onDone: null, w: 256, h: 256, wide: false };
const CROP_SIZE = 256;
const BANNER_CROP = { w: 960, h: 320 }; // 프로필 배경(3:1)

function bindCropEvents() {
  const c = dom.cropCanvas;
  if (!c) return;
  c.addEventListener("pointerdown", (e) => {
    // 두 번째 손가락은 무시한다(섞이면 이미지가 튄다). 같은 포인터(마우스)는 그대로 다시 잡는다.
    if (cropState.dragging && e.pointerId !== cropState.pointerId) return;
    cropState.pointerId = e.pointerId;
    cropState.dragging = true;
    cropState.lastX = e.clientX;
    cropState.lastY = e.clientY;
    c.setPointerCapture?.(e.pointerId);
  });
  c.addEventListener("pointermove", (e) => {
    if (!cropState.dragging || e.pointerId !== cropState.pointerId) return;
    const rect = c.getBoundingClientRect();
    const sx = cropState.w / rect.width;
    const sy = cropState.h / rect.height;
    cropState.offX += (e.clientX - cropState.lastX) * sx;
    cropState.offY += (e.clientY - cropState.lastY) * sy;
    cropState.lastX = e.clientX;
    cropState.lastY = e.clientY;
    clampCrop();
    renderCrop();
  });
  const stop = (e) => { if (e.pointerId === cropState.pointerId) cropState.dragging = false; };
  c.addEventListener("pointerup", stop);
  c.addEventListener("pointercancel", stop);
  c.addEventListener("lostpointercapture", stop);
  dom.cropZoom?.addEventListener("input", () => {
    const zoom = Number(dom.cropZoom.value || 100) / 100;
    if (dom.cropZoomValue) dom.cropZoomValue.textContent = `${zoom.toFixed(1)}x`;
    const prev = cropState.scale;
    cropState.scale = cropState.fitScale * zoom;
    // 중심 기준으로 확대되도록 오프셋 보정
    const k = cropState.scale / prev;
    cropState.offX = cropState.w / 2 - (cropState.w / 2 - cropState.offX) * k;
    cropState.offY = cropState.h / 2 - (cropState.h / 2 - cropState.offY) * k;
    clampCrop();
    renderCrop();
  });
  dom.cropCancel?.addEventListener("click", () => { dom.cropModal.hidden = true; cropState.onDone = null; });
  dom.cropModal?.addEventListener("click", (e) => { if (e.target === dom.cropModal) { dom.cropModal.hidden = true; cropState.onDone = null; } });
  dom.cropApply?.addEventListener("click", () => {
    const url = dom.cropCanvas.toDataURL("image/jpeg", 0.85);
    const done = cropState.onDone;
    dom.cropModal.hidden = true;
    cropState.onDone = null;
    if (done) done(url);
  });
}

// opts: { w, h, title, hint } — 기본은 정사각 아바타, 배경은 BANNER_CROP 사용.
function openCropModal(file, onDone, opts = {}) {
  if (!file || !dom.cropModal) return;
  const w = Math.max(1, Number(opts.w) || CROP_SIZE);
  const h = Math.max(1, Number(opts.h) || CROP_SIZE);
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      cropState.img = img;
      cropState.w = w;
      cropState.h = h;
      cropState.wide = w !== h;
      // 영역을 꽉 채우는(cover) 배율을 기본값으로 잡는다.
      cropState.fitScale = Math.max(w / img.width, h / img.height);
      cropState.scale = cropState.fitScale;
      cropState.offX = (w - img.width * cropState.scale) / 2;
      cropState.offY = (h - img.height * cropState.scale) / 2;
      cropState.onDone = onDone;
      if (dom.cropCanvas) {
        dom.cropCanvas.width = w;
        dom.cropCanvas.height = h;
        dom.cropCanvas.classList.toggle("wide", cropState.wide);
      }
      if (dom.cropTitle) dom.cropTitle.textContent = opts.title || "이미지 자르기";
      if (dom.cropHint) dom.cropHint.textContent = opts.hint || "드래그로 위치, 슬라이더로 확대해서 정사각형 영역을 맞추세요.";
      if (dom.cropZoom) dom.cropZoom.value = "100";
      if (dom.cropZoomValue) dom.cropZoomValue.textContent = "1.0x";
      dom.cropModal.hidden = false;
      renderCrop();
    };
    img.onerror = () => setMessage("이미지를 불러오지 못했습니다.");
    img.src = String(reader.result || "");
  };
  reader.onerror = () => setMessage("이미지를 읽지 못했습니다.");
  reader.readAsDataURL(file);
}

function clampCrop() {
  if (!cropState.img) return;
  const w = cropState.img.width * cropState.scale;
  const h = cropState.img.height * cropState.scale;
  cropState.offX = Math.min(0, Math.max(cropState.w - w, cropState.offX));
  cropState.offY = Math.min(0, Math.max(cropState.h - h, cropState.offY));
}

function renderCrop() {
  const ctx = dom.cropCanvas?.getContext("2d");
  if (!ctx || !cropState.img) return;
  ctx.clearRect(0, 0, cropState.w, cropState.h);
  ctx.drawImage(
    cropState.img,
    cropState.offX,
    cropState.offY,
    cropState.img.width * cropState.scale,
    cropState.img.height * cropState.scale,
  );
}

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

async function handleSocketMessage(message) {
  if (handleAuthSocketMessage(message)) return;

  if (message.type === "hello") {
    state.clientId = message.id;
    return;
  }

  if (message.type === "channels") {
    state.channels = message.channels || [];
    reconcileCurrentChannel(message.selectId);
    // 미리보기 대상이 사라졌으면(역할 삭제 등) 미리보기 종료.
    if (rolePreview.active) {
      const ch = currentChannel();
      const stillExists = ch && (rolePreview.kind === "role"
        ? (ch.roles || []).some((r) => r.id === rolePreview.id)
        : (ch.members || []).some((m) => m.id === rolePreview.id));
      if (!stillExists) { rolePreview.active = false; rolePreview.kind = ""; rolePreview.id = ""; }
    }
    renderChannels();
    resolvePendingRoomAdd();
    // 채널이 하나도 없으면(가입 직후 등) 로그인마다 한 번 채널 만들기 · 참가 창을 띄운다.
    if (state.auth.authed && !state.channels.length && !state.auth.welcomeShown) {
      state.auth.welcomeShown = true;
      openChannelModal({ welcome: true });
    }
    registerAllCustomFonts();    // 업로드된 공유 글꼴을 브라우저에 등록
    syncMemoFontUi();            // 메모장 글꼴 선택/관리 버튼을 최신 채널 글꼴로 갱신
    renderPermsModal(); // 권한 모달이 열려 있으면 최신 데이터로 갱신
    refreshEmojiPickerIfOpen(); // 이모지 목록이 바뀌었으면 피커 갱신
    updateChatInputPreview();   // 이모지 변경 시 입력 미리보기도 갱신
    verifyActiveChat();
    verifyActiveAi();
    verifyActiveMemo();
    verifyActiveDraw();
    verifyActiveTable();
    verifyActiveLog();
    enforceCurrentRoomMediaPerms(); // 통화 중 권한 회수 시 소리/화면 공유 강제 종료
    updateControls();               // 발언·공유 버튼 상태를 최신 권한으로 갱신
    return;
  }

  if (message.type === "channel-selected") {
    state.currentChannelId = message.channelId || state.currentChannelId;
    renderChannels();
    closeChannelModal();
    // 방금 만든 채널이면 첫 메모를 바로 연다.
    if (state.openFirstMemo) {
      state.openFirstMemo = false;
      const memo = currentChannel()?.rooms?.find((room) => room.type === "memo");
      if (memo) openRoom(memo.id, "memo");
    }
    return;
  }

  if (message.type === "channel-error") {
    state.openFirstMemo = false;
    if (state.pendingRoomAdd) finishRoomAdd();
    setChannelModalMessage(message.message || "채널 작업에 실패했습니다.");
    setChannelMenuMessage(message.message || "채널 작업에 실패했습니다.");
    setRoomModalMessage(message.message || "방 작업에 실패했습니다.");
    return;
  }

  if (message.type === "channel:room-stats") {
    renderRoomStats(message);
    return;
  }

  if (message.type === "chat:history") {
    if (state.activeChat?.roomId === message.roomId) {
      state.chatMessages = message.messages || [];
      renderChatMessages();
      scrollChatToBottomSettled();
    }
    return;
  }

  if (message.type === "chat:message") {
    handleIncomingChat(message.message);
    return;
  }

  if (message.type === "chat:typing") {
    handleChatTyping(message);
    return;
  }

  if (message.type === "chat:deleted") {
    if (state.activeChat?.roomId === message.roomId) {
      state.chatMessages = state.chatMessages.filter((m) => m.id !== message.msgId);
      if (chatEditingId === message.msgId) chatEditingId = "";
      renderChatMessages();
    }
    return;
  }

  if (message.type === "chat:edited") {
    if (state.activeChat?.roomId === message.roomId) {
      const m = state.chatMessages.find((x) => x.id === message.msgId);
      if (m) { m.text = message.text; m.mentions = message.mentions || []; m.editedAt = message.editedAt; }
      if (chatEditingId === message.msgId) chatEditingId = "";
      renderChatMessages();
    }
    return;
  }

  if (message.type === "chat:search-result") {
    handleChatSearchResult(message);
    return;
  }

  if (message.type === "chat-error") {
    if (state.activeChat) setChatHint(message.message || "채팅 오류가 발생했습니다.");
    return;
  }

  if (message.type === "ai:state") { applyAiState(message); return; }
  if (message.type === "ai:message") { handleAiIncomingMessage(message); return; }
  if (message.type === "ai:draft") { handleAiDraft(message); return; }
  if (message.type === "ai:thinking") {
    if (state.ai && message.roomId === state.ai.roomId) { state.ai.thinking = Boolean(message.on); renderAiThinking(); }
    return;
  }
  if (message.type === "ai:sessions") {
    if (state.ai && message.roomId === state.ai.roomId) {
      state.ai.sessions = Array.isArray(message.sessions) ? message.sessions : state.ai.sessions;
      if (message.activeSessionId) state.ai.activeSessionId = message.activeSessionId;
      renderAiSessions();
    }
    return;
  }
  if (message.type === "ai:config") {
    if (state.ai && message.roomId === state.ai.roomId) {
      state.ai.config = message.config || state.ai.config;
      applyAiWritable();
      sendSocket({ type: "ai:models", channelId: state.ai.channelId });
    }
    return;
  }
  if (message.type === "ai:models") {
    state.aiModels[message.channelId] = message.models;
    if (dom.aiModelList) dom.aiModelList.replaceChildren(...message.models.map((m) => new Option("", m.id)));
    if (message.errors.length) setAiSettingsState(message.errors.join(" "));
    if (state.ai?.channelId === message.channelId) {
      renderAiControls();
    }
    return;
  }
  if (message.type === "ai:memory") {
    if (state.ai && message.roomId === state.ai.roomId && message.memory) {
      state.ai.memory = message.memory;
      renderAiMemory();
      setAiMemoryState("저장했습니다.", true);
    }
    return;
  }
  if (message.type === "ai:settings") {
    if (state.ai && message.roomId === state.ai.roomId && message.settings) {
      state.ai.settings = message.settings;
      renderAiControls();
    }
    return;
  }
  if (message.type === "ai:files") {
    if (state.ai && message.roomId === state.ai.roomId) {
      state.ai.files = Array.isArray(message.files) ? message.files : state.ai.files;
      renderAiFiles();
    }
    return;
  }
  if (message.type === "admin-ai-prompt") {
    if (dom.adminAiPrompt) dom.adminAiPrompt.value = message.prompt || "";
    if (dom.adminAiPromptState) {
      dom.adminAiPromptState.textContent = message.saved ? "저장했습니다." : "";
      dom.adminAiPromptState.classList.toggle("ok", Boolean(message.saved));
    }
    return;
  }
  if (message.type === "ai:error") {
    if (state.ai && (!message.roomId || message.roomId === state.ai.roomId)) setAiHint(message.message || "AI 오류가 발생했습니다.");
    return;
  }

  if (message.type === "call:ring") {
    showCallRing(message);
    return;
  }
  if (message.type === "memo:search-result") {
    handleMemoSearchResult(message);
    return;
  }
  if (message.type === "memo:state") {
    handleMemoState(message);
    return;
  }

  if (message.type === "memo:op") {
    handleMemoOp(message);
    return;
  }

  if (message.type === "memo:font") {
    handleMemoFont(message);
    return;
  }

  if (message.type === "memo:cursor") {
    handleMemoCursor(message);
    return;
  }

  if (message.type === "memo:cursor-leave") {
    handleMemoCursorLeave(message);
    return;
  }

  if (message.type === "memo-error") {
    if (state.memo) setMemoStatus(message.message || "메모 오류", "bad");
    return;
  }

  if (message.type === "table-error") {
    setTableStatus(message.message || "화이트보드 오류", "bad");
    return;
  }

  if (message.type && message.type.startsWith("table:")) {
    handleTableSocketMessage(message);
    return;
  }

  if (message.type && message.type.startsWith("draw:")) {
    handleDrawSocketMessage(message);
    return;
  }

  if (message.type === "draw-error") {
    if (state.draw) setDrawStatus(message.message || "그림판 오류", "bad");
    return;
  }

  if (message.type === "log:history") {
    handleLogHistory(message);
    return;
  }

  if (message.type === "log:entry") {
    handleLogEntry(message);
    return;
  }

  if (message.type === "log-error") {
    if (state.activeLog && dom.logSubtitle) dom.logSubtitle.textContent = message.message || "로그 오류";
    return;
  }

  if (message.type === "dm:threads") { handleDmThreads(message); return; }
  if (message.type === "dm:history") { handleDmHistory(message); return; }
  if (message.type === "dm:message") { handleIncomingDm(message); return; }
  if (message.type === "dm:deleted") { handleDmDeleted(message); return; }
  if (message.type === "dm:user") { handleDmUser(message); return; }
  if (message.type === "dm-error") { handleDmError(message); return; }

  if (message.type === "presence") {
    state.presence = message.rooms || {};
    state.roomsMeta = message.roomsMeta || {};
    state.online = message.online || [];
    renderRooms();
    renderMemberList();
    renderParticipants();
    return;
  }

  if (message.type === "force-muted") {
    if (!state.muted) { toggleMute(false); } // 내 마이크를 끈다(개인 선호는 안 바꾸고 이번 통화만, 이미 꺼져 있으면 유지)
    setMessage(`${message.byName || "대표자"}님이 회원님의 마이크를 껐습니다.`);
    return;
  }

  if (message.type === "force-screen-off") {
    if (state.screenSharing) {
      stopScreenShare({ message: `${message.byName || "대표자"}님이 회원님의 화면 공유를 껐습니다.` }).catch(() => {});
    }
    return;
  }

  if (message.type === "force-sound-off") {
    if (state.systemSharing) {
      stopSystemAudio({ notify: false })
        .then(() => setMessage(`${message.byName || "대표자"}님이 회원님의 컴퓨터 사운드 공유를 껐습니다.`))
        .catch(() => {});
    }
    return;
  }

  if (message.type === "kicked-from-room") {
    // 서버가 이어서 leave-room 처리('left')를 보내 방에서 빠진다. 여기선 안내만.
    setMessage(`${message.byName || "대표자"}님이 ${message.roomName || "통화방"}에서 내보냈습니다.`);
    return;
  }

  if (message.type === "media:intent") {
    // 다른 사람이 화면/카메라/컴퓨터 사운드 공유 버튼을 누른 순간의 알림(실제 트랙 협상보다 먼저 도착).
    playUiSound(message.sound, state.currentRoom?.id);
    return;
  }

  if (message.type === "joined") {
    state.clientId = message.id || state.clientId;
    state.currentRoom = message.room;
    logClientEvent("joined", `room=${message.room?.id || ""} peers=${(message.peers || []).length}`);
    setStatus("통화 중", "good");
    sendAndroidControl({ type: "call", active: true }); // 앱: 백그라운드에서도 통화 유지(음소거로 들어와 마이크를 안 잡아도)
    syncAndroidCallMode(); // 들어온 시점의 마이크 상태로 통화/미디어 모드를 맞춘다
    setMessage(`${message.room.name}에 들어왔습니다.`);
    playUiSound("in", state.currentRoom?.id);
    renderCurrentRoom();
    renderParticipants();
    updateControls();
    startStatsTimer();
    startHealthTimer();
    sendSocket({ type: "stats:media", kind: "mic", on: !state.muted });
    for (const peer of message.peers || []) {
      await createOfferForPeer(peer);
    }
    return;
  }

  if (message.type === "peer-joined") {
    state.currentRoom = message.room || state.currentRoom;
    const peer = ensurePeer(message.peer.id, message.peer.name, message.peer.userId);
    logClientEvent("peer-joined", makePeerDebugDetail(peer));
    renderCurrentRoom();
    renderParticipants();
    setMessage(`${message.peer.name}님이 들어왔습니다.`);
    playUiSound("in", state.currentRoom?.id);
    syncLocalSendersForPeer(peer, { forceOffer: false }).catch((error) => {
      logClientEvent("peer-joined-sync-error", error.message || String(error));
    });
    return;
  }

  if (message.type === "peer-left") {
    removePeer(message.peerId);
    state.currentRoom = message.room || state.currentRoom;
    playUiSound("out", state.currentRoom?.id);
    renderCurrentRoom();
    renderParticipants();
    return;
  }

  if (message.type === "left") {
    const leftRoomId = state.currentRoom?.id;
    resetRoomState();
    sendAndroidControl({ type: "call", active: false }); // 직접 나가기·강퇴 모두 여기로 온다(재연결과는 무관)
    playUiSound("out", leftRoomId);
    renderRooms();
    return;
  }

  if (message.type === "signal") {
    await handleSignal(message.from, message.fromName, message.data);
    return;
  }

  if (message.type === "error") {
    setStatus("오류", "bad");
    recordClientError("server-error", message.message || "unknown server error");
    setMessage(message.message || "서버 오류가 발생했습니다.");
    if (!state.currentRoom) {
      stopLocalMedia();
      sendAndroidControl({ type: "call", active: false }); // 입장 거부(가득 참 등) — 앱의 통화 유지도 끈다
    }
  }
}

async function joinRoom(roomId) {
  if (state.currentRoom?.id === roomId) return;
  if (!await prepareForRoom()) return;
  sendSocket({ type: "join-room", roomId });
}

async function prepareForRoom() {
  leaveRoom("", false);
  try {
    state.callSessionId = makeSessionId();
    logClientEvent("call-session-start", state.callSessionId);
    ensureSecureAudioContext();
    await openLocalMedia();
    return true;
  } catch (error) {
    setStatus("마이크 실패", "bad");
    setMessage(describeMediaError(error));
    stopLocalMedia();
    sendAndroidControl({ type: "call", active: false }); // 방에 못 들어갔다 — 앱의 통화 유지도 끈다
    return false;
  }
}

function ensureSecureAudioContext() {
  if (window.isSecureContext || isLocalHost(location.hostname)) return;
  throw new Error("HTTPS가 아니라서 마이크/오디오 처리 기능이 막힐 수 있습니다. 서버를 HTTPS로 열어 주세요.");
}

async function openLocalMedia() {
  stopLocalMedia();
  // 안드로이드 앱에서는 장치 이름을 얻으려고 마이크를 잠깐 여는 것도 하지 않는다. 기본 제약(에코 제거)으로 열리면
  // 그 순간 통화 모드가 켜지고, 그때 만들어진 소리 출력이 통화 스트림으로 굳어 음소거로 들어와도 통화 모드가 된다.
  // (웹뷰는 마이크를 한 번 허용하면 그 뒤로 장치 이름을 그냥 보여 준다.)
  if (!isAndroidApp()) await ensureDeviceLabels();
  await refreshDevices();
  selectSafeInputDevice();
  if (dom.systemAudioToggle.checked && !await selectSafeOutputDeviceForSystemShare()) {
    throw new Error(getWindowsSystemShareOutputMessage());
  }
  assertSafeMacAudioRouting(Boolean(dom.systemAudioToggle.checked));
  // 모바일은 음소거로 들어오면 마이크를 아예 열지 않는다 — 한 번이라도 열면 OS 가 통화 모드로 잡는다.
  // 마이크를 켜는 순간 syncMobileMicCapture 가 연다.
  if (isMobileWeb() && state.muted) {
    rebuildLocalStream();
  } else {
    await openMic();
    rebuildLocalStream();
    dom.localMonitor.srcObject = new MediaStream([state.rawMicTrack]);
    startLocalMeter();
  }
  updateTrackStats();
  updateControls();
  warnIfVirtualInputBleeds();

  if (dom.systemAudioToggle.checked) {
    await startSystemAudioShare();
  }
}

async function openMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("이 브라우저에서는 마이크를 사용할 수 없습니다. HTTPS 주소로 접속했는지 확인해 주세요.");
  }
  try {
    state.rawMicStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: getMicConstraints(),
    });
  } catch (error) {
    // 마이크가 없는 PC(행사장 데스크탑 등)도 듣기 전용으로 들어갈 수 있게 무음 트랙으로 대신한다.
    if (error?.name !== "NotFoundError") throw error;
    state.silentMicContext ||= new (window.AudioContext || window.webkitAudioContext)();
    state.rawMicStream = state.silentMicContext.createMediaStreamDestination().stream;
    state.muted = true; // 저장하지 않는다(퇴장 시 resetRoomState 가 선호값으로 되돌린다)
    setMessage("마이크가 없어 듣기 전용으로 들어갑니다.");
  }

  state.rawMicTrack = state.rawMicStream.getAudioTracks()[0] || null;
  if (!state.rawMicTrack) throw new Error("마이크 트랙이 없습니다.");

  await enforceMicProcessingConstraints();
  state.rawMicTrack.contentHint = "speech";
  applyMicTrackEnabled();
  state.rawMicTrack.addEventListener("ended", () => scheduleMicRestart("마이크 연결이 끊겨 다시 여는 중입니다."));
  state.micTrack = await createSendMicTrack();
  applyMicTrackEnabled();
}

// 에코 제거(AEC)는 기능 자체를 제거했다. 목소리를 갉아먹는 부작용이 커서 PC 에서는 항상 끈 상태로 캡처한다.
// 앱(폰·태블릿)은 내장 스피커로 듣는 게 기본이라 끄면 상대가 자기 목소리 에코를 듣는다 → 앱에서만 켠다.
function getSpeechProcessingConstraints(noise, autoGain) {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() || {};
  const constraints = {
    echoCancellation: isAndroidApp(),
    noiseSuppression: noise,
    autoGainControl: autoGain,
  };
  if (supported.voiceIsolation) constraints.voiceIsolation = noise;
  return constraints;
}

function getLegacyWebRtcProcessingConstraints(noise, autoGain) {
  return {
    googNoiseSuppression: noise,
    googNoiseSuppression2: noise,
    googAutoGainControl: autoGain,
    googAutoGainControl2: autoGain,
    googHighpassFilter: noise,
    googTypingNoiseDetection: noise,
  };
}

function getAudioProcessingAdvancedConstraints(noise, autoGain) {
  return [
    getSpeechProcessingConstraints(noise, autoGain),
    getLegacyWebRtcProcessingConstraints(noise, autoGain),
  ];
}

function getMicConstraints() {
  const deviceId = dom.inputDeviceSelect.value;
  const noise = shouldUseNativeNoiseSuppression();
  const autoGain = dom.autoGainToggle.checked;
  const constraints = {
    ...getSpeechProcessingConstraints(noise, autoGain),
    ...getLegacyWebRtcProcessingConstraints(noise, autoGain),
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    latency: { ideal: dom.lowLatencyToggle.checked ? 0.01 : 0.02 },
    channelCount: { ideal: dom.highQualityToggle.checked ? 2 : 1 },
    advanced: getAudioProcessingAdvancedConstraints(noise, autoGain),
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  return constraints;
}

async function enforceMicProcessingConstraints() {
  if (!state.rawMicTrack?.applyConstraints) return;
  const noise = shouldUseNativeNoiseSuppression();
  const autoGain = dom.autoGainToggle.checked;
  const constraints = {
    ...getSpeechProcessingConstraints(noise, autoGain),
    ...getLegacyWebRtcProcessingConstraints(noise, autoGain),
    latency: { ideal: dom.lowLatencyToggle.checked ? 0.01 : 0.02 },
    sampleRate: { ideal: 48000 },
    advanced: getAudioProcessingAdvancedConstraints(noise, autoGain),
  };
  await state.rawMicTrack.applyConstraints(constraints).catch(() => {});
}

async function createSendMicTrack() {
  closeMicProcess();
  const gain = getMicGain();
  const fallback = getMicFallbackProcessing(state.rawMicTrack?.getSettings?.() || {});
  if (!fallback.enabled) return state.rawMicTrack;

  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return state.rawMicTrack;

  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const source = context.createMediaStreamSource(new MediaStream([state.rawMicTrack]));
  const highpass = context.createBiquadFilter();
  const lowpass = context.createBiquadFilter();
  const gainNode = context.createGain();
  const destination = context.createMediaStreamDestination();

  highpass.type = "highpass";
  highpass.frequency.value = 85;
  highpass.Q.value = 0.7;
  lowpass.type = "lowpass";
  lowpass.frequency.value = 12000;
  lowpass.Q.value = 0.7;
  gainNode.gain.value = gain;

  source.connect(highpass);
  highpass.connect(lowpass);
  let tail = lowpass;
  const nodes = [source, highpass, lowpass];

  const gateNode = fallback.noiseGate ? await createNoiseGateNode(context) : null;
  if (gateNode) {
    tail.connect(gateNode);
    tail = gateNode;
    nodes.push(gateNode);
  }

  const compressor = fallback.compressor ? context.createDynamicsCompressor() : null;
  if (compressor) {
    compressor.threshold.value = -34;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.16;
    tail.connect(compressor);
    tail = compressor;
    nodes.push(compressor);
  }

  const bleedSuppressorNode = fallback.bleedSuppressor ? context.createGain() : null;
  if (bleedSuppressorNode) {
    bleedSuppressorNode.gain.value = 1;
    tail.connect(bleedSuppressorNode);
    tail = bleedSuppressorNode;
    nodes.push(bleedSuppressorNode);
  }

  tail.connect(gainNode);
  gainNode.connect(destination);
  nodes.push(gainNode, destination);
  context.resume().catch(() => {});

  state.micProcess = { context, nodes, source, gainNode, destination, gateNode, compressor, bleedSuppressorNode };
  updateSystemBleedSuppressor();
  const track = destination.stream.getAudioTracks()[0];
  track.contentHint = "speech";
  return track;
}

function getMicFallbackProcessing(settings = {}) {
  const manualGain = Math.abs(getMicGain() - 1) >= 0.001;
  const nativeNoise = settings.noiseSuppression === true;
  const nativeGain = settings.autoGainControl === true;
  const noiseGate = dom.noiseSuppressionToggle.checked && getNoiseGateStrength() > 0;
  const compressor = dom.autoGainToggle.checked && settings.autoGainControl === false;
  const bleedSuppressor = shouldUseSystemBleedSuppressor();

  return {
    enabled: manualGain || noiseGate || compressor || bleedSuppressor,
    noiseGate,
    compressor,
    bleedSuppressor,
    nativeNoise,
    nativeGain,
  };
}

function shouldUseSystemBleedSuppressor() {
  return false;
}

async function createNoiseGateNode(context) {
  const workletNode = await createAudioWorkletNoiseGateNode(context);
  if (workletNode) return workletNode;
  return createScriptNoiseGateNode(context);
}

async function createAudioWorkletNoiseGateNode(context) {
  if (!context.audioWorklet || !window.AudioWorkletNode) return null;

  try {
    await context.audioWorklet.addModule("noise-gate-worklet.js");
    return new AudioWorkletNode(context, "voice-noise-gate", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      // 스테레오 마이크는 첫 채널만 보지 않고 브라우저가 (L+R)/2로 모노로 섞어서 넣게 한다.
      channelCount: 1,
      channelCountMode: "explicit",
      outputChannelCount: [1],
      processorOptions: getNoiseGateSettings(),
    });
  } catch {
    return null;
  }
}

function createScriptNoiseGateNode(context) {
  if (!context.createScriptProcessor) return null;

  const node = context.createScriptProcessor(256, 1, 1);
  const settings = getNoiseGateSettings();
  let noiseFloor = settings.noiseFloor;
  let gateGain = 1;
  let level = 0;
  let holdLeftMs = 0;

  node.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    const output = event.outputBuffer.getChannelData(0);
    let sum = 0;
    for (let index = 0; index < input.length; index += 1) sum += input[index] * input[index];

    const rms = Math.sqrt(sum / input.length);
    if (rms < noiseFloor * settings.noiseAdaptRatio) {
      noiseFloor = Math.min(settings.maxNoiseFloor, Math.max(settings.minNoiseFloor, noiseFloor * 0.985 + rms * 0.015));
    }

    // 판단은 평활화한 레벨로 하고 열린 뒤엔 holdMs 동안 유지한다(noise-gate-worklet.js와 같은 로직).
    const blockMs = input.length / context.sampleRate * 1000;
    level += (rms - level) * (1 - Math.exp(-blockMs / settings.levelMs));
    const threshold = Math.max(settings.minThreshold, noiseFloor * settings.thresholdScale);
    const openThreshold = threshold * settings.openScale;
    holdLeftMs = level >= openThreshold ? settings.holdMs : holdLeftMs - blockMs;
    const target = holdLeftMs > 0 ? 1 : level < threshold ? settings.closedGain : settings.holdGain;
    gateGain += (target - gateGain) * (target > gateGain ? settings.attack : settings.release);

    for (let index = 0; index < input.length; index += 1) {
      output[index] = input[index] * gateGain;
    }
  };

  return node;
}

async function replaceMicTrack({ renegotiate = true } = {}) {
  if (!isMobileWeb()) return openReplacementMic({ renegotiate });
  // 모바일: 마이크 열기를 한 번에 하나씩만 한다. 겹치면 먼저 연 스트림이 고아로 남아 음소거해도 통화 모드가 안 풀린다.
  state.micReplacing = (state.micReplacing || Promise.resolve())
    .catch(() => {})
    .then(() => openReplacementMic({ renegotiate }));
  return state.micReplacing;
}

async function openReplacementMic({ renegotiate }) {
  // 모바일 음소거 중에는 어떤 경로(설정 변경·오디오 복구·자동 재시작)로도 마이크를 다시 열지 않는다.
  if (shouldReleaseMicWhileMuted()) {
    await syncMobileMicCapture();
    return;
  }
  stopMicOnly();
  selectSafeInputDevice();
  if ((state.systemSharing || dom.systemAudioToggle.checked) && !await selectSafeOutputDeviceForSystemShare()) {
    throw new Error(getWindowsSystemShareOutputMessage());
  }
  assertSafeMacAudioRouting(state.systemSharing);
  await openMic();
  // 모바일: 마이크를 여는 사이 방을 나갔거나 다시 음소거했으면 바로 놓는다(열린 채 남으면 통화 모드가 안 풀린다).
  if (isMobileWeb() && (!state.currentRoom || state.muted)) {
    stopMicOnly();
    rebuildLocalStream();
    syncAndroidCallMode();
    return;
  }
  rebuildLocalStream();
  dom.localMonitor.srcObject = new MediaStream([state.rawMicTrack]);

  let needsRenegotiate = false;
  for (const peer of state.peers.values()) {
    if (!peer.senders.mic || !peer.localStreams.mic) {
      if (peer.senders.mic) peer.pc.removeTrack(peer.senders.mic);
      peer.senders.mic = addLocalTrack(peer, state.micTrack, "mic");
      needsRenegotiate = true;
    } else {
      await peer.senders.mic.replaceTrack(state.micTrack);
      sendTrackInfo(peer, peer.localStreams.mic.id, "mic");
    }
    tuneSender(peer.senders.mic, "mic");
  }
  if (needsRenegotiate && renegotiate) await renegotiatePeers();

  startLocalMeter();
  updateTrackStats();
  warnIfVirtualInputBleeds();
  syncAndroidCallMode();
}

function rebuildLocalStream() {
  const tracks = [];
  if (state.micTrack) tracks.push(state.micTrack);
  if (state.systemTrack) tracks.push(state.systemTrack);
  if (state.screenTrack) tracks.push(state.screenTrack);
  state.localStream = new MediaStream(tracks);
  dom.localState.textContent = getLocalStateText();
}

// 우상단 아이콘·통화 캡슐 공용: 컴퓨터 소리 공유 켜기/끄기. 끝나면 버튼 상태를 다시 그린다.
async function toggleSystemAudioShare() {
  dom.systemAudioToggle.checked = !dom.systemAudioToggle.checked;
  try { await handleSystemAudioToggle(); } finally { updateControls(); }
}

async function handleSystemAudioToggle() {
  if (!dom.systemAudioToggle.checked) {
    if (state.currentRoom) {
      announceMediaIntent("soundOff");
      await stopSystemAudio();
    }
    return;
  }

  if (!state.currentRoom) {
    setMessage("방에 들어가면 컴퓨터 사운드가 같이 켜집니다.");
    return;
  }

  announceMediaIntent("soundOn");
  await startSystemAudioShare();
}

async function startSystemAudioShare(options = {}) {
  if (state.systemSharing) return;

  if (isProgramSystemAudioMode()) {
    await startProgramSystemAudioShare(options);
    return;
  }

  if (isVirtualSystemAudioSupported()) {
    await startVirtualSystemAudioShare(options);
    return;
  }

  if (!isDirectSystemAudioSupported()) {
    dom.systemAudioToggle.checked = false;
    setMessage("이 환경에서는 컴퓨터 사운드 공유를 지원하지 않습니다.");
    return;
  }

  await (isAndroidApp() ? startAndroidSoundShare(options) : startDisplaySystemAudioShare(options));
}

async function startProgramSystemAudioShare(options = {}) {
  try {
    dom.systemAudioToggle.disabled = true;
    const stream = await getProgramSystemAudioStream();
    const track = stream.getAudioTracks()[0];
    if (!track) {
      await stopProgramAudioProcess();
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("프로그램별 오디오 트랙을 만들지 못했습니다.");
    }

    const message = getSelectedProgramAudioPids().length
      ? "선택한 프로그램 소리만 공유 중입니다."
      : "프로그램 소리 공유를 켰습니다. 공유할 프로그램을 목록에서 고르세요.";
    await attachSystemTrack(stream, track, message, "program", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    recordClientError("program-audio-start-failed", error.message || String(error));
    setMessage(`프로그램별 캡처 실패: ${error.message || "시작하지 못했습니다."}`);
    await stopProgramAudioProcess();
  } finally {
    updateControls();
  }
}

// allPrograms = 전체 컴퓨터 소리 공유: 선택 대신 메인이 기본 출력 장치에서 소리 내는 프로그램을 계속 골라 붙인다.
// pids가 비어 있으니 프로그램 하나가 꺼져 헬퍼가 끝나도 공유 전체를 끄지 않는다.
async function getProgramSystemAudioStream({ allPrograms = false } = {}) {
  let pids = [];
  if (!allPrograms) {
    if (!state.programAudioSourcesLoaded) {
      await refreshProgramAudioSources({ silent: true });
    }

    pids = getSelectedProgramAudioCapturePids();
    if (!isProgramSystemAudioSupported()) throw new Error("Windows 프로그램별 캡처를 사용할 수 없습니다.");
  }

  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !window.AudioWorkletNode) throw new Error("AudioWorklet을 사용할 수 없습니다.");

  await stopProgramAudioProcess();

  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const destination = context.createMediaStreamDestination();
  let node = null;
  let portListener = null;
  let unsubscribeData = null;
  let unsubscribeStopped = null;

  try {
    await context.audioWorklet.addModule("program-audio-worklet.js");
    // 단일 워클릿 노드가 모든 pid 큐를 합산한다.
    node = new AudioWorkletNode(context, "voice-program-audio", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { channels: 2 },
    });
    node.connect(destination);

    // 메인 프로세스가 MessagePort를 보내오면 워클릿(오디오 스레드)에 직결한다.
    // 렌더러 메인 스레드가 바빠도(화면공유 등) PCM 전달이 밀리지 않는다.
    const workletNode = node;
    portListener = (event) => {
      if (event.source !== window || !event.data?.accordProgramAudioPort) return;
      const port = event.ports?.[0];
      if (port) workletNode.port.postMessage({ type: "port", port }, [port]);
    };
    window.addEventListener("message", portListener);

    // 포트를 못 받는 구버전 클라이언트/실패 시 폴백 경로
    unsubscribeData = desktop.onProgramAudioData?.((payload) => {
      const data = toTransferableAudioBuffer(payload.data);
      if (!data) return;
      workletNode.port.postMessage({ type: "pcm", pid: Number(payload?.pid), data }, [data]);
    });

    unsubscribeStopped = desktop.onProgramAudioStopped?.((payload) => {
      const pid = Number(payload?.pid);
      if (!pids.includes(pid) || !state.programAudioProcess) return;
      if (state.programAudioProcess.stopping) return;
      const error = payload?.error || `PID ${pid} 캡처가 종료되었습니다.`;
      recordClientError("program-audio-helper-stopped", error);
      setMessage(`프로그램별 캡처 실패: ${error}`);
      stopSystemAudio();
    });

    // 고른 프로그램이 없으면 헬퍼를 띄우지 않고 무음 트랙으로 켜 둔다 — 목록에서 고르면 restartSystemAudio 가 붙인다.
    if (allPrograms) await desktop.startSystemAudioCapture();
    else if (pids.length) await desktop.startProgramAudioCapture(pids);
    await context.resume().catch(() => {});

    state.programAudioProcess = { context, destination, node, portListener, unsubscribeData, unsubscribeStopped, pids, stopping: false };
    return destination.stream;
  } catch (error) {
    if (portListener) window.removeEventListener("message", portListener);
    unsubscribeData?.();
    unsubscribeStopped?.();
    if (node) {
      node.disconnect();
      node.port.close();
    }
    await context.close().catch(() => {});
    await desktop.stopProgramAudioCapture?.().catch(() => {});
    throw error;
  }
}

function toTransferableAudioBuffer(value) {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  if (Array.isArray(value?.data)) return new Uint8Array(value.data).buffer;
  return null;
}

async function startDisplaySystemAudioShare(options = {}) {
  try {
    dom.systemAudioToggle.disabled = true;
    await ensureDeviceLabels();
    await refreshDevices();
    await selectSafeOutputDeviceForSystemShare();
    const stream = await getSystemAudioDisplayStream();
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("컴퓨터 사운드 트랙을 가져오지 못했습니다.");
    }

    await attachSystemTrack(stream, track, "컴퓨터 사운드를 공유 중입니다.", "device", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    setMessage(error.message || "컴퓨터 사운드를 공유하지 못했습니다.");
  } finally {
    updateControls();
  }
}

async function getSystemAudioDisplayStream() {
  const failures = [];

  // 출력 장치 루프백은 스피커 음향효과(APO)까지 입힌 소리라 스피커로 두면 통화음질이 됐다. 기본 출력 장치에서 소리 내는
  // 프로그램을 프로그램별 공유 방식으로 모아 잡으면 효과 전 소리이고, 통화 소리·가상 케이블로 가는 마이크도 안 섞인다.
  // 구버전 클라이언트거나 실패하면 기존 루프백으로 내려간다.
  if (typeof desktop.startSystemAudioCapture === "function") {
    const processStream = await getSystemAudioStreamOrNull("Windows process loopback", () => getProgramSystemAudioStream({ allPrograms: true }), failures);
    if (processStream) return processStream;
  }

  if (isElectronLoopbackSystemAudioSupported()) {
    const displayStream = await getSystemAudioStreamOrNull("Windows display loopback", getElectronDisplayLoopbackSystemAudioStream, failures);
    if (displayStream?.getAudioTracks().length) return displayStream;

    const rawStream = await getSystemAudioStreamOrNull("Windows raw loopback", getElectronLoopbackSystemAudioStream, failures);
    if (rawStream?.getAudioTracks().length) return rawStream;
  }

  try {
    return await getBrowserSystemAudioDisplayStream();
  } catch (error) {
    if (failures.length) {
      throw new Error(`컴퓨터 사운드 캡처 실패: ${failures.join(" / ")} / 기본 캡처: ${getErrorText(error)}`);
    }
    throw error;
  }
}

async function getSystemAudioStreamOrNull(label, factory, failures) {
  let stream = null;
  try {
    stream = await factory();
    if (stream?.getAudioTracks().length) return stream;
    cleanupStream(stream);
    failures.push(`${label}: 오디오 트랙 없음`);
  } catch (error) {
    cleanupStream(stream);
    failures.push(`${label}: ${getErrorText(error)}`);
  }
  return null;
}

function cleanupStream(stream) {
  for (const track of stream?.getTracks?.() || []) track.stop();
}

function getErrorText(error) {
  return String(error?.message || error?.name || error || "실패");
}

async function getBrowserSystemAudioDisplayStream() {
  return navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      ...getLegacyWebRtcProcessingConstraints(false, false),
      suppressLocalAudioPlayback: true,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48000 },
      advanced: getAudioProcessingAdvancedConstraints(false, false),
    },
  });
}

function isElectronLoopbackSystemAudioSupported() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    typeof desktop.getSystemAudioSource === "function";
}

async function getElectronDisplayLoopbackSystemAudioStream() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: getSystemAudioCaptureConstraints(),
  });
  if (stream.getAudioTracks().length) return stream;
  stream.getTracks().forEach((track) => track.stop());
  throw new Error("컴퓨터 사운드 loopback 트랙을 가져오지 못했습니다.");
}

async function getElectronLoopbackSystemAudioStream() {
  const source = await desktop.getSystemAudioSource();
  if (!source?.id) throw new Error("공유할 화면 소스를 찾지 못했습니다.");

  const videoMandatory = {
    chromeMediaSource: "desktop",
    chromeMediaSourceId: source.id,
    maxFrameRate: 1,
  };
  const attempts = [
    {
      video: { mandatory: videoMandatory },
      audio: getElectronRawLoopbackAudioConstraints({ chromeMediaSource: "desktop", chromeMediaSourceId: source.id }),
    },
    {
      video: { mandatory: videoMandatory },
      audio: getElectronRawLoopbackAudioConstraints({ chromeMediaSource: "desktop" }),
    },
  ];

  let lastError = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (stream.getAudioTracks().length) return stream;
      for (const track of stream.getTracks()) track.stop();
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("컴퓨터 사운드 트랙을 가져오지 못했습니다.");
}

function getElectronRawLoopbackAudioConstraints(mandatory) {
  return { mandatory };
}

function getSystemAudioCaptureConstraints() {
  return {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    ...getLegacyWebRtcProcessingConstraints(false, false),
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    channelCount: { ideal: 2 },
    latency: { ideal: 0.005 },
    suppressLocalAudioPlayback: false,
    advanced: getAudioProcessingAdvancedConstraints(false, false),
  };
}

async function startVirtualSystemAudioShare(options = {}) {
  try {
    dom.systemAudioToggle.disabled = true;
    await ensureDeviceLabels();
    await refreshDevices();
    selectSafeInputDevice();
    const systemOption = selectDefaultSystemInputDevice();
    if (!systemOption || !dom.systemInputDeviceSelect.value) {
      throw new Error("BlackHole 또는 Loopback 같은 컴퓨터 사운드 입력 장치를 선택해 주세요.");
    }
    if (dom.systemInputDeviceSelect.value === dom.inputDeviceSelect.value) {
      throw new Error("마이크 입력과 컴퓨터 입력은 서로 다른 장치여야 합니다.");
    }
    if (!await selectSafeOutputDeviceForSystemShare()) {
      throw new Error(getWindowsSystemShareOutputMessage());
    }
    assertSafeMacAudioRouting(true);

    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: getSystemInputConstraints(),
    });
    const track = stream.getAudioTracks()[0];
    if (!track) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("컴퓨터 사운드 입력 트랙을 가져오지 못했습니다.");
    }

    await attachSystemTrack(stream, track, "macOS 컴퓨터 사운드 입력을 공유 중입니다.", "device", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    setMessage(error.message || "컴퓨터 사운드를 공유하지 못했습니다.");
  } finally {
    updateControls();
  }
}

function getSystemInputConstraints() {
  const deviceId = dom.systemInputDeviceSelect.value;
  const constraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    ...getLegacyWebRtcProcessingConstraints(false, false),
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 16 },
    latency: { ideal: 0.01 },
    channelCount: { ideal: 2 },
    advanced: getAudioProcessingAdvancedConstraints(false, false),
  };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  return constraints;
}

async function attachSystemTrack(stream, track, message, captureKind = "device", { renegotiate = true, notify = true } = {}) {
  state.systemStream = stream;
  state.systemCaptureTrack = track;
  state.systemCaptureKind = captureKind;
  await enforceSystemAudioTrackConstraints(state.systemCaptureTrack);
  state.systemTrack = state.systemCaptureTrack;
  state.systemTrack.contentHint = "music";
  state.systemSharing = true;
  state.systemCaptureTrack.addEventListener("ended", () => {
    if (Date.now() < state.ignoreSystemEndedUntil) return;
    announceMediaIntent("soundOff"); // OS/브라우저가 직접 공유를 끊은 경우(우리 토글을 안 거침)라 여기서도 알려야 함
    stopSystemAudio();
  });
  startSystemShareMeter();
  await ensureSystemBleedSuppressor();
  rebuildLocalStream();

  for (const peer of state.peers.values()) {
    peer.senders.system = addLocalTrack(peer, state.systemTrack, "system");
    tuneSender(peer.senders.system, "system");
  }
  if (renegotiate) await renegotiatePeers();
  updateTrackStats();
  updateSetupStatus();
  if (notify) setMessage(message);
  if (captureKind === "program") scheduleProgramAudioSilenceWarning();
}

async function enforceSystemAudioTrackConstraints(track) {
  if (!track?.applyConstraints) return;
  await track.applyConstraints(getSystemAudioCaptureConstraints()).catch(() => {});
}

async function stopSystemAudio({ renegotiate = true, notify = true } = {}) {
  state.ignoreSystemEndedUntil = Date.now() + 1200;
  clearProgramAudioSilenceWarning();
  stopSystemShareMeter();
  await stopProgramAudioProcess();
  for (const track of state.systemStream?.getTracks() || []) track.stop();
  state.systemStream = null;
  state.systemCaptureTrack = null;
  state.systemTrack = null;
  state.systemCaptureKind = "";
  state.systemSharing = false;
  endAutoOutputOverride();
  rebuildLocalStream();

  for (const peer of state.peers.values()) {
    if (!peer.senders.system) continue;
    peer.pc.removeTrack(peer.senders.system);
    peer.senders.system = null;
    peer.localStreams.system = null;
  }
  if (renegotiate) await renegotiatePeers();
  updateTrackStats();
  updateControls();
  if (notify) setMessage("컴퓨터 사운드 공유를 껐습니다.");
}

async function stopProgramAudioProcess() {
  clearProgramAudioSilenceWarning();
  const process = state.programAudioProcess;
  state.programAudioProcess = null;
  if (!process) {
    await desktop.stopProgramAudioCapture?.().catch(() => {});
    return;
  }

  process.stopping = true;
  if (process.portListener) window.removeEventListener("message", process.portListener);
  process.unsubscribeData?.();
  process.unsubscribeStopped?.();
  if (process.node) {
    process.node.disconnect();
    process.node.port.close();
  }
  for (const node of process.nodes?.values?.() || []) {
    node.disconnect();
    node.port.close();
  }
  await desktop.stopProgramAudioCapture?.().catch(() => {});
  await process.context?.close?.().catch(() => {});
}

async function restartSystemAudio() {
  if (!state.currentRoom || !state.systemSharing) return;
  await stopSystemAudio();
  dom.systemAudioToggle.checked = true;
  await startSystemAudioShare();
}

// ===== 안드로이드 앱 =====
// android/ 의 WebView 앱. 페이지를 불러올 때마다 앱이 메인 프레임에 "accordAndroid" 메시지로 control 포트를 넘긴다.
// 페이지 → 앱: JSON 문자열 {type: "download"|"save"|"soundStart"|"soundStop"|"launcher"}
// 앱 → 페이지: {type: "sound", state: "started"(ports[0] = PCM 포트)|"denied"|"error"|"stopped", message}
// init 경로에서도 불리므로 상태는 var 로 둔다(TDZ 방지).
var androidControlPort = null;
var androidReplies = { sound: null, screen: null }; // soundStart·screenStart 응답을 기다리는 중이면 resolve 함수

function isAndroidApp() {
  return Boolean(window.AccordAndroid);
}

// 기기 지원 여부를 서버 로그(client-log)로 남긴다 — 사용자의 실제 기기에서 무엇이 되는지 확인용.
function logAndroidEnvironment() {
  const has = (name) => (typeof window[name] === "undefined" ? 0 : 1);
  logClientEvent("android-env", `native=${window.AccordAndroid.nativeFeatures?.() || "old"} gdm=${navigator.mediaDevices?.getDisplayMedia ? 1 : 0} mstg=${has("MediaStreamTrackGenerator")} vtg=${has("VideoTrackGenerator")} vf=${has("VideoFrame")} vdec=${has("VideoDecoder")} screen=${screen.width}x${screen.height} dpr=${devicePixelRatio}`);
  window.addEventListener("contextmenu", (event) => logClientEvent("android-contextmenu", `pointer=${event.pointerType || "-"}`), { once: true });
  document.addEventListener("visibilitychange", () => logClientEvent("android-visibility", document.visibilityState));
}

function sendAndroidControl(message) {
  if (androidControlPort) androidControlPort.postMessage(JSON.stringify(message));
  else if (isAndroidApp()) logClientEvent("android-control-dropped", message.type); // 페이지 로딩이 끝나기 전
}

// 앱이 보낸 메시지는 source 가 없다 — iframe 이 가짜 포트를 끼워 넣지 못하게 막는다.
window.addEventListener("message", (event) => {
  if (event.data !== "accordAndroid" || event.source || !event.ports?.[0]) return;
  androidControlPort?.close();
  androidControlPort = event.ports[0];
  androidControlPort.onmessage = handleAndroidControlMessage;
  // 포트는 페이지 로딩이 끝나야 온다. 그 전에 보낸 신호는 버려졌으니 지금 상태를 다시 알린다.
  // 지난 신호를 순서대로 다시 보내면 이미 다시 연 마이크에 '꺼짐'이 늦게 도착할 수 있어(앱이 통화 모드를 끔) 쓰지 않는다.
  if (state.currentRoom) sendAndroidControl({ type: "call", active: true });
  syncAndroidCallMode();
});

function handleAndroidControlMessage(event) {
  let message = null;
  try {
    message = JSON.parse(event.data);
  } catch {
    return;
  }
  const kind = message?.type;
  if (kind === "audioState") {
    logClientEvent("android-audio", message.text);
    return;
  }
  if (kind !== "sound" && kind !== "screen") return;
  const port = event.ports?.[0] || null;
  const reply = androidReplies[kind];
  if (reply) {
    androidReplies[kind] = null;
    reply({ ...message, port });
    return;
  }
  if (message.state === "started") {
    // 시간 초과·취소 뒤에 늦게 허용된 경우: 아무도 안 받으니 바로 끈다.
    port?.close();
    sendAndroidControl({ type: kind === "sound" ? "soundStop" : "screenStop" });
  } else if ((message.state === "stopped" || message.state === "error") && kind === "sound" && state.systemSharing) {
    // 알림·상태 표시줄에서 공유를 끈 경우(우리 토글을 안 거침)
    dom.systemAudioToggle.checked = false;
    announceMediaIntent("soundOff");
    stopSystemAudio();
  } else if ((message.state === "stopped" || message.state === "error") && kind === "screen" && state.screenSharing && state.screenSource === "screen") {
    announceMediaIntent("screenOff");
    stopScreenShare().catch(() => {});
  }
}

// 앱에 사운드·화면 캡처를 요청하고 데이터 포트(PCM / JPEG 프레임)를 받는다. 동의 창 응답을 최대 60초 기다린다.
function requestAndroidCapture(kind, message) {
  if (!androidControlPort) return Promise.reject(new Error("앱과 연결되지 않았습니다. 앱을 다시 열어 주세요."));
  if (androidReplies[kind]) return Promise.reject(new Error("이미 요청하는 중입니다."));
  const stopType = kind === "sound" ? "soundStop" : "screenStop";
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      androidReplies[kind] = null;
      sendAndroidControl({ type: stopType }); // 앱이 동의 창 대기 상태로 남지 않게
      reject(new Error("앱에서 응답이 없습니다."));
    }, 60000);
    androidReplies[kind] = (reply) => {
      window.clearTimeout(timer);
      if (reply.state === "started" && reply.port) resolve(reply.port);
      else reject(new Error(reply.message || "시작하지 못했습니다."));
    };
    sendAndroidControl(message);
  });
}

// 앱이 잡은 소리(48kHz 스테레오 float32, 20ms 마다 base64)를 프로그램별 공유와 같은 워클릿으로 재생해 트랙으로 만든다.
// state.programAudioProcess 를 같이 써서 끌 때는 stopSystemAudio → stopProgramAudioProcess 가 그대로 정리한다.
async function startAndroidSoundShare(options = {}) {
  let context = null;
  const roomId = state.currentRoom?.id || null; // 입장 중(join 전)이면 null
  try {
    dom.systemAudioToggle.disabled = true;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext || !window.AudioWorkletNode) throw new Error("AudioWorklet을 사용할 수 없습니다.");
    await stopProgramAudioProcess();
    context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
    await context.audioWorklet.addModule("program-audio-worklet.js");
    const node = new AudioWorkletNode(context, "voice-program-audio", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { channels: 2 },
    });
    const destination = context.createMediaStreamDestination();
    node.connect(destination);

    const pcmPort = await requestAndroidCapture("sound", { type: "soundStart" });
    // 포트를 워클릿(오디오 스레드)에 직결한다. 페이지 메인 스레드를 거치면 앱을 내렸거나 화면이 바쁠 때
    // 조각이 몰려 와 끊김·건너뜀이 생기고, 그 고르지 않은 송출을 받는 쪽 지터 버퍼가 늘였다 줄였다 한다.
    try {
      node.port.postMessage({ type: "port", port: pcmPort }, [pcmPort]);
      logClientEvent("sound-share-path", "android worklet-port");
    } catch {
      logClientEvent("sound-share-path", "android main-thread");
      pcmPort.onmessage = (event) => {
        const text = atob(event.data);
        const bytes = new Uint8Array(text.length);
        for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
        node.port.postMessage({ type: "pcm", pid: 0, data: bytes.buffer }, [bytes.buffer]);
      };
    }
    state.programAudioProcess = {
      context,
      destination,
      node,
      pids: [],
      stopping: false,
      unsubscribeData: () => {
        pcmPort.close();
        sendAndroidControl({ type: "soundStop" });
      },
    };
    context = null; // 이제 정리는 stopProgramAudioProcess 몫
    // 동의 창이 떠 있는 사이 방을 나갔거나 옮겼으면 공유를 시작하지 않는다(catch 에서 앱 캡처까지 정리).
    if ((state.currentRoom?.id || null) !== roomId) throw new Error("방을 나가 사운드 공유를 취소했습니다.");
    await state.programAudioProcess.context.resume().catch(() => {});
    await attachSystemTrack(destination.stream, destination.stream.getAudioTracks()[0], "사운드를 공유 중입니다.", "device", options);
  } catch (error) {
    dom.systemAudioToggle.checked = false;
    setMessage(error.message || "사운드를 공유하지 못했습니다.");
    await context?.close().catch(() => {});
    await stopProgramAudioProcess();
  } finally {
    updateControls();
  }
}

// 앱 화면 공유: WebView 에는 getDisplayMedia 가 없어 앱이 화면을 캡처해 JPEG 프레임으로 보낸다.
// 프레임 → ImageBitmap → VideoFrame → MediaStreamTrackGenerator 로 영상 트랙을 만든다(그리기 루프에 기대지 않아 앱을 내려도 돈다).
function getAndroidScreenConfig() {
  return { maxSide: state.screenResolution === "720" ? 1280 : 1920, fps: Math.min(30, Number(state.screenFps) || 15) };
}

async function getAndroidScreenStream() {
  stopAndroidScreenCapture();
  state.screenCaptureMethod = "android-native";
  const port = await requestAndroidCapture("screen", { type: "screenStart", ...getAndroidScreenConfig() });
  state.androidScreenPort = port;
  const track = createAndroidFrameTrack(port);
  logClientEvent("screen-capture-path", `android-native ${typeof MediaStreamTrackGenerator === "function" ? "generator" : "canvas"}`);
  return new MediaStream([track]);
}

function stopAndroidScreenCapture() {
  if (!state.androidScreenPort) return;
  state.androidScreenPort.close();
  state.androidScreenPort = null;
  sendAndroidControl({ type: "screenStop" });
}

function createAndroidFrameTrack(port) {
  const decode = (base64) => {
    const text = atob(base64);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
    return createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  };
  let draw;
  let track;
  if (typeof MediaStreamTrackGenerator === "function") {
    track = new MediaStreamTrackGenerator({ kind: "video" });
    const writer = track.writable.getWriter();
    draw = async (bitmap) => {
      const frame = new VideoFrame(bitmap, { timestamp: Math.round(performance.now() * 1000) });
      if (writer.desiredSize !== null && writer.desiredSize <= 0) frame.close(); // 인코더가 밀리면 버린다
      else await writer.write(frame); // 쓴 프레임은 트랙이 닫는다
    };
  } else {
    // 예전 WebView: 캔버스로 그려 captureStream. 앱을 내리면 멈출 수 있다.
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    track = canvas.captureStream(0).getVideoTracks()[0];
    draw = async (bitmap) => {
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      context.drawImage(bitmap, 0, 0);
      track.requestFrame?.();
    };
  }
  // 디코딩 중에 온 프레임은 최신 것 하나만 남긴다(밀리면 지연만 쌓인다).
  let busy = false;
  let latest = null;
  const pump = async (data) => {
    busy = true;
    try {
      const bitmap = await decode(data);
      try {
        await draw(bitmap);
      } finally {
        bitmap.close();
      }
    } catch {}
    busy = false;
    if (latest) {
      const next = latest;
      latest = null;
      pump(next);
    }
  };
  port.onmessage = (event) => {
    if (busy) latest = event.data;
    else pump(event.data);
  };
  return track;
}

// 앱에는 브라우저 다운로드가 없어서 a[download] 클릭을 앱으로 넘긴다. saveChatImage·downloadCanvasPng 의 a.click() 도
// 진짜 click 이벤트라 여기로 온다. blob URL 은 곧 revoke 되므로 fetch 는 핸들러 안에서 바로 시작한다.
if (isAndroidApp()) {
  window.addEventListener("click", (event) => {
    const anchor = event.target?.closest?.("a[download]");
    if (!anchor || event.defaultPrevented || !androidControlPort) return;
    const href = anchor.href;
    const name = anchor.getAttribute("download") || "";
    if (/^https?:/i.test(href)) {
      event.preventDefault();
      sendAndroidControl({ type: "download", url: href, name });
    } else if (/^(blob|data):/i.test(href)) {
      event.preventDefault();
      fetch(href)
        .then((response) => response.blob())
        .then((blob) => new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        }))
        .then((dataUrl) => sendAndroidControl({ type: "save", dataUrl, name }))
        .catch((error) => recordClientError("android-save-failed", getErrorText(error)));
    }
  });
}

async function toggleScreenShare() {
  if (state.screenSharing) {
    announceMediaIntent("screenOff");
    await stopScreenShare();
    return;
  }
  announceMediaIntent("screenOn");
  // 모니터는 화면 공유 설정의 "공유 대상"을 따른다(자동이면 지금 커서가 있는 모니터).
  await applyScreenDisplayTarget();
  await startScreenShare();
}

// 공유할 모니터를 main에 넘긴다(""=커서가 있는 모니터). getScreenSource와 getDisplayMedia 핸들러가 이 값을 쓴다.
function applyScreenDisplayTarget() {
  return desktop.setScreenCaptureConfig?.({ displayId: state.screenDisplayId, mode: "screen-share" })
    .catch((error) => recordClientError("screen-target-config-failed", getErrorDetail(error)));
}

// "공유 대상" 목록(모니터 + 프로그램 창)을 다시 채운다. 창은 수시로 바뀌므로 화면 공유 설정을 열 때마다 부른다.
async function refreshScreenTargets() {
  const select = dom.screenTargetSelect;
  if (!select || dom.screenTargetField.hidden) return;
  const [diag, windows = []] = await Promise.all([
    desktop.getScreenDiagnostics?.().catch(() => null),
    desktop.listScreenWindows?.().catch(() => []),
  ]);
  const monitors = document.createElement("optgroup");
  monitors.label = "모니터";
  (diag?.displays || []).forEach((d, i) => {
    const sf = d.scaleFactor || 1;
    const name = d.internal ? "노트북 화면" : `모니터 ${i + 1}`;
    monitors.append(new Option(`${name} · ${Math.round(d.bounds.width * sf)}×${Math.round(d.bounds.height * sf)}`, `display:${d.id}`));
  });
  const apps = document.createElement("optgroup");
  apps.label = "프로그램 창";
  for (const win of windows) apps.append(new Option(win.name, win.id));
  select.replaceChildren(new Option("자동 (커서가 있는 모니터)", ""), monitors, apps);
  select.value = state.screenWindow?.id || (state.screenDisplayId && `display:${state.screenDisplayId}`);
  // 고른 창이 닫혔거나 모니터가 빠졌으면 자동으로 되돌린다.
  if (select.selectedIndex < 0) {
    state.screenWindow = null;
    state.screenDisplayId = "";
    select.value = "";
  }
}

// ── 카메라 공유(웹캠 / OBS 가상카메라) ──
// 듀얼모니터를 한 화면으로 합쳐 캡처하는 건 화면 캡처 API가 지원하지 않으므로, 대신 카메라(가상카메라 포함)를
// 화면 공유 슬롯으로 내보낼 수 있게 한다. OBS 가상카메라를 켜면 카메라 목록에 잡혀 그대로 공유된다.
async function toggleCameraShare() {
  if (state.screenSharing && state.screenSource === "camera") {
    announceMediaIntent("screenOff");
    await stopScreenShare({ message: "카메라 공유를 껐습니다." });
    return;
  }
  announceMediaIntent("screenOn");
  await requestCameraShare();
}

async function requestCameraShare() {
  if (!state.currentRoom) { setMessage("방에 들어가면 카메라를 켤 수 있습니다."); return; }
  if (!isScreenShareSendSupported()) { setMessage("이 환경에서는 영상 송출을 지원하지 않습니다."); return; }
  let cams = [];
  try {
    let devices = await navigator.mediaDevices.enumerateDevices();
    cams = devices.filter((d) => d.kind === "videoinput");
    // 라벨은 카메라 권한이 있어야 채워지므로, 여러 대인데 라벨이 비어 있으면 한 번 열어 라벨을 확보한다.
    if (cams.length > 1 && cams.every((c) => !c.label)) {
      const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }).catch(() => null);
      if (probe) {
        probe.getTracks().forEach((t) => t.stop());
        devices = await navigator.mediaDevices.enumerateDevices();
        cams = devices.filter((d) => d.kind === "videoinput");
      }
    }
  } catch (error) {
    recordClientError("camera-list-failed", getErrorDetail(error));
  }
  if (cams.length > 1) { openCameraPicker(cams); return; }
  await startCameraShare(cams[0]?.deviceId || "");
}

let cameraPickerEl = null;
function closeCameraPicker() {
  if (cameraPickerEl) { cameraPickerEl.remove(); cameraPickerEl = null; }
  document.removeEventListener("keydown", onCameraPickerKey, true);
}
function onCameraPickerKey(e) { if (e.key === "Escape") { e.preventDefault(); closeCameraPicker(); } }
function openCameraPicker(cams) {
  closeCameraPicker();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop monitor-picker-backdrop";
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeCameraPicker(); });
  const panel = document.createElement("div");
  panel.className = "modal monitor-picker";
  panel.innerHTML = `
    <header class="modal-head"><h2>공유할 카메라 선택</h2><button class="ghost small" data-cam-close="1" type="button">닫기</button></header>
    <div class="modal-body">
      <p class="modal-hint">OBS 가상카메라를 켜면 이 목록에 나타나요.</p>
      <div class="camera-list" data-cam-list></div>
    </div>`;
  backdrop.append(panel);
  document.body.append(backdrop);
  cameraPickerEl = backdrop;
  panel.querySelector("[data-cam-close]").addEventListener("click", closeCameraPicker);
  const list = panel.querySelector("[data-cam-list]");
  cams.forEach((cam, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "camera-option";
    btn.textContent = cam.label || `카메라 ${i + 1}`;
    btn.addEventListener("click", () => { closeCameraPicker(); startCameraShare(cam.deviceId || ""); });
    list.append(btn);
  });
  document.addEventListener("keydown", onCameraPickerKey, true);
}

async function startCameraShare(deviceId) {
  if (!state.currentRoom) return;
  // 화면 공유와 같은 송출 슬롯을 쓰므로, 화면 공유 중이면 먼저 끈다(동시 1개).
  if (state.screenSharing) await stopScreenShare({ renegotiate: false, message: "" });
  let stream = null;
  try {
    if (dom.cameraShareButton) dom.cameraShareButton.disabled = true;
    const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("카메라 영상 트랙을 가져오지 못했습니다.");
    state.screenStream = stream;
    state.screenTrack = track;
    state.screenSharing = true;
    state.screenSource = "camera";
    state.selectedScreenPeerId = state.screenPreviewEnabled ? "local" : "";
    track.contentHint = "motion";
    track.addEventListener("ended", () => {
      if (Date.now() < state.ignoreScreenEndedUntil) return;
      announceMediaIntent("screenOff");
      stopScreenShare().catch(() => {});
    });
    rebuildLocalStream();
    for (const peer of state.peers.values()) {
      peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
      tuneSender(peer.senders.screen, "screen");
    }
    await renegotiatePeers();
    renderParticipants();
    renderScreenStage();
    setMessage("카메라를 공유 중입니다.");
  } catch (error) {
    cleanupStream(stream);
    state.screenSharing = false;
    state.screenStream = null;
    state.screenTrack = null;
    state.screenSource = "screen";
    setMessage(error.message || "카메라를 켜지 못했습니다.");
  } finally {
    updateControls();
  }
}

async function startScreenShare() {
  if (state.screenSharing) return;
  if (!state.currentRoom) {
    setMessage("방에 들어가면 화면 공유를 켤 수 있습니다.");
    return;
  }
  if (!isScreenShareSendSupported()) {
    setMessage("이 환경에서는 화면 공유 송출을 지원하지 않습니다.");
    updateControls();
    return;
  }

  let stream = null;
  const roomId = state.currentRoom.id;
  try {
    dom.screenShareButton.disabled = true;
    stream = await getScreenShareStream();
    // 앱은 허용 창을 기다리는 동안 방을 나갈 수 있다 — 그 사이 방이 바뀌었으면 붙이지 않는다.
    if (isAndroidApp() && state.currentRoom?.id !== roomId) throw new Error("방이 바뀌어 화면 공유를 취소했습니다.");
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("화면 영상 트랙을 가져오지 못했습니다.");
    assertFullScreenShareTrack(track);
    await applyScreenShareTrackConstraints(track);

    state.screenStream = stream;
    state.screenTrack = track;
    state.screenSharing = true;
    state.selectedScreenPeerId = state.screenPreviewEnabled ? "local" : "";
    track.contentHint = Number(state.screenFps || 30) >= 60 ? "motion" : "detail";
    track.addEventListener("ended", () => {
      if (Date.now() < state.ignoreScreenEndedUntil) return;
      announceMediaIntent("screenOff");
      stopScreenShare().catch(() => {});
    });
    startScreenCaptureProbe(track);
    rebuildLocalStream();
    await setDesktopScreenShareActive(true);
    state.screenStats.capture = getScreenCaptureStatsText();
    updateScreenStatsLabel();
    await logScreenDesktopDiagnostics();
    logScreenShareSetup("screen-share-setup");

    for (const peer of state.peers.values()) {
      peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
      tuneSender(peer.senders.screen, "screen");
    }
    await renegotiatePeers();
    renderParticipants();
    renderScreenStage();
    logScreenShareStats("screen-share-start");
    scheduleScreenShareStatsLog("screen-share-5s");
    const target = state.screenWindow ? `'${state.screenWindow.name}' 창` : "전체 화면";
    setMessage(Number(state.screenFps || 30) >= 60
      ? `${target} 공유를 시작했습니다. 60fps는 PC 상태에 따라 불안정할 수 있습니다.`
      : `${target} 공유를 시작했습니다. 소리는 컴퓨터 사운드 공유를 따로 사용합니다.`);
  } catch (error) {
    cleanupStream(stream);
    stopScreenCaptureProbe();
    stopAndroidScreenCapture();
    state.screenSharing = false;
    state.screenStream = null;
    state.screenTrack = null;
    await setDesktopScreenShareActive(false);
    updateScreenStatsLabel();
    setMessage(error.message || "화면 공유를 시작하지 못했습니다.");
  } finally {
    updateControls();
  }
}

async function stopScreenShare({ renegotiate = true, message = "화면 공유를 껐습니다." } = {}) {
  if (!state.screenSharing && !state.screenTrack && !state.screenStream) return;
  cleanupLocalScreenShare();

  for (const peer of state.peers.values()) {
    if (!peer.senders.screen) continue;
    peer.pc.removeTrack(peer.senders.screen);
    peer.senders.screen = null;
    peer.localStreams.screen = null;
  }
  if (renegotiate) await renegotiatePeers();
  renderParticipants();
  renderScreenStage();
  updateControls();
  setMessage(message);
}

async function restartScreenShare() {
  // 카메라 공유 중에 해상도·fps를 바꿔도 화면 캡처로 갈아타지 않는다.
  if (!state.currentRoom || !state.screenSharing || state.screenSource !== "screen") return;
  // 앱은 캡처를 새로 열면 허용 창이 다시 뜨므로, 크기·fps만 바꾼다.
  if (isAndroidApp()) {
    sendAndroidControl({ type: "screenConfig", ...getAndroidScreenConfig() });
    for (const peer of state.peers.values()) if (peer.senders.screen) tuneSender(peer.senders.screen, "screen"); // 새 fps·비트레이트
    return;
  }
  let stream = null;
  const oldStream = state.screenStream;
  const oldTrack = state.screenTrack;
  // 네이티브 캡처는 새 캡처를 열기 전에 이전 helper를 끄므로, 실패하면 옛 트랙으로 되돌려도 멈춘 화면만 남는다.
  const wasNative = Boolean(state.nativeScreenCapture);
  try {
    dom.screenShareButton.disabled = true;
    stream = await getScreenShareStream();
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("화면 영상 트랙을 가져오지 못했습니다.");
    assertFullScreenShareTrack(track);
    await applyScreenShareTrackConstraints(track);
    track.contentHint = Number(state.screenFps || 30) >= 60 ? "motion" : "detail";
    track.addEventListener("ended", () => {
      if (Date.now() < state.ignoreScreenEndedUntil) return;
      stopScreenShare().catch(() => {});
    });

    state.ignoreScreenEndedUntil = Date.now() + 1200;
    state.screenSoftwareEncodeStrikes = 0; // 해상도·fps가 바뀌면 인코더를 다시 고르므로 다시 확인한다
    state.screenStream = stream;
    state.screenTrack = track;
    state.screenSharing = true;
    state.selectedScreenPeerId = state.screenPreviewEnabled ? "local" : "";
    startScreenCaptureProbe(track);
    rebuildLocalStream();

    let needsOffer = false;
    for (const peer of state.peers.values()) {
      if (!peer.senders.screen || !peer.localStreams.screen) {
        if (peer.senders.screen) peer.pc.removeTrack(peer.senders.screen);
        peer.senders.screen = addLocalTrack(peer, state.screenTrack, "screen");
        needsOffer = true;
      } else {
        await peer.senders.screen.replaceTrack(state.screenTrack);
        sendTrackInfo(peer, peer.localStreams.screen.id, "screen");
      }
      tuneSender(peer.senders.screen, "screen");
    }
    if (needsOffer) await renegotiatePeers();

    cleanupStream(oldStream);
    if (oldTrack && oldStream?.getTracks?.().includes(oldTrack) === false) oldTrack.stop();
    await logScreenDesktopDiagnostics();
    logScreenShareSetup("screen-share-restart-setup");
    updateTrackStats();
    renderParticipants();
    renderScreenStage();
    logScreenShareStats("screen-share-restart");
    scheduleScreenShareStatsLog("screen-share-restart-5s");
    setMessage("화면 공유 설정을 적용했습니다. 오디오 설정은 변경하지 않았습니다.");
  } catch (error) {
    cleanupStream(stream);
    stopNativeScreenCapture(); // 새로 띄운 helper가 있으면 같이 끈다
    if (wasNative) {
      recordClientError("screen-restart-failed", getErrorText(error));
      await stopScreenShare({ message: error.message || "화면 공유 설정을 바꾸지 못해 공유를 껐습니다." });
      return;
    }
    if (state.screenTrack !== oldTrack) {
      state.screenStream = oldStream;
      state.screenTrack = oldTrack;
      state.screenSharing = Boolean(oldTrack && oldTrack.readyState === "live");
      stopScreenCaptureProbe();
      if (oldTrack?.readyState === "live") startScreenCaptureProbe(oldTrack);
    }
    recordClientError("screen-restart-failed", getErrorText(error));
    setMessage(error.message || "화면 공유 설정을 바꾸지 못했습니다.");
  } finally {
    updateControls();
  }
}

function cleanupLocalScreenShare() {
  const tracks = state.screenStream?.getTracks?.() || [];
  const screenTrack = state.screenTrack;
  state.ignoreScreenEndedUntil = Date.now() + 1200;
  state.screenStream = null;
  state.screenTrack = null;
  state.screenSharing = false;
  state.screenSource = "screen";
  state.screenStats.capture = "";
  state.screenStats.sender = "";
  state.screenStats.receiver = "";
  state.screenStats.bottleneck = "";
  state.screenCaptureMethod = "";
  state.screenCaptureSource = null;
  state.screenCaptureRequested = null;
  state.lastScreenStatsLogAt = 0;
  state.screenLowFpsWarned = false;
  state.screenSoftwareEncodeStrikes = 0;
  if (state.selectedScreenPeerId === "local") state.selectedScreenPeerId = "";
  stopScreenCaptureProbe();
  stopNativeScreenCapture();
  stopAndroidScreenCapture();
  rebuildLocalStream();
  setDesktopScreenShareActive(false).catch(() => {});
  for (const track of tracks) track.stop();
  if (screenTrack && !tracks.includes(screenTrack)) {
    screenTrack.stop();
  }
  updateScreenStatsLabel();
}

function getScreenShareVideoConstraints() {
  const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  // 크기는 여기서 요청하지 않는다: 모니터 크기로 받은 뒤 applyScreenShareTrackConstraints가 필요할 때만 줄인다.
  return { frameRate: { ideal: fps, max: fps }, displaySurface: "monitor" };
}

async function getScreenShareStream() {
  state.screenCaptureMethod = "";
  state.screenCaptureSource = null;
  state.screenCaptureRequested = null;
  state.screenDesktopDiagnostics = null;
  stopNativeScreenCapture(); // 재시작이면 이전 helper부터 끈다(레거시 방식으로 바꿔도 뒤에 남지 않게)
  if (isAndroidApp()) return getAndroidScreenStream();

  // 네이티브 캡처(모니터·창 모두)가 자동의 첫 선택이다. 실패하면 자동일 때만 아래 레거시 경로로 넘어간다.
  if ((state.screenCaptureMode === "auto" || state.screenCaptureMode === "native") && isNativeScreenCaptureSupported()) {
    try {
      return await getNativeScreenShareStream();
    } catch (error) {
      recordClientError("screen-native-capture-failed", getErrorDetail(error));
      if (state.screenCaptureMode === "native") throw error;
    }
  }

  // 창 공유는 그 창 id로 직접 캡처한다. 실패해도 모니터 전체로 넘어가지 않는다(고른 창 밖의 화면이 새지 않게).
  if (state.screenWindow) {
    state.screenCaptureMethod = "electron-window";
    logClientEvent("screen-capture-path", `electron-window ${state.screenWindow.name}`);
    return getElectronDesktopScreenShareStream(state.screenWindow);
  }

  if ((state.screenCaptureMode === "auto" || state.screenCaptureMode === "handler") && isElectronDisplayMediaHandlerSupported()) {
    try {
      return await getElectronDisplayMediaHandlerScreenShareStream();
    } catch (error) {
      recordClientError("screen-handler-capture-failed", getErrorDetail(error));
      if (state.screenCaptureMode === "handler") throw error;
    }
  }

  if (state.screenCaptureMode === "electron" && isElectronDesktopScreenCaptureSupported()) {
    try {
      const stream = await getElectronDesktopScreenShareStream();
      state.screenCaptureMethod = "electron-desktopCapturer-getUserMedia";
      logClientEvent("screen-capture-path", "electron-desktopCapturer-getUserMedia");
      return stream;
    } catch (error) {
      recordClientError("screen-electron-capture-failed", getErrorDetail(error));
      if (state.screenCaptureMode === "electron") throw error;
    }
  }

  logClientEvent("screen-capture-path", "getDisplayMedia");
  const constraints = getScreenShareVideoConstraints();
  state.screenCaptureMethod = "getDisplayMedia";
  state.screenCaptureRequested = { video: constraints, audio: false };
  return navigator.mediaDevices.getDisplayMedia({
    video: constraints,
    audio: false,
  });
}

function isElectronDesktopScreenCaptureSupported() {
  return desktop.isDesktop && desktop.platform === "win32" && typeof desktop.getScreenSource === "function";
}

function isElectronDisplayMediaHandlerSupported() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    typeof desktop.getScreenSource === "function" &&
    typeof desktop.setScreenCaptureConfig === "function";
}

async function getElectronDisplayMediaHandlerScreenShareStream() {
  const source = await desktop.getScreenSource();
  rememberScreenCaptureSource(source);
  await desktop.setScreenCaptureConfig({
    mode: "screen-share",
    displayId: source.source?.displayId || "",
  });
  const constraints = getScreenTestDisplayMediaConstraints();
  state.screenCaptureMethod = "electron-display-media-handler";
  state.screenCaptureRequested = { audio: false, video: constraints };
  logClientEvent("screen-capture-path", "electron-display-media-handler");
  logClientEvent("screen-capture-source", getScreenCaptureSourceText());
  return navigator.mediaDevices.getDisplayMedia({
    audio: false,
    video: constraints,
  });
}

async function getElectronDesktopScreenShareStream(win = null) {
  // 창 공유면 캡처·로그의 id/name을 그 창으로 덮는다(디스플레이 진단 정보는 모니터 것 유지).
  const source = { ...(await desktop.getScreenSource()), ...win };
  rememberScreenCaptureSource(source);
  const constraints = getElectronScreenCaptureConstraints(source.id);
  state.screenCaptureRequested = { audio: false, video: constraints };
  logClientEvent("screen-capture-source", getScreenCaptureSourceText());
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: constraints,
  });
}

function isNativeScreenCaptureSupported() {
  return desktop.platform === "win32" && typeof desktop.startNativeScreenCapture === "function";
}

// 네이티브 캡처(Windows): helper가 WGC로 캡처하고 GPU에서 크기 조절·NV12 변환까지 끝낸 프레임을 preload가 VideoFrame으로 넘겨준다.
// Chromium 캡처기는 CPU 한 코어의 50%를 넘지 않게 스스로 fps를 깎아서(4K≈30fps) 그 앞단을 통째로 바꾼다. 송출(WebRTC)은 그대로다.
async function getNativeScreenShareStream() {
  const generator = new MediaStreamTrackGenerator({ kind: "video" });
  const writer = generator.writable.getWriter();
  let started = null;
  const firstFrame = new Promise((resolve, reject) => {
    started = { resolve, reject };
  });
  // WGC는 화면이 바뀔 때만 프레임을 준다. 정지 화면이면 새로 들어온 시청자·키프레임 요청에 줄 프레임이 없으니
  // 1초 넘게 조용하면 마지막 프레임을 새 타임스탬프로 다시 넣는다(디스코드의 stale frame repaint와 같은 역할).
  let lastFrame = null;
  let lastFrameAt = 0;
  const repeatTimer = setInterval(() => {
    if (state.nativeScreenCapture !== onMessage) {
      clearInterval(repeatTimer);
      lastFrame?.close();
      lastFrame = null;
      return;
    }
    if (!lastFrame || performance.now() - lastFrameAt < 1000 || writer.desiredSize <= 0) return;
    const repeated = new VideoFrame(lastFrame, { timestamp: lastFrame.timestamp + Math.round((performance.now() - lastFrameAt) * 1000) });
    writer.write(repeated).catch(() => repeated.close());
  }, 1000);
  const onMessage = (event) => {
    if (event.source !== window) return;
    const frame = event.data?.accordNativeScreenFrame;
    if (frame) {
      lastFrame?.close();
      lastFrame = frame.clone();
      lastFrameAt = performance.now();
      // 인코더 쪽이 밀려 있으면 쌓지 않고 버린다. 버린 프레임은 직접 닫아야 메모리가 새지 않는다.
      if (writer.desiredSize > 0) writer.write(frame).catch(() => frame.close());
      else frame.close();
      started.resolve();
      return;
    }
    const error = event.data?.accordNativeScreenStopped;
    if (typeof error !== "string") return;
    started.reject(new Error(error));
    recordClientError("screen-native-helper-stopped", error);
    if (state.screenTrack === generator) stopScreenShare({ message: `${error} 화면 공유를 껐습니다.` }).catch(() => {});
  };
  state.nativeScreenCapture = onMessage;
  window.addEventListener("message", onMessage);
  try {
    await desktop.startNativeScreenCapture({
      windowId: state.screenWindow?.id || "",
      fps: Math.max(15, Math.min(60, Number(state.screenFps || 30))),
      ...getScreenShareTargetSize(),
    });
    // 첫 프레임이 와야 성공으로 본다 — 시작하자마자 helper가 죽으면 여기서 실패해 자동 모드가 레거시로 넘어간다.
    await Promise.race([firstFrame, wait(5000).then(() => {
      throw new Error("화면 캡처 helper가 화면을 보내지 않습니다.");
    })]);
  } catch (error) {
    stopNativeScreenCapture();
    generator.stop();
    throw error;
  }
  state.screenCaptureMethod = "native-wgc";
  state.screenCaptureSource = {
    id: state.screenWindow?.id || `display:${state.screenDisplayId || "cursor"}`,
    name: state.screenWindow?.name || "모니터",
    detail: null,
  };
  logClientEvent("screen-capture-path", "native-wgc");
  return new MediaStream([generator]);
}

function stopNativeScreenCapture() {
  if (!state.nativeScreenCapture) return;
  window.removeEventListener("message", state.nativeScreenCapture);
  state.nativeScreenCapture = null;
  desktop.stopNativeScreenCapture?.();
}

function rememberScreenCaptureSource(source) {
  state.screenCaptureSource = {
    id: source.id,
    name: source.name,
    detail: source.source || null,
  };
  state.screenDesktopDiagnostics = source.diagnostics || null;
}

function getScreenTestDisplayMediaConstraints() {
  const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  const constraints = {
    frameRate: { ideal: fps, max: fps },
    displaySurface: "monitor",
  };
  const size = getScreenShareTargetSize() || getScreenCapturePhysicalSize();
  if (size) {
    constraints.width = { ideal: size.width };
    constraints.height = { ideal: size.height };
  }
  return constraints;
}

function getScreenCapturePhysicalSize() {
  const display = state.screenCaptureSource?.detail?.display || getPrimaryDisplayDiagnostics();
  if (display?.physicalEstimate?.width && display?.physicalEstimate?.height) {
    return {
      width: display.physicalEstimate.width,
      height: display.physicalEstimate.height,
    };
  }
  if (display?.size?.width && display?.size?.height && display.scaleFactor) {
    return {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    };
  }
  return null;
}

function getElectronScreenCaptureConstraints(sourceId) {
  const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
  const mandatory = {
    chromeMediaSource: "desktop",
    chromeMediaSourceId: sourceId,
    minFrameRate: Math.min(15, fps),
    maxFrameRate: fps,
  };
  const size = getScreenShareTargetSize();
  if (size) {
    mandatory.maxWidth = size.width;
    mandatory.maxHeight = size.height;
  }
  return { mandatory };
}

function getScreenShareTargetSize() {
  if (state.screenResolution === "720") return { width: 1280, height: 720 };
  if (state.screenResolution === "1080") return { width: 1920, height: 1080 };
  if (state.screenResolution === "1440") return { width: 2560, height: 1440 };
  if (state.screenResolution === "2160") return { width: 3840, height: 2160 };
  return null;
}

async function applyScreenShareTrackConstraints(track) {
  // 네이티브 캡처는 helper가 이미 설정 크기·fps로 맞춰 보내므로 트랙 제약을 걸지 않는다.
  if (!track?.applyConstraints || state.screenCaptureMethod === "native-wgc" || state.screenCaptureMethod === "android-native") return;
  const constraints = { frameRate: getScreenShareVideoConstraints().frameRate };
  // 설정 해상도가 지금 잡힌 화면보다 작을 때만 줄인다. 크거나 같으면(맥 1496x967에 1080p·4K 등) 모니터 크기 그대로 둔다 —
  // 더 크게 요청하면 맥에서 374x240처럼 오히려 작아졌다.
  const size = getScreenShareTargetSize();
  const { width = 0, height = 0 } = track.getSettings?.() || {};
  if (size && size.width < width && size.height < height) {
    constraints.width = { ideal: size.width };
    constraints.height = { ideal: size.height };
  }
  await track.applyConstraints(constraints).catch((error) => {
    logClientEvent("screen-constraints-error", error.message || String(error));
  });
}

function assertFullScreenShareTrack(track) {
  const surface = track.getSettings?.().displaySurface;
  if (!surface || surface === "monitor" || state.screenWindow) return;
  track.stop();
  throw new Error("전체 화면 공유만 지원합니다. 창 공유는 사용할 수 없습니다.");
}

function startScreenCaptureProbe(track) {
  stopScreenCaptureProbe();
  state.screenCaptureProbe = { stop: null, fps: 0, method: "", frames: 0, enabled: state.screenProbeEnabled, sampling: false };
  if (!state.screenProbeEnabled) {
    state.screenCaptureProbe.method = "disabled";
    logClientEvent("screen-capture-probe", getScreenProbeDebugText());
    return;
  }
  if (!track || track.readyState !== "live") return;

  if (typeof window.MediaStreamTrackProcessor !== "function") {
    state.screenCaptureProbe.method = "unsupported";
    logClientEvent("screen-capture-probe", "MediaStreamTrackProcessor unsupported");
    return;
  }

  let stopped = false;
  let sampleTimer = 0;
  let currentReader = null;
  let currentProbeTrack = null;
  state.screenCaptureProbe = {
    fps: 0,
    method: "track-processor-sampled",
    frames: 0,
    enabled: true,
    sampling: false,
    stop: () => {
      stopped = true;
      if (sampleTimer) window.clearInterval(sampleTimer);
      currentReader?.cancel?.().catch(() => {});
      currentProbeTrack?.stop?.();
    },
  };

  const runSample = async () => {
    if (stopped || state.screenCaptureProbe.sampling || track.readyState !== "live") return;
    state.screenCaptureProbe.sampling = true;
    const probeTrack = track.clone();
    currentProbeTrack = probeTrack;
    let reader = null;
    try {
      const processor = new window.MediaStreamTrackProcessor({ track: probeTrack });
      reader = processor.readable.getReader();
      currentReader = reader;
      const startAt = performance.now();
      const stopAt = startAt + 1600;
      let frames = 0;
      while (!stopped && performance.now() < stopAt) {
        const result = await reader.read();
        if (result.done) break;
        frames += 1;
        state.screenCaptureProbe.frames += 1;
        result.value?.close?.();
      }
      const elapsed = performance.now() - startAt;
      if (elapsed > 0 && frames > 0) state.screenCaptureProbe.fps = (frames * 1000) / elapsed;
    } catch (error) {
      if (!stopped) recordClientError("screen-capture-probe-read-failed", getErrorText(error));
    } finally {
      reader?.cancel?.().catch(() => {});
      probeTrack.stop();
      if (currentReader === reader) currentReader = null;
      if (currentProbeTrack === probeTrack) currentProbeTrack = null;
      state.screenCaptureProbe.sampling = false;
    }
  };

  runSample();
  sampleTimer = window.setInterval(runSample, 10000);
  logClientEvent("screen-capture-probe", getScreenProbeDebugText());
}

function stopScreenCaptureProbe() {
  state.screenCaptureProbe?.stop?.();
  state.screenCaptureProbe = { stop: null, fps: 0, method: "", frames: 0, enabled: state.screenProbeEnabled, sampling: false };
}

async function logScreenDesktopDiagnostics() {
  if (!desktop.isDesktop || typeof desktop.getScreenDiagnostics !== "function") return;
  try {
    state.screenDesktopDiagnostics = state.screenDesktopDiagnostics || await desktop.getScreenDiagnostics();
    logClientEvent("screen-desktop-diagnostics", getScreenDesktopDiagnosticsText());
  } catch (error) {
    recordClientError("screen-diagnostics-failed", getErrorText(error));
  }
}

function logScreenShareSetup(event) {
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
    `actual=${getScreenSettingsDebugText()}`,
    getScreenCaptureSizeComparisonText(),
    `contentHint=${state.screenTrack?.contentHint || "-"}`,
    `devicePixelRatio=${window.devicePixelRatio || 1}`,
  ].filter(Boolean).join(" / "));
}

function getScreenPreviewDebugText() {
  return `localPreview=${state.screenPreviewEnabled ? "on" : "off"} viewer=${dom.screenViewer?.srcObject ? "attached" : "detached"} stage=${dom.screenStage?.hidden ? "hidden" : "visible"}`;
}

function getScreenProbeDebugText() {
  const probe = state.screenCaptureProbe || {};
  if (!state.screenProbeEnabled || probe.method === "disabled") {
    return "captureProbe=off method=disabled sampling=0 fps=not measured";
  }
  const fpsText = Number(probe.fps || 0) > 0 ? Number(probe.fps || 0).toFixed(1) : "not measured";
  return `captureProbe=on method=${probe.method || "-"} sampling=${probe.sampling ? "1" : "0"} fps=${fpsText}`;
}

function getScreenCaptureSourceText() {
  if (!state.screenCaptureSource) return "source=-";
  const detail = state.screenCaptureSource.detail || {};
  const thumbnail = detail.thumbnailSize ? `${detail.thumbnailSize.width}x${detail.thumbnailSize.height}` : "";
  const display = detail.display;
  const logical = display?.size ? `${display.size.width}x${display.size.height}` : "";
  const physical = display?.physicalEstimate ? `${display.physicalEstimate.width}x${display.physicalEstimate.height}` : "";
  return [
    `source=${state.screenCaptureSource.name || "-"}`,
    `id=${state.screenCaptureSource.id || "-"}`,
    detail.displayId ? `displayId=${detail.displayId}` : "",
    thumbnail ? `thumbnail=${thumbnail}` : "",
    logical ? `displayLogical=${logical}` : "",
    physical ? `displayPhysicalEstimate=${physical}` : "",
    display?.scaleFactor ? `displayScaleFactor=${display.scaleFactor}` : "",
  ].filter(Boolean).join(" ");
}

function getScreenSettingsDebugText() {
  const settings = state.screenTrack?.getSettings?.() || {};
  return formatCompactJson(settings);
}

function getScreenCaptureSizeComparisonText() {
  const settings = state.screenTrack?.getSettings?.() || {};
  const width = Number(settings.width || 0);
  const height = Number(settings.height || 0);
  const display = state.screenCaptureSource?.detail?.display || getPrimaryDisplayDiagnostics();
  const logical = display?.size;
  const physical = display?.physicalEstimate;
  const parts = [];
  if (width && height) parts.push(`trackSize=${width}x${height}`);
  if (logical?.width && logical?.height) parts.push(`displayLogical=${logical.width}x${logical.height}`);
  if (physical?.width && physical?.height) {
    parts.push(`displayPhysicalEstimate=${physical.width}x${physical.height}`);
    if (width && height) {
      parts.push(`trackVsPhysical=${(width / physical.width).toFixed(2)}x${(height / physical.height).toFixed(2)}`);
    }
  }
  if (display?.scaleFactor) parts.push(`displayScaleFactor=${display.scaleFactor}`);
  return parts.join(" ");
}

function getPrimaryDisplayDiagnostics() {
  const displays = state.screenDesktopDiagnostics?.displays || [];
  return displays[0] || null;
}

function getScreenDesktopDiagnosticsText() {
  const diagnostics = state.screenDesktopDiagnostics || {};
  const switches = (diagnostics.switches || [])
    .map((item) => `${item.name}:${item.enabled ? "1" : "0"}${item.value ? `=${item.value}` : ""}`)
    .join(",");
  const displays = (diagnostics.displays || [])
    .map((display) => {
      const size = display.size ? `${display.size.width}x${display.size.height}` : "";
      const physical = display.physicalEstimate ? `${display.physicalEstimate.width}x${display.physicalEstimate.height}` : "";
      const bounds = display.bounds ? `${display.bounds.width}x${display.bounds.height}@${display.bounds.x},${display.bounds.y}` : "";
      const workArea = display.workArea ? `${display.workArea.width}x${display.workArea.height}@${display.workArea.x},${display.workArea.y}` : "";
      return [
        `id=${display.id}`,
        display.label ? `label=${display.label}` : "",
        size ? `size=${size}` : "",
        physical ? `physicalEstimate=${physical}` : "",
        bounds ? `bounds=${bounds}` : "",
        workArea ? `workArea=${workArea}` : "",
        `scaleFactor=${display.scaleFactor}`,
        `rotation=${display.rotation}`,
        `colorDepth=${display.colorDepth}`,
        `depthPerComponent=${display.depthPerComponent}`,
        `internal=${display.internal ? "1" : "0"}`,
      ].filter(Boolean).join(" ");
    })
    .join(" | ");
  return [
    `platform=${diagnostics.platform || desktop.platform || "-"}`,
    `electron=${desktop.electronVersion || diagnostics.electronVersion || "-"}`,
    `hardwareAcceleration=${diagnostics.hardwareAcceleration === false ? "off" : "on"}`,
    diagnostics.windowsGpuMode ? `windowsGpuMode=${diagnostics.windowsGpuMode}` : "",
    diagnostics.effectiveWindowsGpuMode ? `effectiveGpuMode=${diagnostics.effectiveWindowsGpuMode}` : "",
    `devicePixelRatio=${window.devicePixelRatio || 1}`,
    `switches=${switches || "-"}`,
    `displays=${displays || "-"}`,
    `gpuSummary=${formatCompactJson(diagnostics.gpuSummary)}`,
    `gpuFeatureStatus=${formatCompactJson(diagnostics.gpuFeatureStatus, 500)}`,
    `gpuInfo=${formatCompactJson(diagnostics.gpuInfo, 500)}`,
    diagnostics.gpuInfoError ? `gpuInfoError=${diagnostics.gpuInfoError}` : "",
  ].filter(Boolean).join(" / ");
}

function summarizeSenderParameters(params) {
  const encoding = params?.encodings?.[0] || {};
  return [
    `maxBitrate=${encoding.maxBitrate ?? "-"}`,
    `maxFramerate=${encoding.maxFramerate ?? "-"}`,
    `scaleResolutionDownBy=${encoding.scaleResolutionDownBy ?? "-"}`,
    `priority=${encoding.priority || "-"}`,
    `networkPriority=${encoding.networkPriority || "-"}`,
    `degradationPreference=${params?.degradationPreference || "-"}`,
  ].join(",");
}

function formatCompactJson(value, limit = 900) {
  if (value === null || value === undefined || value === "") return "-";
  try {
    const text = JSON.stringify(value);
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
  } catch {
    return String(value);
  }
}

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

function tuneSender(sender, role) {
  if (!sender?.setParameters) return;
  const params = sender.getParameters();
  params.encodings = params.encodings?.length ? params.encodings : [{}];
  const encoding = params.encodings[0];
  const high = dom.highQualityToggle.checked;
  const before = role === "screen" ? summarizeSenderParameters(params) : "";
  if (role === "screen") {
    const fps = Math.max(15, Math.min(60, Number(state.screenFps || 30)));
    encoding.maxBitrate = getScreenShareBitrate();
    encoding.maxFramerate = fps;
    encoding.scaleResolutionDownBy = 1;
    // 오디오보다 낮은 우선순위: 화면공유 비디오가 대역폭을 다 차지해
    // 통화/컴퓨터 사운드가 밀리는 것을 막는다.
    encoding.priority = "medium";
    encoding.networkPriority = "medium";
    params.degradationPreference = "maintain-framerate";
  } else {
    encoding.maxBitrate = role === "system" ? high ? 510000 : 320000 : high ? 192000 : 96000;
    encoding.priority = "high";
    encoding.networkPriority = "high";
    delete encoding.maxFramerate;
    delete encoding.scaleResolutionDownBy;
    delete params.degradationPreference;
  }
  sender.setParameters(params)
    .then(() => {
      if (role === "screen") {
        logClientEvent("screen-sender-parameters", `before=${before} after=${summarizeSenderParameters(sender.getParameters())}`);
      }
    })
    .catch((error) => {
      if (role === "screen") recordClientError("screen-set-parameters-failed", `${getErrorText(error)} before=${before}`);
    });
}

function getScreenShareBitrate() {
  // 설정값이 아니라 실제 캡처 크기로 정한다 — 4K로 설정해도 캡처가 1080p면 1080p 상한을 쓴다.
  // 16:9가 아니면 한 변만 기준에 닿으므로(1920x1200→1728x1080 등) 가로·세로 중 하나만 넘어도 그 등급으로 본다.
  const fps = Number(state.screenFps || 30);
  const settings = state.screenTrack?.getSettings?.() || {};
  const width = Number(settings.width || 1920);
  const height = Number(settings.height || 1080);
  const atLeast = (w, h) => width >= w || height >= h;
  if (atLeast(3840, 2160)) return fps >= 60 ? 34000000 : 22000000;
  if (atLeast(2560, 1440)) return fps >= 60 ? 18000000 : 11000000;
  if (atLeast(1920, 1080)) return fps >= 60 ? 9000000 : 6000000;
  return fps >= 60 ? 4500000 : 2800000;
}

function tuneOpus(sdp) {
  const opusPayload = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i)?.[1];
  if (!opusPayload) return sdp;

  const bitrate = dom.highQualityToggle.checked ? 510000 : 256000;
  const ptime = dom.lowLatencyToggle.checked ? 10 : 20;
  const maxptime = dom.lowLatencyToggle.checked ? 10 : 30;
  // 스테레오와 FEC는 항상 켠다. 모노 강제는 컴퓨터 사운드(음악) 음질을 크게 떨어뜨리고,
  // FEC를 끄면 화면공유로 링크가 바빠질 때 패킷 손실이 그대로 잡음이 된다.
  // cbr=1은 같은 비트레이트에서 VBR보다 음질이 나빠 제거.
  const params = [
    `minptime=${ptime}`,
    "maxplaybackrate=48000",
    "useinbandfec=1",
    "stereo=1",
    "sprop-stereo=1",
    `maxaveragebitrate=${bitrate}`,
    "usedtx=0",
  ].join(";");

  const fmtp = new RegExp(`a=fmtp:${opusPayload} .+\\r\\n`, "g");
  if (fmtp.test(sdp)) {
    fmtp.lastIndex = 0;
    sdp = sdp.replace(fmtp, (line) => `${line.trim()};${params}\r\n`);
  } else {
    sdp = sdp.replace(
      new RegExp(`(a=rtpmap:${opusPayload} opus/48000/2\\r\\n)`, "gi"),
      `$1a=fmtp:${opusPayload} ${params}\r\n`,
    );
  }

  sdp = sdp.replace(/a=ptime:\d+\r\n/g, "");
  sdp = sdp.replace(/a=maxptime:\d+\r\n/g, "");
  sdp = sdp.replace(
    new RegExp(`(a=fmtp:${opusPayload} .+\\r\\n)`, "g"),
    `$1a=ptime:${ptime}\r\na=maxptime:${maxptime}\r\n`,
  );
  return sdp;
}

async function applyAudioSettings({ restartMic = false, renegotiate = false } = {}) {
  if (state.applyingSettings) return;
  state.applyingSettings = true;
  try {
    if (restartMic && state.currentRoom) await replaceMicTrack({ renegotiate: !renegotiate });
    for (const peer of state.peers.values()) {
      tuneSender(peer.senders.mic, "mic");
      tuneSender(peer.senders.system, "system");
      applyReceiverLatency(peer);
    }
    if (renegotiate && state.currentRoom) await renegotiatePeers();
    applyRemoteVolumes();
    updateTrackStats();
    setMessage(state.currentRoom ? "오디오 설정을 적용했습니다." : "");
  } catch (error) {
    setMessage(error.message || "오디오 설정을 적용하지 못했습니다.");
  } finally {
    state.applyingSettings = false;
    updateControls();
  }
}

async function repairAudio() {
  if (!state.currentRoom || state.applyingSettings || state.repairingAudio) return;

  const wantsSystem = state.systemSharing || dom.systemAudioToggle.checked;
  const selectedScreenPeerId = state.selectedScreenPeerId;
  const screenViewerStream = dom.screenViewer?.srcObject || null;
  state.applyingSettings = true;
  state.repairingAudio = true;
  state.senderHealth.clear();
  state.latencyHealth.clear();
  setMessage("오디오를 다시 연결하는 중입니다.");
  updateControls();

  try {
    logClientEvent("audio-repair-start", getCallDebugSummary());
    if (state.systemSharing) await stopSystemAudio({ renegotiate: false, notify: false });
    await replaceMicTrack({ renegotiate: false });

    for (const peer of state.peers.values()) {
      tuneSender(peer.senders.mic, "mic");
      applyReceiverLatency(peer);
    }

    if (wantsSystem) {
      dom.systemAudioToggle.checked = true;
      await startSystemAudioShare({ renegotiate: false, notify: false });
    }

    await renegotiatePeers();
    updateTrackStats();
    renderScreenStage();
    setMessage("오디오 복구를 완료했습니다.");
  } catch (error) {
    recordClientError("audio-repair-failed", `${getErrorText(error)} / ${getCallDebugSummary()}`);
    setMessage(error.message || "오디오 복구에 실패했습니다.");
  } finally {
    if (selectedScreenPeerId && getActiveScreenShares().some((item) => item.id === selectedScreenPeerId)) {
      state.selectedScreenPeerId = selectedScreenPeerId;
    }
    if (screenViewerStream && dom.screenViewer && !dom.screenViewer.srcObject) {
      renderScreenStage();
    }
    state.applyingSettings = false;
    state.repairingAudio = false;
    updateControls();
  }
}

async function testAudioSettings() {
  if (isAndroidApp() && state.rawMicTrack?.readyState !== "live") {
    setMessage("앱에서는 통화방에서 마이크를 켠 상태로 진단할 수 있습니다.");
    return;
  }
  let stream = null;
  let track = state.rawMicTrack?.readyState === "live" ? state.rawMicTrack : null;
  try {
    if (!track) {
      await ensureDeviceLabels();
      await refreshDevices();
      selectSafeInputDevice();
      if (dom.systemAudioToggle.checked) await selectSafeOutputDeviceForSystemShare();
      stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: getMicConstraints(),
      });
      track = stream.getAudioTracks()[0];
    }
    if (!track) throw new Error("마이크 트랙을 가져오지 못했습니다.");

    const settings = track.getSettings?.() || {};
    setCompactStat(dom.statSampleRate, formatSampleRate(settings.sampleRate));
    setCompactStat(dom.statChannels, settings.channelCount ? `${settings.channelCount}ch` : "-");
    setCompactStat(dom.statProcessing, getProcessingText(settings));
    setCompactStat(dom.statInput, `${dom.inputDeviceSelect.selectedOptions[0]?.textContent || "-"} / 출력 ${dom.outputDeviceSelect.selectedOptions[0]?.textContent || "-"}`);

    setMessage("짧은 테스트음으로 에코 누수를 확인하는 중입니다.");
    await runEchoLeakProbe(track);
    updateSetupStatus();
    applyRemoteVolumes();
    setMessage(`오디오 진단 완료. ${getEchoProbeMessage()}`);
  } catch (error) {
    setMessage(describeMediaError(error));
  } finally {
    for (const track of stream?.getTracks() || []) track.stop();
  }
}

async function runEchoLeakProbe(track) {
  resetEchoProbe();
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !track || track.readyState !== "live") {
    state.echoProbe.status = "unknown";
    return;
  }

  const context = new AudioContext({ latencyHint: "interactive", sampleRate: 48000 });
  const micSource = context.createMediaStreamSource(new MediaStream([track]));
  const analyser = context.createAnalyser();
  const oscillator = context.createOscillator();
  const gainNode = context.createGain();
  const destination = context.createMediaStreamDestination();
  const audio = document.createElement("audio");

  try {
    analyser.fftSize = 1024;
    micSource.connect(analyser);
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gainNode.gain.value = 0.055;
    oscillator.connect(gainNode);
    gainNode.connect(destination);
    audio.autoplay = false;
    audio.playsInline = true;
    audio.srcObject = destination.stream;

    if (!await applySinkToAudio(audio)) {
      state.echoProbe.status = "unknown";
      return;
    }

    await context.resume().catch(() => {});
    const baseline = await measureAnalyserRms(analyser, 280);
    await audio.play();
    oscillator.start();
    const probe = await measureAnalyserRms(analyser, 520);
    oscillator.stop();

    const floor = Math.max(0.0005, baseline);
    const ratio = probe / floor;
    const leaked = probe >= 0.012 && (ratio >= 2.2 || probe - baseline >= 0.008);
    state.echoProbe.status = leaked ? "leak" : "ok";
    state.echoProbe.ratio = ratio;
    state.echoProbe.baseline = baseline;
    state.echoProbe.probe = probe;
  } catch {
    state.echoProbe.status = "unknown";
  } finally {
    audio.remove();
    micSource.disconnect();
    oscillator.disconnect();
    gainNode.disconnect();
    context.close().catch(() => {});
    updateSetupStatus();
  }
}

async function measureAnalyserRms(analyser, durationMs) {
  const samples = new Float32Array(analyser.fftSize);
  const startedAt = performance.now();
  let sum = 0;
  let count = 0;

  while (performance.now() - startedAt < durationMs) {
    analyser.getFloatTimeDomainData(samples);
    for (let index = 0; index < samples.length; index += 1) {
      const value = samples[index];
      sum += value * value;
    }
    count += samples.length;
    await wait(24);
  }

  return count ? Math.sqrt(sum / count) : 0;
}

function resetEchoProbe() {
  state.echoProbe.status = "";
  state.echoProbe.ratio = 0;
  state.echoProbe.baseline = 0;
  state.echoProbe.probe = 0;
  resetLiveEchoGuard();
  updateSetupStatus();
}

function resetLiveEchoGuard() {
  if (state.liveEchoGuard.protectionTimer) {
    window.clearTimeout(state.liveEchoGuard.protectionTimer);
    state.liveEchoGuard.protectionTimer = 0;
  }
  state.liveEchoGuard.status = "";
  state.liveEchoGuard.micLevel = 0;
  state.liveEchoGuard.sendMicLevel = 0;
  state.liveEchoGuard.remoteLevel = 0;
  state.liveEchoGuard.strikes = 0;
  state.liveEchoGuard.lastDetectedAt = 0;
  state.liveEchoGuard.lastSampleAt = 0;
  state.liveEchoGuard.protectUntil = 0;
  applyMicTrackEnabled();
}

function getEchoProbeMessage() {
  if (state.echoProbe.status === "leak") {
    return "에코 누수가 감지됐습니다. 출력 소리가 마이크로 들어오고 있습니다.";
  }
  if (state.echoProbe.status === "ok") return "에코 누수는 감지되지 않았습니다.";
  return "에코 누수 측정은 확인하지 못했습니다.";
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function toggleSettingsModal(open) {
  if (!dom.settingsModal) return;
  dom.settingsModal.hidden = !open;
  if (open) {
    setSettingsTab(state.settingsTab || "audio");
    refreshDevices().catch(() => {});
    renderClientLogs();
  }
}

function setSettingsTab(tab) {
  const name = String(tab || "audio");
  state.settingsTab = name;
  for (const btn of document.querySelectorAll("[data-settings-tab]")) {
    btn.classList.toggle("active", btn.dataset.settingsTab === name);
  }
  for (const pane of document.querySelectorAll("[data-settings-pane]")) {
    pane.classList.toggle("active", pane.dataset.settingsPane === name);
  }
  if (name === "log") renderClientLogs();
  if (name === "sound") renderSoundPrefs();
}

// ===== 사이드바 레이아웃(폭 조절 · 접기) =====
// 방 목록/멤버 목록의 폭을 가장자리 드래그로 조절하고, 상단 버튼/설정으로 여닫는다.
// 값은 localStorage 에 저장하며 설정의 "기본 폭으로 초기화" 로 되돌린다.
// 상수는 함수 내부에 두어 init() 조기 호출로 인한 TDZ 를 피한다.
function layoutSizingConfig() {
  return {
    rooms: { key: "accordRoomsWidth", def: 232, min: 168, max: 460, cssVar: "--rooms-w" },
    members: { key: "accordMembersWidth", def: 208, min: 150, max: 380, cssVar: "--members-w" },
    drawLayers: { key: "accordDrawLayersWidth", def: 200, min: 140, max: 400, cssVar: "--draw-layers-w" },
  };
}

function clampLayoutWidth(kind, value) {
  const c = layoutSizingConfig()[kind];
  const n = Number(value);
  if (!Number.isFinite(n)) return c.def;
  return Math.min(c.max, Math.max(c.min, Math.round(n)));
}

function applyLayoutSizing() {
  if (!dom.layout) return;
  const cfg = layoutSizingConfig();
  const roomsW = clampLayoutWidth("rooms", localStorage.getItem(cfg.rooms.key) || cfg.rooms.def);
  const membersW = clampLayoutWidth("members", localStorage.getItem(cfg.members.key) || cfg.members.def);
  dom.layout.style.setProperty("--rooms-w", `${roomsW}px`);
  dom.layout.style.setProperty("--members-w", `${membersW}px`);
  const roomsCollapsed = localStorage.getItem("accordRoomsCollapsed") === "1";
  const membersCollapsed = localStorage.getItem("accordMembersCollapsed") === "1";
  dom.layout.classList.toggle("rooms-collapsed", roomsCollapsed);
  dom.layout.classList.toggle("members-collapsed", membersCollapsed);
  // 좁은 화면에서는 버튼이 '접힘'이 아니라 '드로어 열림'을 뜻한다(폴드 펼치기·태블릿 회전 때도 맞게).
  const narrow = isNarrowLayout();
  const roomsPressed = narrow ? dom.layout.classList.contains("mobile-rooms-open") : roomsCollapsed;
  const membersPressed = narrow ? dom.layout.classList.contains("mobile-members-open") : membersCollapsed;
  if (dom.toggleRoomsButton) dom.toggleRoomsButton.setAttribute("aria-pressed", String(roomsPressed));
  if (dom.toggleMembersButton) dom.toggleMembersButton.setAttribute("aria-pressed", String(membersPressed));
  if (dom.roomsCollapseToggle) dom.roomsCollapseToggle.checked = roomsCollapsed;
  if (dom.membersCollapseToggle) dom.membersCollapseToggle.checked = membersCollapsed;
}

function setLayoutCollapsed(kind, collapsed) {
  localStorage.setItem(kind === "rooms" ? "accordRoomsCollapsed" : "accordMembersCollapsed", collapsed ? "1" : "0");
  applyLayoutSizing();
}

// UI 배율: --ui-scale 만 세팅하고 실제 확대(.app 의 zoom)와 높이 보정은 CSS 가 한다.
// (Electron 은 Menu.setApplicationMenu(null) 이라 기본 Ctrl+± 확대가 없어 설정으로 제공한다.)
function applyUiScale() {
  let v = Number(localStorage.getItem("accordUiScale"));
  if (!Number.isFinite(v) || v < 0.9 || v > 1.25) v = 1;
  document.documentElement.style.setProperty("--ui-scale", String(v));
  if (dom.uiScaleSelect) dom.uiScaleSelect.value = String(v);
}

function isNarrowLayout() {
  return window.matchMedia("(max-width: 920px)").matches;
}

// 좁은 화면에서 방목록/멤버목록을 전체화면 드로어로 여닫는다(둘 중 하나만).
function toggleMobileDrawer(kind) {
  const [selfClass, selfBtn, otherClass, otherBtn] =
    kind === "rooms"
      ? ["mobile-rooms-open", dom.toggleRoomsButton, "mobile-members-open", dom.toggleMembersButton]
      : ["mobile-members-open", dom.toggleMembersButton, "mobile-rooms-open", dom.toggleRoomsButton];
  dom.layout?.classList.remove(otherClass);
  otherBtn?.setAttribute("aria-pressed", "false");
  const open = dom.layout?.classList.toggle(selfClass);
  selfBtn?.setAttribute("aria-pressed", String(open));
}

function resetLayoutSizing() {
  const cfg = layoutSizingConfig();
  localStorage.removeItem(cfg.rooms.key);
  localStorage.removeItem(cfg.members.key);
  localStorage.setItem("accordRoomsCollapsed", "0");
  localStorage.setItem("accordMembersCollapsed", "0");
  localStorage.removeItem("accordUiScale");
  applyLayoutSizing();
  applyUiScale();
}

// target: 폭 CSS 변수를 적용할 요소(기본 dom.layout — 사이드바). growsLeft: 핸들을 왼쪽으로 끌 때
// 넓어지면 true(그림판 레이어 패널처럼 오른쪽 끝 요소), 기본은 오른쪽으로 끌 때 넓어짐(방 목록).
// onReset: 더블클릭 시 기본값 복원 후 추가로 할 일(없으면 target 에 다시 적용만).
function bindLayoutResizeHandle(handle, kind, { target = dom.layout, growsLeft = false, onReset } = {}) {
  if (!handle || !target) return;
  const cfg = layoutSizingConfig()[kind];
  const cssVar = cfg.cssVar;
  let startX = 0;
  let startWidth = 0;
  let pointerId = 0;

  const onMove = (event) => {
    const delta = event.clientX - startX;
    const next = clampLayoutWidth(kind, growsLeft ? startWidth - delta : startWidth + delta);
    target.style.setProperty(cssVar, `${next}px`);
  };
  const onUp = () => {
    handle.classList.remove("dragging");
    document.body.classList.remove("resizing-layout");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    try { handle.releasePointerCapture(pointerId); } catch {}
    const current = parseInt(target.style.getPropertyValue(cssVar), 10);
    if (Number.isFinite(current)) localStorage.setItem(cfg.key, String(current));
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    pointerId = event.pointerId;
    startX = event.clientX;
    const cur = parseInt(getComputedStyle(target).getPropertyValue(cssVar), 10);
    startWidth = Number.isFinite(cur) ? cur : cfg.def;
    handle.classList.add("dragging");
    document.body.classList.add("resizing-layout");
    try { handle.setPointerCapture(pointerId); } catch {}
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    // S Pen 손바닥 무시·시스템 제스처·회전으로 pointerup 대신 취소가 오면 끌기 상태가 남지 않게 같이 끝낸다.
    window.addEventListener("pointercancel", onUp);
    handle.addEventListener("lostpointercapture", onUp, { once: true });
  });

  // 더블클릭하면 해당 목록 폭을 기본값으로 되돌린다.
  handle.addEventListener("dblclick", () => {
    localStorage.removeItem(cfg.key);
    if (onReset) onReset();
    else target.style.setProperty(cssVar, `${cfg.def}px`);
  });
}

function initLayoutControls() {
  applyLayoutSizing();
  applyUiScale();
  dom.uiScaleSelect?.addEventListener("change", () => {
    localStorage.setItem("accordUiScale", dom.uiScaleSelect.value);
    applyUiScale();
  });
  bindLayoutResizeHandle(dom.roomsResizeHandle, "rooms", { onReset: applyLayoutSizing });
  // 멤버 목록은 레이아웃 오른쪽 끝, 핸들은 그 왼쪽 경계에 있으므로 왼쪽으로 끌면 넓어진다(growsLeft).
  bindLayoutResizeHandle(dom.membersResizeHandle, "members", { growsLeft: true, onReset: applyLayoutSizing });
  // 폴드를 펴거나 태블릿을 돌려 넓은 화면이 되면 좁은 화면용 드로어를 닫는다(다시 좁아졌을 때 열린 채로 남지 않게).
  window.matchMedia("(max-width: 920px)").addEventListener("change", () => {
    dom.layout?.classList.remove("mobile-rooms-open", "mobile-members-open");
    applyLayoutSizing();
  });
  dom.toggleRoomsButton?.addEventListener("click", () => {
    if (isNarrowLayout()) { toggleMobileDrawer("rooms"); return; }
    setLayoutCollapsed("rooms", !dom.layout?.classList.contains("rooms-collapsed"));
  });
  dom.toggleMembersButton?.addEventListener("click", () => {
    if (isNarrowLayout()) { toggleMobileDrawer("members"); return; }
    setLayoutCollapsed("members", !dom.layout?.classList.contains("members-collapsed"));
  });
  dom.roomsCollapseToggle?.addEventListener("change", () => {
    setLayoutCollapsed("rooms", dom.roomsCollapseToggle.checked);
  });
  dom.membersCollapseToggle?.addEventListener("change", () => {
    setLayoutCollapsed("members", dom.membersCollapseToggle.checked);
  });
  dom.resetLayoutButton?.addEventListener("click", resetLayoutSizing);
  applyDrawLayerNamesPref();
  dom.drawLayerNamesToggle?.addEventListener("change", () => {
    localStorage.setItem("accordDrawLayerNamesHidden", dom.drawLayerNamesToggle.checked ? "0" : "1");
    applyDrawLayerNamesPref();
  });
  applyDrawHintPref();
  dom.drawHintToggle?.addEventListener("change", () => {
    localStorage.setItem("accordDrawHintHidden", dom.drawHintToggle.checked ? "0" : "1");
    applyDrawHintPref();
  });
}

// 그림판 레이어 이름 표시 여부(설정 > 화면). 기본은 표시.
function applyDrawLayerNamesPref() {
  const hidden = localStorage.getItem("accordDrawLayerNamesHidden") === "1";
  document.body.classList.toggle("hide-draw-layer-names", hidden);
  if (dom.drawLayerNamesToggle) dom.drawLayerNamesToggle.checked = !hidden;
}

// 그림판 아래 사용법 설명(.draw-hint) 표시 여부(설정 > 화면). 기본은 표시.
function applyDrawHintPref() {
  const hidden = localStorage.getItem("accordDrawHintHidden") === "1";
  document.body.classList.toggle("hide-draw-hint", hidden);
  if (dom.drawHintToggle) dom.drawHintToggle.checked = !hidden;
}

function toggleProfileModal(open) {
  if (!dom.profileModal) return;
  dom.profileModal.hidden = !open;
  if (open) {
    // 저장된 프로필 기준으로 미리보기(카드·그라데이션 선택)를 최신화한다.
    if (state.auth.user) applyAuthedUser(state.auth.user);
    setAccountMessage("");
  }
}

// ===== 집중모드 =====
// 채팅 · 메모장 · 그림판 · 화이트보드를 화면 가득 채우고, 상단/사이드 UI를 모두 숨긴다.
// 상단에는 제목과 "집중모드 나가기"만 남는다.
function focusablePanel() {
  const body = document.body.classList;
  if (body.contains("chat-open")) return { kind: "chat", name: state.activeChat?.name || "채팅방", icon: "#" };
  if (body.contains("memo-open")) return { kind: "memo", name: state.memo?.name || "메모장", icon: "📝" };
  if (body.contains("draw-open")) return { kind: "draw", name: state.draw?.name || "그림판", icon: "🎨" };
  if (body.contains("table-open")) return { kind: "table", name: state.table?.name || "화이트보드", icon: "🧩" };
  return null;
}

function enterFocusMode() {
  // 메모 옆 채팅 중엔 메모만 집중모드로 보낸다(옆 채팅 닫기).
  if (document.body.classList.contains("chat-side")) closeChatView();
  const panel = focusablePanel();
  if (!panel) {
    setMessage("집중모드는 채팅방 · 메모장 · 그림판 · 화이트보드에서 사용할 수 있습니다.");
    return;
  }
  closeProfileCard();
  document.body.classList.add("focus-mode");
  const channel = currentChannel();
  if (dom.focusBarTitle) {
    dom.focusBarTitle.textContent = `${panel.icon} ${panel.name}${channel ? ` · ${channel.name}` : ""}`;
  }
  // 레이아웃이 바뀌었으니 캔버스 등 크기에 의존하는 UI를 다시 맞춘다.
  window.dispatchEvent(new Event("resize"));
}

function exitFocusMode() {
  if (!document.body.classList.contains("focus-mode")) return;
  document.body.classList.remove("focus-mode");
  window.dispatchEvent(new Event("resize"));
}

function toggleFocusMode() {
  if (document.body.classList.contains("focus-mode")) exitFocusMode();
  else enterFocusMode();
}

function handleGlobalHotkeys(event) {
  if (event.key === "Escape" && document.body.classList.contains("focus-mode")
    && dom.settingsModal?.hidden !== false && dom.profileModal?.hidden !== false) {
    exitFocusMode();
    return;
  }
  if (event.key === "Escape" && dom.profileModal && !dom.profileModal.hidden) {
    toggleProfileModal(false);
    return;
  }
  if (event.key === "Escape" && dom.settingsModal && !dom.settingsModal.hidden) {
    toggleSettingsModal(false);
    return;
  }
  if (event.ctrlKey && event.shiftKey && event.code === "KeyM") {
    if (!state.currentRoom || !state.rawMicTrack) return;
    event.preventDefault();
    toggleMute();
    setMessage(state.muted ? "마이크를 껐습니다. (Ctrl+Shift+M)" : "마이크를 켰습니다. (Ctrl+Shift+M)");
  }
}

function toggleMute(persist = true) {
  state.muted = !state.muted;
  if (persist) localStorage.setItem("accordMicMutePref", state.muted ? "1" : "0");
  applyMicTrackEnabled();
  playUiSound(state.muted ? "micOff" : "micOn", state.currentRoom?.id);
  dom.localState.textContent = getLocalStateText();
  updateControls();
  // 상태 변화를 즉시 반영 — 주기 전송(~2초)만 기다리면 표시가 어긋난다.
  renderParticipants();
  for (const peer of state.peers.values()) sendMediaStatus(peer);
  syncMobileMicCapture().catch(() => {});
  if (state.currentRoom) sendSocket({ type: "stats:media", kind: "mic", on: !state.muted });
}

function applyMicTrackEnabled() {
  const enabled = !state.muted && !isMicSendProtected();
  if (state.rawMicTrack) state.rawMicTrack.enabled = enabled;
  if (state.micTrack) state.micTrack.enabled = enabled;
  dom.localState.textContent = getLocalStateText();
}

function updateSystemBleedSuppressor() {
  const node = state.micProcess?.bleedSuppressorNode;
  if (!node) {
    state.liveEchoGuard.bleedGain = 1;
    return;
  }

  const target = getSystemBleedSuppressorGain();
  state.liveEchoGuard.bleedGain = target;
  try {
    const currentTime = state.micProcess.context.currentTime;
    node.gain.setTargetAtTime(target, currentTime, target < node.gain.value ? 0.025 : 0.08);
  } catch {
    node.gain.value = target;
  }
}

function getSystemBleedSuppressorGain() {
  if (!state.currentRoom || !shouldUseSystemBleedSuppressor()) return 1;
  const system = state.systemSharing ? state.liveEchoGuard.systemLevel || 0 : 0;
  const remote = getMaxRemotePlaybackLevel();
  const reference = Math.max(system, remote);
  const mic = state.liveEchoGuard.micLevel || 0;
  if (reference < 0.025 || mic < 0.012) return 1;
  if (state.liveEchoGuard.status === "suspect") return 0.12;

  const ratio = mic / Math.max(reference, 0.001);
  if (ratio < 0.4) return 0.18;
  if (ratio < 0.75) return 0.35;
  if (ratio < 1.1 && reference > 0.05) return 0.55;
  return 1;
}

function isMicSendProtected() {
  return false;
}

function protectMicSend(durationMs = 1200) {
  state.liveEchoGuard.protectUntil = 0;
}

function leaveRoom(message = "방에서 나갔습니다.", notifyServer = true) {
  if (notifyServer && state.currentRoom) sendSocket({ type: "leave-room" });
  resetRoomState();
  setMessage(message);
}

function resetRoomState() {
  for (const peerId of [...state.peers.keys()]) removePeer(peerId);
  stopLocalMedia();
  syncAndroidCallMode(); // 방을 나오면(끊김 포함) 미디어 모드로 되돌린다
  stopStatsTimer();
  stopHealthTimer();
  state.currentRoom = null;
  state.deafened = false;
  state.muted = localStorage.getItem("accordMicMutePref") === "1";
  dom.remoteState.textContent = "대기";
  dom.remoteMeter.style.setProperty("--level", "0%");
  resetStatsView();
  renderCurrentRoom();
  renderParticipants();
  updateControls();
}

function removePeer(peerId) {
  const peer = state.peers.get(peerId);
  if (!peer) return;
  if (peer.offerRetryTimer) window.clearTimeout(peer.offerRetryTimer);
  clearPeerReconnectTimer(peer);
  cleanupPlayback(peer.remote.mic);
  cleanupPlayback(peer.remote.system);
  cleanupScreenPlayback(peer.remote.screen);
  peer.pc.close();
  state.peers.delete(peerId);
  state.senderHealth.delete(`${peerId}:mic`);
  state.senderHealth.delete(`${peerId}:system`);
  state.senderHealth.delete(`${peerId}:screen`);
  state.mediaRepairCooldowns.delete(`${peerId}:mic`);
  state.mediaRepairCooldowns.delete(`${peerId}:system`);
  state.mediaRepairCooldowns.delete(`${peerId}:screen`);
  state.latencyHealth.delete(peerId);
  state.latencyNudges.delete(peerId);
  if (state.peers.size === 0) {
    dom.remoteState.textContent = "대기";
    dom.remoteMeter.style.setProperty("--level", "0%");
  }
  if (state.selectedScreenPeerId === peerId) {
    state.selectedScreenPeerId = "";
    renderScreenStage();
  }
  updateCallStatus();
}

function stopLocalMedia() {
  stopMeters();
  clearProgramAudioSilenceWarning();
  cleanupLocalScreenShare();
  stopMicOnly();
  state.ignoreSystemEndedUntil = Date.now() + 1200;
  // 프로그램별·전체 컴퓨터 소리(윈도우 헬퍼)와 안드로이드 사운드 공유는 트랙만 멈추면 캡처가 계속 도므로 함께 끈다.
  if (state.programAudioProcess) stopProgramAudioProcess().catch(() => {});
  for (const track of state.systemStream?.getTracks() || []) track.stop();
  state.systemStream = null;
  state.systemCaptureTrack = null;
  state.systemTrack = null;
  state.systemSharing = false;
  state.localStream = null;
  state.senderHealth.clear();
  state.micSendSilentStrikes = 0;
  state.latencyHealth.clear();
  state.latencyNudges.clear();
  state.mediaRepairCooldowns.clear();
  resetLiveEchoGuard();
  dom.localMonitor.srcObject = null;
  dom.localState.textContent = "꺼짐";
  dom.localMeter.style.setProperty("--level", "0%");
}

// 모바일 브라우저는 마이크 캡처가 살아있는 동안 OS가 통화 모드로 전환해
// 볼륨 버튼이 미디어 볼륨 대신 통화 볼륨을 조절한다.
// 뮤트 중에는 캡처를 완전히 놓아 미디어 볼륨 조절이 되게 한다.
function shouldReleaseMicWhileMuted() {
  return isMobileWeb() && state.muted && Boolean(state.currentRoom);
}

async function syncMobileMicCapture() {
  if (!isMobileWeb() || !state.currentRoom) return;
  if (state.muted && state.rawMicTrack) {
    for (const peer of state.peers.values()) {
      if (!peer.senders.mic) continue;
      await peer.senders.mic.replaceTrack(null).catch(() => {});
    }
    if (!state.muted) return; // 놓는 사이 다시 켰다 — 마이크를 그대로 둔다
    stopMicOnly();
    rebuildLocalStream();
    updateTrackStats();
    syncAndroidCallMode();
    return;
  }
  if (!state.muted && !state.rawMicTrack) {
    try {
      await replaceMicTrack({ renegotiate: true });
    } catch (error) {
      recordClientError("mobile-mic-reacquire-failed", getErrorText(error));
      setMessage(error.message || "마이크를 다시 켜지 못했습니다.");
      // 못 열었으면 음소거로 되돌린다 — 그대로 두면 상태 점검이 2초마다 마이크 열기를 끝없이 다시 시도한다.
      state.muted = true;
      applyMicTrackEnabled();
      updateControls();
    }
  }
}

// 앱에 지금 마이크를 실제로 잡고 있는지 알린다(앱: 꺼짐이면 볼륨 키를 미디어 볼륨으로).
// 통화 모드 자체는 크로뮴이 정한다 — 에코 제거가 켜진 마이크가 열려 있는 동안만 통화 모드이고, 그때 열린 소리 출력만
// 통화 스트림이 된다. 그래서 '음소거면 마이크를 아예 열지 않는다'를 지키는 것이 통화 모드를 피하는 방법이다.
function syncAndroidCallMode() {
  if (!isAndroidApp()) return;
  // 음소거 표시가 아니라 마이크를 실제로 잡고 있는지로 알린다(방 밖·권한으로 막힌 음소거 포함).
  const micOn = state.rawMicTrack?.readyState === "live";
  sendAndroidControl({ type: "mic", on: micOn });
  logClientEvent("android-mic", `on=${micOn} muted=${state.muted} room=${state.currentRoom ? 1 : 0}`);
}

function stopMicOnly() {
  stopMicMeters();
  state.ignoreMicEndedUntil = Date.now() + 1200;
  if (state.micRestartTimer) {
    window.clearTimeout(state.micRestartTimer);
    state.micRestartTimer = 0;
  }
  closeMicProcess();
  const stopped = new Set();
  for (const stream of [state.rawMicStream]) {
    for (const track of stream?.getTracks() || []) {
      if (stopped.has(track)) continue;
      stopped.add(track);
      track.stop();
    }
  }
  if (state.micTrack && !stopped.has(state.micTrack)) state.micTrack.stop();
  state.rawMicStream = null;
  state.rawMicTrack = null;
  state.micTrack = null;
  state.liveEchoGuard.micLevel = 0;
  state.liveEchoGuard.sendMicLevel = 0;
  updateSystemBleedSuppressor();
}

function closeMicProcess() {
  for (const node of state.micProcess?.nodes || []) {
    node.disconnect?.();
  }
  state.micProcess?.gateNode?.port?.close?.();
  state.micProcess?.context?.close?.().catch(() => {});
  state.micProcess = null;
}

async function scheduleMicRestart(message) {
  if (!state.currentRoom || state.applyingSettings) return;
  if (Date.now() < state.ignoreMicEndedUntil) return;
  if (state.micRestartTimer) return;
  setMessage(message);
  state.micRestartTimer = window.setTimeout(() => {
    state.micRestartTimer = 0;
    applyAudioSettings({ restartMic: true });
  }, 250);
}

async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter((device) => device.kind === "audioinput");
    renderDeviceOptions(
      dom.inputDeviceSelect,
      audioInputs,
      "기본 입력",
      "voiceChatInputDeviceId",
    );
    renderDeviceOptions(
      dom.systemInputDeviceSelect,
      audioInputs,
      "선택 안 함",
      "voiceChatSystemInputDeviceId",
    );
    renderDeviceOptions(
      dom.outputDeviceSelect,
      devices.filter((device) => device.kind === "audiooutput"),
      "기본 출력",
      "voiceChatOutputDeviceId",
    );
    selectSafeInputDevice();
    selectDefaultSystemInputDevice();
    if (state.systemSharing || dom.systemAudioToggle.checked) await selectSafeOutputDeviceForSystemShare();
    if (state.currentRoom) await selectSafeOutputDeviceForEchoGuard();
    await applyOutputDevice();
    applyRemoteVolumes();
    updateSetupStatus();
    updateSecurityStatus();
  } catch {
    setMessage("오디오 장치 목록을 불러오지 못했습니다.");
  }
}

async function ensureDeviceLabels() {
  if (!navigator.mediaDevices?.enumerateDevices || !navigator.mediaDevices?.getUserMedia) return;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  if (devices.some((device) => device.kind === "audioinput" && device.label)) return;
  if (!devices.some((device) => device.kind === "audioinput")) return; // 마이크 없음 → openMic 이 무음으로 대신한다

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
  } finally {
    for (const track of stream?.getTracks() || []) track.stop();
  }
}

function renderDeviceOptions(select, devices, fallbackLabel, storageKey) {
  const saved = localStorage.getItem(storageKey || "");
  const previous = select.value || saved || "";
  select.innerHTML = "";
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = fallbackLabel;
  select.append(defaultOption);

  devices.forEach((device, index) => {
    const option = document.createElement("option");
    option.value = device.deviceId;
    option.textContent = device.label || `${fallbackLabel} ${index + 1}`;
    select.append(option);
  });

  if ([...select.options].some((option) => option.value === previous)) {
    select.value = previous;
  }
}

async function applyOutputDevice() {
  state.outputSink.supported = supportsOutputSinkSelection();
  state.outputSink.failed = false;
  state.outputSink.lastError = "";

  if (!state.outputSink.supported) {
    if (dom.outputDeviceSelect.value) {
      state.outputSink.failed = true;
      state.outputSink.lastError = "unsupported";
      setMessage("이 환경에서는 앱 안에서 출력 장치를 바꿀 수 없습니다. 운영체제 출력 장치를 확인해 주세요.");
    }
    updateSetupStatus();
    return !state.outputSink.failed;
  }

  const audios = [dom.localMonitor, ...dom.remoteAudios.querySelectorAll("audio")];
  let ok = true;
  for (const audio of audios) {
    if (!await applySinkToAudio(audio)) ok = false;
  }
  updateSetupStatus();
  return ok;
}

async function applySinkToAudio(audio) {
  state.outputSink.supported = supportsOutputSinkSelection();
  applyPlaybackContextSink();
  if (!audio) return true;
  if (!audio.setSinkId) {
    state.outputSink.failed = Boolean(dom.outputDeviceSelect.value);
    state.outputSink.lastError = state.outputSink.failed ? "unsupported" : "";
    return !state.outputSink.failed;
  }
  try {
    await audio.setSinkId(dom.outputDeviceSelect.value || "");
    return true;
  } catch {
    state.outputSink.failed = true;
    state.outputSink.lastError = "failed";
    setMessage("선택한 출력 장치를 적용하지 못했습니다.");
    return false;
  }
}

function supportsOutputSinkSelection() {
  return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
}

function startPlaybackLevelProbe(playback) {
  const context = getPlaybackAudioContext();
  if (!context || !playback?.sourceStream) return null;

  try {
    const source = context.createMediaStreamSource(playback.sourceStream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    let stopped = false;

    source.connect(analyser);

    const tick = () => {
      playback.level = readAnalyserLevel(analyser, samples);
      const now = Date.now();
      playback.levelUpdatedAt = now;
      // 무음 오탐 방지용 최근(~3초) 피크 레벨 — 순간 값만 보면 말 사이 쉬는 구간을 무음으로 오판한다.
      if (playback.level >= (playback.recentPeakLevel || 0) || now - (playback.recentPeakAt || 0) > 3000) {
        playback.recentPeakLevel = playback.level;
        playback.recentPeakAt = now;
      }
      updatePlaybackOutputLevel(playback);
      updateSystemBleedSuppressor();
      updateLiveEchoGuard();
      updateParticipantMeters();
      frame = requestAnimationFrame(tick);
    };
    tick();

    return {
      stop() {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(frame);
        source.disconnect();
        analyser.disconnect();
      },
    };
  } catch {
    return null;
  }
}

function startMeter(stream, element, onLevel) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext || !stream) return null;
  const context = new AudioContext({ latencyHint: "interactive" });
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  const samples = new Uint8Array(analyser.fftSize);
  let frame = 0;
  let stopped = false;
  source.connect(analyser);
  context.resume().catch(() => {});

  const tick = () => {
    const level = readAnalyserLevel(analyser, samples);
    onLevel?.(level);
    element?.style?.setProperty("--level", `${Math.min(100, Math.round(level * 420))}%`);
    frame = requestAnimationFrame(tick);
  };
  tick();

  return () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    source.disconnect();
    context.close().catch(() => {});
  };
}

function startLocalMeter() {
  stopMicMeters(false);

  state.rawMicMeterStop = startMeter(new MediaStream([state.rawMicTrack]), null, (level) => {
    state.liveEchoGuard.micLevel = level;
    updateSystemBleedSuppressor();
    updateLiveEchoGuard();
    updateParticipantMeters();
  });

  const sendTrack = state.micTrack || state.rawMicTrack;
  state.localMeterStop = startMeter(new MediaStream([sendTrack]), dom.localMeter, (level) => {
    state.liveEchoGuard.sendMicLevel = level;
    updateParticipantMeters();
  });
}

function stopMicMeters(resetDisplay = true) {
  state.localMeterStop?.();
  state.rawMicMeterStop?.();
  state.localMeterStop = null;
  state.rawMicMeterStop = null;
  state.liveEchoGuard.micLevel = 0;
  state.liveEchoGuard.sendMicLevel = 0;
  if (resetDisplay) dom.localMeter.style.setProperty("--level", "0%");
}

function startRemoteMeter() {
  state.remoteMeterStop?.();
  state.remoteMeterStop = null;
  updateParticipantMeters();
}

function startSystemShareMeter() {
  stopSystemShareMeter();
  if (!state.systemTrack) return;
  state.systemMeterStop = startMeter(new MediaStream([state.systemTrack]), dom.systemMeter, (level) => {
    state.liveEchoGuard.systemLevel = level;
    updateSystemBleedSuppressor();
    updateLiveEchoGuard();
    updateParticipantMeters();
  });
}

function stopSystemShareMeter() {
  state.systemMeterStop?.();
  state.systemMeterStop = null;
  state.liveEchoGuard.systemLevel = 0;
  dom.systemMeter?.style?.setProperty("--level", "0%");
  updateSystemBleedSuppressor();
  updateParticipantMeters();
}

function scheduleProgramAudioSilenceWarning() {
  clearProgramAudioSilenceWarning();
  state.programAudioSilenceTimer = window.setTimeout(() => {
    state.programAudioSilenceTimer = 0;
    if (!state.systemSharing || state.systemCaptureKind !== "program") return;
    if (!getSelectedProgramAudioPids().length) return; // 아직 고른 프로그램이 없으면 조용한 게 정상
    if ((state.liveEchoGuard.systemLevel || 0) >= 0.006) return;
    setMessage("선택한 프로그램 소리가 감지되지 않습니다. 보호된 오디오이거나 보조 프로세스에서 재생되는 앱이면 전체 컴퓨터 공유를 사용하세요.");
  }, 4500);
}

function clearProgramAudioSilenceWarning() {
  if (!state.programAudioSilenceTimer) return;
  window.clearTimeout(state.programAudioSilenceTimer);
  state.programAudioSilenceTimer = 0;
}

async function ensureSystemBleedSuppressor() {
  if (!shouldUseSystemBleedSuppressor()) return;
  if (state.micProcess?.bleedSuppressorNode) {
    updateSystemBleedSuppressor();
    return;
  }
  if (!state.currentRoom || state.applyingSettings) return;
  await replaceMicTrack({ renegotiate: false });
}

function readAnalyserLevel(analyser, samples) {
  analyser.getByteTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) {
    const value = (sample - 128) / 128;
    sum += value * value;
  }
  return Math.sqrt(sum / samples.length);
}

function updateLiveEchoGuard() {
  return;
}

function getMaxRemotePlaybackLevel() {
  let level = 0;
  for (const peer of state.peers.values()) {
    level = Math.max(level, peer.remote.mic?.outputLevel || 0, peer.remote.system?.outputLevel || 0);
  }
  return level;
}

function stopMeters() {
  stopMicMeters();
  state.remoteMeterStop?.();
  stopSystemShareMeter();
  state.remoteMeterStop = null;
}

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

function updateSetupStatus() {
  dom.statSetup.textContent = getSetupStatusText();
}

function updateSecurityStatus() {
  if (window.isSecureContext) {
    dom.statSecurity.textContent = state.config.secure ? "HTTPS" : "로컬 허용";
    return;
  }
  dom.statSecurity.textContent = "HTTPS 필요";
}

function getSetupStatusText() {
  if (!window.isSecureContext && !isLocalHost(location.hostname)) return "보안 확인";
  const issue = getWindowsAudioRoutingIssue() || getMacAudioRoutingIssue();
  if (issue) return issue;
  return "좋음";
}

function assertSafeMacAudioRouting(wantsSystem = state.systemSharing || dom.systemAudioToggle.checked) {
  const issue = getWindowsAudioRoutingIssue(wantsSystem) || getMacAudioRoutingIssue(wantsSystem);
  if (!issue) return;
  throw new Error(getAudioRoutingMessage(issue));
}

// 전체 컴퓨터 소리 공유 중 헤드셋 출력을 "문제"로 보고하지 않는다 — 사용자가 원치 않으면
// 프로그램별 소리 공유를 직접 선택한다(자동 강제전환/차단 없음).
function getWindowsAudioRoutingIssue(wantsSystem = state.systemSharing || dom.systemAudioToggle.checked) {
  if (!wantsSystem || !desktop.isDesktop || desktop.platform !== "win32") return "";
  if (isProgramSystemAudioMode()) return "";
  if (state.outputSink.failed) {
    return state.outputSink.lastError === "unsupported" ? "출력 미지원" : "출력 실패";
  }
  return "";
}

function getMacAudioRoutingIssue(wantsSystem = state.systemSharing || dom.systemAudioToggle.checked) {
  if (wantsSystem && state.outputSink.failed) {
    return state.outputSink.lastError === "unsupported" ? "출력 미지원" : "출력 실패";
  }
  if (!desktop.isDesktop || desktop.platform !== "darwin") return "";

  const micOption = dom.inputDeviceSelect.selectedOptions[0];
  const outputOption = dom.outputDeviceSelect.selectedOptions[0];
  const systemOption = dom.systemInputDeviceSelect.selectedOptions[0];
  const needsEchoSafeOutput = wantsSystem;

  if (!micOption?.value || isVirtualAudioDeviceLabel(micOption.textContent)) return "마이크 확인";
  if (needsEchoSafeOutput && (!outputOption?.value || isVirtualAudioDeviceLabel(outputOption.textContent))) return "출력 확인";

  if (!wantsSystem) return "";
  if (!systemOption?.value) return "컴퓨터 입력 없음";
  if (systemOption.value === micOption.value) return "입력 중복";
  if (!isVirtualAudioDeviceLabel(systemOption.textContent)) return "컴퓨터 입력 확인";

  return "";
}

function getAudioRoutingMessage(issue) {
  return getMacAudioRoutingMessage(issue);
}

function getMacAudioRoutingMessage(issue) {
  if (issue === "마이크 확인") return "macOS에서는 입력 장치를 실제 마이크로 선택해야 에코가 줄어듭니다.";
  if (issue === "출력 확인") return "macOS에서는 출력 장치를 실제 스피커/헤드폰으로 명시 선택해야 에코를 막을 수 있습니다.";
  if (issue === "출력 미지원") return "이 환경에서는 앱 안에서 출력 장치를 바꿀 수 없습니다. 운영체제 출력 장치를 먼저 확인해 주세요.";
  if (issue === "출력 실패") return "선택한 출력 장치를 적용하지 못했습니다. 다른 출력 장치를 선택해 주세요.";
  if (issue === "에코 누수") return "출력 소리가 마이크로 다시 들어오고 있습니다. 헤드폰을 쓰거나 출력/입력 장치를 바꿔 주세요.";
  if (issue === "컴퓨터 입력 없음") return "컴퓨터 사운드를 공유하려면 BlackHole 또는 Loopback 같은 컴퓨터 입력 장치를 선택해 주세요.";
  if (issue === "입력 중복") return "마이크 입력과 컴퓨터 입력은 서로 다른 장치여야 합니다.";
  if (issue === "컴퓨터 입력 확인") return "컴퓨터 입력은 BlackHole 또는 Loopback 같은 가상 입력 장치여야 합니다.";
  return "오디오 장치 설정을 확인해 주세요.";
}

function getProcessingText(settings) {
  const noise = formatSetting(settings.noiseSuppression, shouldUseNativeNoiseSuppression());
  const gain = formatSetting(settings.autoGainControl, dom.autoGainToggle.checked);
  return `잡음 ${noise} / 자동 ${gain} / 힌트 ${getProcessingHintText()} / 보조 ${getLocalProcessingText()}`;
}

function getProcessingHintText() {
  const parts = [];
  if (shouldUseNativeNoiseSuppression()) parts.push("NS강");
  if (dom.noiseSuppressionToggle.checked && getNoiseGateStrength() > 0) parts.push(`게이트${Math.round(getNoiseGateStrength() * 100)}%`);
  if (dom.autoGainToggle.checked) parts.push("AGC");
  return parts.length ? `Chromium ${parts.join("+")}` : "꺼짐";
}

function getLocalProcessingText() {
  const planned = getPlannedLocalProcessingParts();
  if (!state.micProcess) {
    if (state.rawMicTrack?.readyState === "live" && planned.length) return `네이티브 ${planned.join("+")}`;
    return planned.length ? `예정 ${planned.join("+")}` : "꺼짐";
  }
  const parts = [];
  if (state.micProcess.gateNode) parts.push(`게이트${Math.round(getNoiseGateStrength() * 100)}%`);
  if (state.micProcess.compressor) parts.push("압축");
  if (state.micProcess.bleedSuppressorNode) parts.push(getBleedSuppressorText());
  if (Math.abs(getMicGain() - 1) >= 0.001) parts.push("증폭");
  return parts.length ? parts.join("+") : "필터";
}

function getBleedSuppressorText() {
  return "";
}

function getPlannedLocalProcessingParts() {
  const parts = [];
  if (dom.noiseSuppressionToggle.checked && getNoiseGateStrength() > 0) parts.push(`게이트${Math.round(getNoiseGateStrength() * 100)}%`);
  if (dom.autoGainToggle.checked) parts.push("AGC");
  if (Math.abs(getMicGain() - 1) >= 0.001) parts.push("증폭");
  return parts;
}

function formatSetting(actual, requested) {
  if (typeof actual === "boolean") return actual ? "켜짐" : "꺼짐";
  return requested ? "요청" : "꺼짐";
}

function applyMicGainLabel() {
  dom.micGainValue.textContent = `${Math.round(getMicGain() * 100)}%`;
  if (state.micProcess?.gainNode) state.micProcess.gainNode.gain.value = getMicGain();
}

function getMicGain() {
  return Number(dom.micGainInput.value || 100) / 100;
}

function applyNoiseGateLabel() {
  const strength = getNoiseGateStrength();
  if (strength <= 0) {
    dom.noiseGateValue.textContent = "꺼짐";
  } else if (strength < 0.4) {
    dom.noiseGateValue.textContent = "부드럽게";
  } else if (strength < 0.75) {
    dom.noiseGateValue.textContent = "보통";
  } else {
    dom.noiseGateValue.textContent = "강하게";
  }
  updateTrackStats();
}

function getNoiseGateStrength() {
  return Math.max(0, Math.min(1, Number(dom.noiseGateInput.value || 0) / 100));
}

function shouldUseNativeNoiseSuppression() {
  return dom.noiseSuppressionToggle.checked;
}

function getNoiseGateSettings() {
  const strength = getNoiseGateStrength();
  return {
    noiseFloor: 0.005,
    minNoiseFloor: 0.002,
    maxNoiseFloor: 0.022,
    noiseAdaptRatio: 1.45 + strength * 0.3,
    minThreshold: 0.0035 + strength * 0.002,
    thresholdScale: 1.55 + strength * 1.55,
    openScale: 1.25 + strength * 0.2,
    closedGain: Math.max(0.04, 0.55 - strength * 0.52),
    holdGain: Math.max(0.22, 0.76 - strength * 0.54),
    attack: 0.22 + strength * 0.23,
    release: 0.22 - strength * 0.1,
    holdMs: 150,
    levelMs: 10,
  };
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

// ===== 채널 · 방 · 멤버 렌더링 =====
function currentChannel() {
  return state.channels.find((c) => c.id === state.currentChannelId) || null;
}

function isChannelOwner(channel) {
  if (!channel) return false;
  if (state.auth.user?.isAdmin) return true;
  const uid = state.auth.user?.id;
  return channel.ownerId === uid || (channel.managerIds || []).includes(uid);
}

function isChannelCreator(channel) {
  if (!channel) return false;
  return Boolean(state.auth.user?.isAdmin) || channel.ownerId === state.auth.user?.id;
}

// 역할 능력 해석(레거시 manageEmoji=추가·삭제 겸용 폴백). 서버 data-store 와 동일 규칙.
const roleCap = (r, cap) => {
  if (cap === "addEmoji") return Boolean(r.addEmoji ?? r.manageEmoji);
  if (cap === "removeEmoji") return Boolean(r.removeEmoji ?? r.manageEmoji);
  return Boolean(r[cap]);
};
function memberHasCap(channel, cap) {
  if (!channel) return false;
  if (isChannelOwner(channel)) return true;
  const uid = state.auth.user?.id;
  if (channel.userPerms?.[uid]?.[cap]) return true; // 유저 개별 허용
  return (channel.roles || []).some((r) => roleCap(r, cap) && (r.memberIds || []).includes(uid));
}
// 이모지 추가(업로드) 권한.
function canAddEmoji(channel) { return memberHasCap(channel, "addEmoji"); }
// 이모지 삭제 권한.
function canRemoveEmoji(channel) { return memberHasCap(channel, "removeEmoji"); }
// 이모지 사용 권한: 제한 안 걸렸으면 전원 허용.
function canUseEmojiCh(channel) {
  if (!channel) return false;
  if (!channel.emojiUseRestricted) return true;
  return memberHasCap(channel, "useEmoji");
}
// 파일 첨부 권한: 제한 안 걸렸으면 전원 허용.
function canAttachCh(channel) {
  if (!channel) return false;
  if (!channel.attachRestricted) return true;
  return memberHasCap(channel, "attachFile");
}
// 방 이름 변경 권한(대표·개별허용·역할).
function canRenameRoom(channel) { return memberHasCap(channel, "renameRoom"); }
// 방 상단 헤더 클릭으로 "방 설정"을 열 수 있는지(대표자 또는 방 이름 변경 권한 보유자).
function canRenameRoomChannel(channel) { return Boolean(channel) && (isChannelOwner(channel) || canRenameRoom(channel)); }
// 방 상단 헤더에 클릭 가능 어포던스(커서·툴팁)를 권한에 맞게 반영한다.
function markRoomNameClickable(el, channel) {
  if (!el) return;
  const clickable = canRenameRoomChannel(channel);
  el.classList.toggle("room-name-clickable", clickable);
  el.title = clickable ? "클릭해서 방 설정 열기" : "";
}
// 방·그룹 추가/삭제/순서 변경 권한(대표·개별허용·역할).
function canManageRooms(channel) { return memberHasCap(channel, "manageRooms"); }
// 공유 글꼴 업로드·삭제 권한(대표·개별허용·역할).
function canManageFont(channel) { return memberHasCap(channel, "manageFont"); }

// ===== 권한 시스템(클라이언트 해석) =====
// 서버 data-store 의 resolveRoomPerms 와 동일한 규칙을 클라이언트에서도 계산한다
// (방 숨김·입력 비활성화·미리보기용). 실제 강제는 서버가 담당한다.
const rolePreview = { active: false, kind: "", id: "" }; // 미리보기: kind 'role'|'user', id

function defaultRoomPerm(type, perm) {
  if (perm === "access") return type !== "log";
  return true;
}

// 명시적 역할집합/유저로 방 권한을 계산. 반환 { access, use }.
function resolveRoomPermsWith(room, roleIds, userId) {
  const perms = room.perms || {};
  const one = (perm) => {
    if (userId) {
      const uo = perms.users && perms.users[userId];
      if (uo && uo[perm] !== undefined) return Boolean(uo[perm]);
    }
    let allow = false, deny = false;
    for (const rid of roleIds || []) {
      const ro = perms.roles && perms.roles[rid];
      if (ro && ro[perm] !== undefined) { if (ro[perm]) allow = true; else deny = true; }
    }
    if (allow) return true;
    if (deny) return false;
    return defaultRoomPerm(room.type, perm);
  };
  return {
    access: one("access"),
    use: one("use"),
    voice: one("voice"),
    sound: one("sound"),
    screen: one("screen"),
  };
}

function rolesOfUser(channel, userId) {
  return (channel.roles || []).filter((r) => (r.memberIds || []).includes(userId)).map((r) => r.id);
}

function isChannelOwnerId(channel, userId) {
  if (!channel || !userId) return false;
  return channel.ownerId === userId || (channel.managerIds || []).includes(userId);
}

// 특정 유저의 방 권한(대표/관리자는 전권).
function roomPermsForUser(channel, room, userId, isAdmin) {
  if (isAdmin || isChannelOwnerId(channel, userId)) return { access: true, use: true, owner: true };
  return { ...resolveRoomPermsWith(room, rolesOfUser(channel, userId), userId), owner: false };
}

// 지금 화면에 적용할 "관점"의 방 권한. 미리보기가 켜져 있으면 그 관점으로 계산한다.
function viewRoomPerms(channel, room) {
  if (rolePreview.active && channel) {
    if (rolePreview.kind === "user") {
      return roomPermsForUser(channel, room, rolePreview.id, false);
    }
    // 역할 미리보기: 그 역할 하나만 가진 일반 멤버 관점.
    return { ...resolveRoomPermsWith(room, [rolePreview.id], null), owner: false };
  }
  if (isChannelOwner(channel)) return { access: true, use: true, owner: true };
  return { ...resolveRoomPermsWith(room, rolesOfUser(channel, state.auth.user?.id), state.auth.user?.id), owner: false };
}

// 방이 현재 관점에서 보이는지(접근 권한).
function canSeeRoom(channel, room) {
  return viewRoomPerms(channel, room).access;
}

// 읽기 전용 방이면 대표자만 쓸 수 있다. 그 외에는 권한 시스템의 사용(use) 권한을 따른다.
function canWriteRoom(channel, room) {
  if (room?.readOnly && !isChannelOwner(channel)) return false;
  return viewRoomPerms(channel, room).use;
}

// 현재 통화 중인 방이 속한 채널·방 객체를 채널 목록에서 찾는다.
function currentCallRoomContext() {
  const cur = state.currentRoom;
  if (!cur) return null;
  for (const channel of state.channels) {
    const room = (channel.rooms || []).find((r) => r.id === cur.id);
    if (room) return { channel, room };
  }
  return null;
}

// 현재 통화방에서 "나"의 실제 권한(미리보기와 무관). 발언/소리공유/화면공유 판정용.
function currentRoomPerms() {
  const ctx = currentCallRoomContext();
  if (!ctx) return null;
  if (isChannelOwner(ctx.channel)) {
    return { access: true, use: true, voice: true, sound: true, screen: true, owner: true };
  }
  const p = resolveRoomPermsWith(ctx.room, rolesOfUser(ctx.channel, state.auth.user?.id), state.auth.user?.id);
  return { ...p, owner: false };
}

// 듣기 금지(스피커 권한 없음) 시 원격 오디오를 음소거한다.
function applyListenBlock(blocked) {
  const next = Boolean(blocked);
  if (state.listenBlocked === next) return;
  state.listenBlocked = next;
  applyRemoteVolumes();
}

// 통화 중 권한이 회수되면 이미 켜져 있던 소리/화면 공유를 강제로 끈다.
function enforceCurrentRoomMediaPerms() {
  const rp = currentRoomPerms();
  if (!rp || rp.owner) return;
  if (rp.sound === false && state.systemSharing) {
    dom.systemAudioToggle.checked = false;
    stopSystemAudio().catch(() => {});
  }
  if (rp.screen === false && state.screenSharing) {
    stopScreenShare().catch(() => {});
  }
}

function reconcileCurrentChannel(preferId) {
  if (preferId && state.channels.some((c) => c.id === preferId)) {
    state.currentChannelId = preferId;
    return;
  }
  if (!state.channels.length) {
    state.currentChannelId = "";
    return;
  }
  if (!state.channels.some((c) => c.id === state.currentChannelId)) {
    // 앱을 켜면 맨 위 채널이 아니라 마지막으로 보던 채널을 연다.
    const last = localStorage.getItem("accordLastChannel");
    state.currentChannelId = state.channels.some((c) => c.id === last) ? last : state.channels[0].id;
  }
}

function channelInitials(name) {
  const trimmed = String(name || "채").trim();
  return trimmed.slice(0, 2) || "채";
}

function renderChannels() {
  renderChannelRail();
  renderChannelHeader();
  renderRooms();
  renderMemberList();
}

function renderChannelRail() {
  if (!dom.channelRail) return;
  dom.channelRail.innerHTML = "";
  // 최상단 DM(홈) 버튼
  const home = document.createElement("button");
  home.className = "channel-icon channel-home" + (state.dm.open ? " active" : "");
  home.dataset.dmHome = "1";
  home.title = "다이렉트 메시지";
  home.innerHTML = `<svg class="dm-home-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.2"/><path d="m3.5 7.5 8.5 6 8.5-6"/></svg>`;
  const unreadTotal = dmUnreadTotal();
  if (unreadTotal > 0) {
    const badge = document.createElement("span");
    badge.className = "channel-unread";
    badge.textContent = unreadTotal > 99 ? "99+" : String(unreadTotal);
    home.append(badge);
  }
  dom.channelRail.append(home);
  const divider = document.createElement("div");
  divider.className = "channel-rail-divider";
  dom.channelRail.append(divider);
  for (const channel of state.channels) {
    const btn = document.createElement("button");
    btn.className = "channel-icon" + (channel.id === state.currentChannelId ? " active" : "");
    btn.dataset.channelId = channel.id;
    btn.title = `${channel.name} (우클릭: 채널 설정)`;
    if (channel.icon) {
      btn.classList.add("has-icon");
      btn.style.backgroundImage = `url("${channel.icon}")`;
    } else {
      btn.textContent = channelInitials(channel.name);
    }
    dom.channelRail.append(btn);
  }
  const add = document.createElement("button");
  add.className = "channel-icon channel-add";
  add.dataset.channelAdd = "1";
  add.title = "채널 만들기 / 코드로 참가";
  add.textContent = "+";
  dom.channelRail.append(add);
}

function renderChannelHeader() {
  const channel = currentChannel();
  if (dom.channelName) dom.channelName.textContent = channel ? channel.name : "채널 없음";
  if (dom.channelMenuButton) dom.channelMenuButton.hidden = !channel;
  if (dom.channelEmpty) dom.channelEmpty.hidden = Boolean(channel);
  if (channel) localStorage.setItem("accordLastChannel", channel.id);
}

// 지금 가운데에 보이는 방(없으면 홈). 통화방은 다른 방도 홈도 안 열었을 때만 보인다.
function viewedRoomId() {
  const b = document.body.classList;
  if (b.contains("chat-open") && !b.contains("chat-side")) return state.activeChat?.roomId || "";
  if (b.contains("memo-open")) return state.memo?.roomId || "";
  if (b.contains("draw-open")) return state.draw?.roomId || "";
  if (b.contains("table-open")) return state.table?.roomId || "";
  if (b.contains("log-open")) return state.activeLog?.roomId || "";
  if (b.contains("ai-open")) return state.ai?.roomId || "";
  if (b.contains("in-call") && !b.contains("home-open")) return state.currentRoom?.id || "";
  return "";
}
// 위 막대: "채널 / 방" (방을 안 열었으면 채널 이름만)
function renderTopCrumb() {
  if (!dom.topCrumb) return;
  const channel = currentChannel();
  const roomId = viewedRoomId();
  const room = roomId ? findRoomInChannels(roomId)?.room : null;
  dom.topCrumb.innerHTML = "";
  dom.topCrumb.append(el("b", "", channel?.name || "Accord"));
  if (room) dom.topCrumb.append(el("span", "top-crumb-sep", "/"), el("span", "", room.name));
}
// 홈으로: 열어 둔 방을 닫는다. 통화 중이면 통화는 그대로 두고 캡슐로 넘긴다.
function goHome() {
  closeChatView();
  closeMemoView();
  closeDrawView();
  closeTableView();
  closeLogView();
  closeAiView();
  document.body.classList.toggle("home-open", Boolean(state.currentRoom));
  renderRooms();
  renderCallCapsule();
}

function renderRooms() {
  if (!dom.roomList) return;
  renderHome();
  renderTopCrumb();
  // 드래그 중에 접속자·안읽음 갱신으로 목록을 새로 그리면 잡고 있던 요소가 바뀌어
  // 드롭이 사라지거나 같은 방이 두 번 직렬화된다. 드래그가 끝난 뒤 한 번 그린다.
  if (state.roomDragHeld) { state.roomRenderPending = true; return; }
  dom.roomList.innerHTML = "";
  const channel = currentChannel();
  // 미리보기 중에는 방 관리 버튼(추가/삭제)도 숨겨 실제 유저 화면처럼 보여준다.
  const owner = Boolean(channel) && canManageRooms(channel) && !rolePreview.active;
  // '+ 방 / + 그룹' 은 스크롤러 밖(.channel-panel 바닥)에 고정된 정적 요소라 보이기만 토글한다.
  if (dom.roomListActions) dom.roomListActions.hidden = !owner;
  if (!channel) return;

  // 미리보기 배너(대표가 특정 역할/유저 관점을 확인 중)
  if (rolePreview.active) dom.roomList.append(buildPreviewBanner(channel));

  const home = el("button", `room-home-row${viewedRoomId() ? "" : " active"}`);
  home.type = "button";
  home.dataset.goHome = "1";
  home.innerHTML = `${uiIcon("home")}<span>홈</span>`;
  dom.roomList.append(home);

  const layout = visibleRoomLayout(channel, normalizedRoomLayout(channel), owner);
  dom.roomList.append(buildRoomTree(channel, layout, owner, "", true));
  if (dom.roomFilterWrap) dom.roomFilterWrap.hidden = channel.rooms.length < 6 && !dom.roomFilter?.value;
  applyRoomFilter();
}

// ===== 빠른 이동 (⌘K) · 메모 찾기 =====
// 방 이름은 바로 거르고, 메모 본문은 서버(memo:search)에 묻는다. 같은 메시지로 방 미리보기 · 이 메모를 가리키는 메모도 받는다.
// 이 섹션의 상태는 init 이후에만 쓰이도록 state 에 둔다(top-level const 는 init 에서 TDZ).
function bindQuickSwitchEvents() {
  document.addEventListener("keydown", (event) => {
    // 맥은 ⌘K 만 쓴다(Ctrl+K 는 편집기에서 줄 끝까지 지우기).
    const mod = /Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (mod && !event.shiftKey && !event.altKey && event.code === "KeyK" && state.auth?.authed) {
      event.preventDefault();
      event.stopPropagation();
      if (dom.quickSwitch.hidden) openQuickSwitch(); else closeQuickSwitch();
    }
  }, true);
  dom.quickSwitchButton?.addEventListener("click", openQuickSwitch);
  dom.quickSwitch?.addEventListener("mousedown", (event) => { if (event.target === dom.quickSwitch) closeQuickSwitch(); });
  dom.quickSwitchInput?.addEventListener("input", () => {
    state.qs.sel = 0;
    renderQuickSwitch();
    clearTimeout(state.qs.timer);
    const q = dom.quickSwitchInput.value.trim();
    if (q.length < 2) { state.qs.results = []; renderQuickSwitch(); }
    if (q.length >= 2) state.qs.timer = setTimeout(() => requestMemoSearch(q), 220);
  });
  dom.quickSwitchInput?.addEventListener("keydown", (event) => {
    const rows = dom.quickSwitchList.querySelectorAll(".qs-row");
    if (event.key === "Escape") { event.preventDefault(); closeQuickSwitch(); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!rows.length) return;
      state.qs.sel = (state.qs.sel + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((row, i) => row.classList.toggle("sel", i === state.qs.sel));
      rows[state.qs.sel]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      rows[state.qs.sel]?.click();
    }
  });
  dom.quickSwitchList?.addEventListener("click", (event) => {
    const row = event.target?.closest?.(".qs-row");
    if (!row) return;
    const channel = currentChannel();
    closeQuickSwitch();
    if (!channel) return;
    if (row.dataset.qsCreate !== undefined) { createMemoNamed(channel, row.dataset.qsCreate); return; }
    const room = channel.rooms.find((r) => r.id === row.dataset.qsRoom);
    if (room) openRoom(room.id, room.type);
  });
  // 방 목록에서 메모 위에 잠깐 머물면 앞부분을 미리 보여 준다.
  dom.roomList?.addEventListener("pointerover", (event) => {
    const head = event.target?.closest?.('.room-item-head[data-room-type="memo"]');
    if (!head || event.pointerType !== "mouse" || head === state.peekHead) return;
    hideRoomPeek();
    state.peekHead = head;
    state.peekTimer = setTimeout(() => {
      if (state.peekHead === head) requestMemoSearch("", head.dataset.roomId);
    }, 550);
  });
  dom.roomList?.addEventListener("pointerleave", hideRoomPeek);
  dom.roomList?.addEventListener("click", (event) => { if (event.target?.closest?.("[data-go-home]")) goHome(); });
  // 메모 편집기에서 [[이름]] 을 누르면(memo-editor 가 accord-wikilink 를 보낸다) 같은 이름의 메모를 연다. 없으면 만든다.
  document.addEventListener("accord-wikilink", (event) => {
    // 방 이름은 32자까지라, 찾을 때도 같은 길이로 잘라야 긴 링크가 누를 때마다 새 메모를 만들지 않는다.
    const name = String(event.detail?.name || "").trim().slice(0, 32);
    const channel = currentChannel();
    if (!name || !channel) return;
    const lower = name.toLowerCase();
    const visible = channel.rooms.filter((r) => canSeeRoom(channel, r));
    const room = visible.find((r) => r.type === "memo" && r.name === name)
      || visible.find((r) => r.type === "memo" && r.name.toLowerCase() === lower)
      || visible.find((r) => r.name.toLowerCase() === lower);
    if (room) openRoom(room.id, room.type);
    else if (canManageRooms(channel)) createMemoNamed(channel, name);
    else setMessage(`“${name}” 메모가 없습니다.`);
  });
  dom.roomList?.addEventListener("pointerdown", hideRoomPeek);
  dom.roomList?.addEventListener("pointerout", (event) => {
    if (state.peekHead && !state.peekHead.contains(event.relatedTarget)) hideRoomPeek();
  });
}
function openQuickSwitch() {
  if (!currentChannel() || !dom.quickSwitch) return;
  state.qs.results = [];
  state.qs.sel = 0;
  dom.quickSwitchInput.value = "";
  dom.quickSwitch.hidden = false;
  renderQuickSwitch();
  dom.quickSwitchInput.focus();
}
function closeQuickSwitch() {
  if (!dom.quickSwitch) return;
  clearTimeout(state.qs.timer);
  dom.quickSwitch.hidden = true;
}
function requestMemoSearch(q, roomId = "") {
  const channel = currentChannel();
  if (!channel) return;
  state.qs.reqId = (state.qs.reqId || 0) + 1;
  sendSocket({ type: "memo:search", reqId: state.qs.reqId, channelId: channel.id, q, roomId });
}
function handleMemoSearchResult(message) {
  if (message.roomId) {
    if (message.roomId === state.homePeekWant) {
      state.homePeekWant = "";
      state.homePreview[message.roomId] = { text: message.results?.[0]?.snippet || "", at: Date.now() };
      renderHome();
    }
    showRoomPeek(message.roomId, message.results?.[0]?.snippet || "");
    return;
  }
  if (message.reqId === state.memoSide?.reqId) { state.memoSide.links = message.results || []; renderMemoSide(); return; }
  if (dom.quickSwitch.hidden || message.q !== dom.quickSwitchInput.value.trim()) return;
  state.qs.results = message.results || [];
  renderQuickSwitch();
}
function renderQuickSwitch() {
  const channel = currentChannel();
  const list = dom.quickSwitchList;
  if (!channel || !list) return;
  const q = dom.quickSwitchInput.value.trim();
  const lower = q.toLowerCase();
  const visible = channel.rooms.filter((r) => canSeeRoom(channel, r));
  const recent = readRecentMemos().map((r) => r.id);
  const byName = q
    ? visible.filter((r) => r.name.toLowerCase().includes(lower))
    : visible.slice().sort((a, b) => (recent.indexOf(a.id) + 1 || 999) - (recent.indexOf(b.id) + 1 || 999));
  const nameIds = new Set(byName.map((r) => r.id));
  const icon = (room) => `<span class="qs-ico t-${room.type}">${uiIcon(room.type)}</span>`;
  const mark = (text) => {
    const at = q ? text.toLowerCase().indexOf(lower) : -1;
    if (at < 0) return escapeHtml(text);
    return `${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(text.slice(at, at + q.length))}</mark>${escapeHtml(text.slice(at + q.length))}`;
  };
  let html = byName.slice(0, 12).map((r) => `<button type="button" class="qs-row" data-qs-room="${r.id}">${icon(r)}<span class="qs-name">${mark(r.name)}</span></button>`).join("");
  const content = state.qs.results.filter((hit) => !nameIds.has(hit.roomId) || q.length >= 2).map((hit) => {
    const room = visible.find((r) => r.id === hit.roomId);
    return room ? `<button type="button" class="qs-row" data-qs-room="${room.id}">${icon(room)}<span class="qs-name">${escapeHtml(room.name)}</span><span class="qs-snip">${mark(hit.snippet.trim())}</span></button>` : "";
  }).join("");
  if (content) html += `<div class="qs-k">메모 내용</div>${content}`;
  if (q && canManageRooms(channel) && !byName.some((r) => r.name === q)) {
    html += `<button type="button" class="qs-row qs-create" data-qs-create="${escapeHtml(q)}"><span class="qs-ico">＋</span><span class="qs-name">새 메모 “${escapeHtml(q)}” 만들기</span></button>`;
  }
  list.innerHTML = html || '<p class="qs-empty">찾는 방이 없습니다.</p>';
  const rows = list.querySelectorAll(".qs-row");
  state.qs.sel = Math.min(state.qs.sel, Math.max(0, rows.length - 1));
  rows[state.qs.sel]?.classList.add("sel");
}
// 이름을 정해 메모를 만들고 바로 연다(방 추가 창과 같은 대기 처리를 쓴다).
function createMemoNamed(channel, name) {
  if (state.pendingRoomAdd) return;
  state.pendingRoomAdd = { channelId: channel.id, type: "memo", known: new Set(channel.rooms.map((room) => room.id)) };
  clearTimeout(state.pendingRoomAddTimer);
  state.pendingRoomAddTimer = setTimeout(() => finishRoomAdd(), 8000);
  sendSocket({ type: "channel:add-room", channelId: channel.id, name: name.slice(0, 32), roomType: "memo", parentGroupId: currentRoomGroupId(channel) });
}
function showRoomPeek(roomId, text) {
  const head = state.peekHead;
  const peek = dom.roomPeek;
  if (!peek || !head || head.dataset.roomId !== roomId) return;
  const lines = text.split("\n").filter((l) => l.trim()).slice(0, 9);
  peek.innerHTML = `<b></b><div class="room-peek-body"></div>`;
  peek.querySelector("b").textContent = head.querySelector(".room-name")?.textContent || "";
  peek.querySelector(".room-peek-body").textContent = lines.join("\n") || "(비어 있음)";
  const zoom = document.body.offsetWidth / document.body.getBoundingClientRect().width || 1;
  const rect = head.getBoundingClientRect();
  peek.style.left = `${(rect.right + 10) * zoom}px`;
  peek.style.top = `${Math.max(8, rect.top * zoom - 6)}px`;
  peek.hidden = false;
}
function hideRoomPeek() {
  clearTimeout(state.peekTimer);
  state.peekHead = null;
  if (dom.roomPeek) dom.roomPeek.hidden = true;
}

// ===== 메모 옆 칸: 목차 · 이 메모를 가리키는 메모 =====
// 오른쪽 멤버 칸 위에 붙는다. 목차는 지금 글에서 바로 뽑고, 가리키는 메모는 서버에 "[[방이름" 으로 찾는다(방이 바뀔 때만).
function scheduleMemoSide() {
  clearTimeout(state.memoSideTimer);
  state.memoSideTimer = setTimeout(renderMemoSide, 250);
}
function memoOutline(text) {
  const out = [];
  let fenced = false;
  let offset = 0;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const h = !fenced && /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) out.push({ level: h[1].length, text: h[2], offset });
    offset += line.length + 1;
  }
  return out;
}
function renderMemoSide() {
  if (!dom.memberList) return;
  dom.memberList.querySelector(".memo-side")?.remove();
  const m = state.memo;
  const channel = currentChannel();
  const open = Boolean(m && channel && document.body.classList.contains("memo-open"));
  dom.memberList.classList.toggle("solo-memo", open && (channel.members || []).length <= 1);
  if (!open) { state.memoSide = null; return; }
  const room = channel.rooms.find((r) => r.id === m.roomId);
  if (!room) return;
  if (state.memoSide?.roomId !== room.id || state.memoSide.name !== room.name) {
    state.qs.reqId = (state.qs.reqId || 0) + 1;
    state.memoSide = { roomId: room.id, name: room.name, reqId: state.qs.reqId, links: null };
    sendSocket({ type: "memo:search", reqId: state.memoSide.reqId, channelId: channel.id, q: `[[${room.name}` });
    // 서버가 횟수 제한으로 버렸으면 다시 묻는다.
    const reqId = state.memoSide.reqId;
    setTimeout(() => { if (state.memoSide?.reqId === reqId && state.memoSide.links === null) { state.memoSide = null; renderMemoSide(); } }, 1500);
  }
  const side = el("div", "memo-side");
  const outline = memoOutline(m.pane.controller?.getText() || m.doc || "");
  side.append(el("div", "member-head", "목차"));
  if (!outline.length) side.append(el("p", "memo-side-empty", "# 제목을 쓰면 여기에 목차가 생깁니다."));
  for (const h of outline.slice(0, 40)) {
    const b = el("button", `memo-side-row h${h.level}`, h.text);
    b.type = "button";
    b.dataset.memoJump = String(h.offset);
    side.append(b);
  }
  // 서버는 "[[이름" 으로 찾으니 [[이름록]] 같은 다른 이름은 여기서 거른다.
  // shortcut: 서버가 메모마다 첫 일치 줄만 주므로 같은 메모에 [[이름록]] 이 먼저 나오면 놓친다. 정확히 하려면 서버가 링크 목록을 뽑아야 한다.
  const linkTo = ["]]", "|", "#"].map((end) => `[[${room.name}${end}`);
  const links = (state.memoSide.links || []).filter((hit) => hit.roomId !== room.id && linkTo.some((t) => hit.snippet.includes(t)));
  side.append(el("div", "member-head", "이 메모를 가리키는 메모"));
  if (state.memoSide.links === null) side.append(el("p", "memo-side-empty", "찾는 중…"));
  else if (!links.length) side.append(el("p", "memo-side-empty", `다른 메모에 [[${room.name}]] 을 쓰면 여기에 나옵니다.`));
  for (const hit of links) {
    const r = channel.rooms.find((x) => x.id === hit.roomId);
    if (!r) continue;
    const b = el("button", "memo-side-row link");
    b.type = "button";
    b.dataset.memoLink = r.id;
    b.append(el("b", "", `📝 ${r.name}`), el("small", "", hit.snippet.trim()));
    side.append(b);
  }
  dom.memberList.prepend(side);
}

// ===== 통화로 부르기 =====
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

// ===== 채널 홈 =====
// 방을 하나도 안 열었을 때 가운데에 보이는 화면. 서버에 따로 묻지 않고 이미 가진 것(최근 연 메모 · 접속 현황 · 안 읽음)만 쓴다.
function readRecentMemos() {
  try { return JSON.parse(localStorage.getItem("accordRecentMemos") || "[]").filter((r) => r && r.id); } catch { return []; }
}
function rememberRecentMemo(roomId) {
  const list = readRecentMemos().filter((r) => r.id !== roomId);
  list.unshift({ id: roomId, at: Date.now() });
  localStorage.setItem("accordRecentMemos", JSON.stringify(list.slice(0, 30)));
}
function agoText(at) {
  const min = Math.floor((Date.now() - at) / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  if (min < 1440) return `${Math.floor(min / 60)}시간 전`;
  return `${Math.floor(min / 1440)}일 전`;
}
function renderHome() {
  const home = dom.mainHome;
  if (!home) return;
  const channel = currentChannel();
  home.classList.toggle("has-home", Boolean(channel));
  if (!channel) {
    home.innerHTML = '<div class="main-empty-mark">A</div><p>왼쪽에서 채널을 고르거나 만드세요.</p>';
    return;
  }
  const rooms = new Map(channel.rooms.filter((r) => canSeeRoom(channel, r)).map((r) => [r.id, r]));
  const me = state.auth.user?.id || "";
  const member = (userId, name) => channel.members?.find((m) => m.id === userId) || { displayName: name };
  const faces = (people) => `<span class="home-faces">${people.slice(0, 5).map((p) => `<span class="home-face" data-face-user="${escapeHtml(p.userId || "")}" data-face-name="${escapeHtml(p.name || "")}"></span>`).join("")}</span>`;
  const row = (room, text, meta, attr = `data-home-open="${room.id}"`) => `<button type="button" class="home-row t-${room.type}" ${attr}><span class="home-row-ico">${uiIcon(room.type)}</span><span class="home-row-tx">${text}</span><span class="home-row-m">${meta}</span></button>`;

  // 왼쪽 큰 칸: 최근 연 메모 탭 + 고른 메모 앞부분 미리보기. 내용은 서버에 앞부분만 물어 잠깐 기억한다.
  const recent = readRecentMemos().filter((r) => rooms.has(r.id)).slice(0, 4);
  state.homeSel ||= {};
  state.homePreview ||= {};
  const selId = recent.some((r) => r.id === state.homeSel[channel.id]) ? state.homeSel[channel.id] : recent[0]?.id;
  let desk;
  if (!selId) {
    desk = '<div class="home-card home-desk"><p class="home-empty">아직 연 메모가 없습니다. 메모를 열면 여기서 이어서 쓸 수 있습니다.</p></div>';
  } else {
    const sel = rooms.get(selId);
    const cached = state.homePreview[selId];
    // 서버가 횟수 제한으로 버릴 수 있으니 3초가 지나면 다시 묻는다.
    // 옛 미리보기는 새 내용이 올 때까지 그대로 보여 준다(깜빡임 없이 바뀜).
    const stale = !cached || cached.at < (state.homeStaleAt || 0) || Date.now() - cached.at > 60000;
    if (stale && (state.homePeekWant !== selId || Date.now() - state.homePeekAt > 3000)) {
      state.homePeekWant = selId;
      state.homePeekAt = Date.now();
      requestMemoSearch("", selId);
    }
    const text = cached?.text ?? "";
    const todo = (text.match(/^\s*[-*] \[[ xX]\]/gm) || []).length;
    const done = (text.match(/^\s*[-*] \[[xX]\]/gm) || []).length;
    const at = recent.find((r) => r.id === selId)?.at;
    desk = `<div class="home-card home-desk">
      <div class="home-dtabs">${recent.map((r) => `<button type="button" class="home-dtab t-memo${r.id === selId ? " on" : ""}" data-home-tab="${r.id}">${uiIcon("memo")}<span>${escapeHtml(rooms.get(r.id).name)}</span></button>`).join("")}</div>
      <div class="home-pv" data-home-open="${selId}"><h3>${escapeHtml(sel.name)}</h3><div class="home-pv-meta">${at ? `${agoText(at)} 열어 봄` : ""}</div><div class="home-pv-md markdown-body">${cached ? (text.trim() ? renderMarkdown(text) : '<p class="home-empty">빈 메모입니다.</p>') : '<p class="home-empty">불러오는 중…</p>'}</div></div>
      <div class="home-dk-foot">${todo && text.length < 600 ? `<span class="home-prog"><i style="--w:${Math.round((done / todo) * 100)}%"></i>할 일 ${todo}개 중 ${done}개 완료</span>` : "<span></span>"}<button type="button" class="home-go" data-home-open="${selId}">이어서 쓰기</button></div>
    </div>`;
  }

  // 통화 칸: 내가 통화 중 / 남이 통화 중 / 아무도 없음
  const voices = [...rooms.values()].filter((r) => r.type === "voice");
  const live = voices.filter((r) => (state.presence[r.id] || []).length && r.id !== state.currentRoom?.id);
  let callCard;
  if (state.currentRoom?.channelId === channel.id) {
    const r = state.currentRoom;
    const people = state.presence[r.id] || [];
    callCard = `<div class="home-card live"><div class="home-card-k live-k">통화 중 — 나도 들어가 있음</div><div class="home-callrow"><div><h4>${escapeHtml(r.name)}</h4><small>${escapeHtml(callCapsuleTime())} · ${people.length}명</small></div>${faces(people)}<button type="button" class="home-join" data-home-call="1">통화 화면</button></div></div>`;
  } else if (live.length) {
    const r = live[0];
    const people = state.presence[r.id];
    callCard = `<div class="home-card live"><div class="home-card-k live-k">지금 통화 중</div><div class="home-callrow"><div><h4>${escapeHtml(r.name)}</h4><small>${escapeHtml(people.map((p) => p.name).join(", "))}</small></div>${faces(people)}<button type="button" class="home-join solid" data-home-open="${r.id}">참가</button></div>${live.slice(1).map((x) => row(x, `<b>${escapeHtml(x.name)}</b> ${escapeHtml(state.presence[x.id].map((p) => p.name).join(", "))}`, "참가")).join("")}</div>`;
  } else {
    callCard = `<div class="home-card"><div class="home-card-k t-voice">${uiIcon("voice")}통화</div><div class="home-callrow"><span class="home-empty">지금 통화 중인 방이 없습니다.</span>${voices[0] ? `<button type="button" class="home-join" data-home-open="${voices[0].id}">${escapeHtml(voices[0].name)}에서 시작</button>` : ""}</div></div>`;
  }

  const unread = [...rooms.values()].filter((r) => state.chatUnread[r.id]);
  const unreadBody = unread.map((r) => row(r, `<b>${escapeHtml(r.name)}</b>`, `<span class="home-n2">${state.chatMentions[r.id] ? "@" : state.chatUnread[r.id]}</span>`)).join("")
    || '<p class="home-empty">다 읽었습니다.</p>';

  const viewing = [];
  for (const r of rooms.values()) {
    if (r.type === "voice") continue;
    for (const p of state.presence[r.id] || []) if (p.userId !== me) viewing.push(`<button type="button" class="home-row" data-home-open="${r.id}">${faces([p])}<span class="home-row-tx"><b>${escapeHtml(p.name)}</b> · ${escapeHtml(r.name)} 보는 중</span><span class="home-row-m">같이 보기</span></button>`);
  }

  const online = new Set(state.online || []);
  const onlineCount = (channel.members || []).filter((m) => online.has(m.id)).length;
  home.innerHTML = `<div class="home">
    <div class="home-top"><h2>${escapeHtml(channel.name)}</h2><span>온라인 ${onlineCount}명 · 방 ${rooms.size}개</span></div>
    <div class="home-grid">
      ${desk}
      <div class="home-side">
        ${callCard}
        <div class="home-card"><div class="home-card-k t-chat">${uiIcon("chat")}안 읽은 메시지${unread.length ? `<em>${unread.reduce((n, r) => n + state.chatUnread[r.id], 0)}개</em>` : ""}</div>${unreadBody}</div>
        ${viewing.length ? `<div class="home-card"><div class="home-card-k">다른 사람이 보는 곳</div>${viewing.slice(0, 6).join("")}</div>` : ""}
      </div>
    </div>
  </div>`;
  home.querySelectorAll(".home-face").forEach((f) => { f.title = f.dataset.faceName; setAvatar(f, member(f.dataset.faceUser, f.dataset.faceName)); });
}
// 방 이름 거르기: 그려 둔 목록에서 안 맞는 방을 숨기고, 맞는 방이 든 그룹은 펼쳐 보인다(접힘 상태는 안 바꾼다).
function applyRoomFilter() {
  const q = (dom.roomFilter?.value || "").trim().toLowerCase();
  dom.roomList.classList.toggle("filtering", Boolean(q));
  if (dom.roomFilterCount) dom.roomFilterCount.textContent = "";
  if (!q) return;
  let hits = 0;
  for (const item of dom.roomList.querySelectorAll(".room-item")) {
    const match = (item.querySelector(".room-name")?.textContent || "").toLowerCase().includes(q);
    item.hidden = !match;
    if (match) hits += 1;
  }
  for (const group of [...dom.roomList.querySelectorAll(".room-group")].reverse()) {
    const any = group.querySelector(".room-item:not([hidden])");
    group.hidden = !any;
    const kids = group.querySelector(".room-group-rooms");
    if (kids && any) kids.hidden = false;
  }
  if (dom.roomFilterCount) dom.roomFilterCount.textContent = String(hits);
}

function legacyRoomLayout(channel) {
  const groups = Array.isArray(channel.roomGroups) ? channel.roomGroups : [];
  const groupIds = new Set(groups.map((group) => group.id));
  const groupedRooms = new Map(groups.map((group) => [group.id, []]));
  const root = [];
  for (const room of channel.rooms || []) {
    if (groupIds.has(room.groupId)) groupedRooms.get(room.groupId).push({ kind: "room", id: room.id });
    else root.push({ kind: "room", id: room.id });
  }
  for (const group of groups) {
    root.push({ kind: "group", id: group.id, children: groupedRooms.get(group.id) || [] });
  }
  return root;
}

// roomLayout 이 없는 기존 채널은 예전 groupId 배열 순서를 그대로 트리로 바꿔 보여 준다.
// 잘못되거나 일부만 들어온 layout 때문에 방/그룹이 사라지지 않도록 누락 항목은 루트에 보충한다.
function normalizedRoomLayout(channel) {
  const rooms = Array.isArray(channel.rooms) ? channel.rooms : [];
  const groups = Array.isArray(channel.roomGroups) ? channel.roomGroups : [];
  const raw = channel.roomLayout;
  if (!Array.isArray(raw) || (!raw.length && (rooms.length || groups.length))) return legacyRoomLayout(channel);

  const roomIds = new Set(rooms.map((room) => room.id));
  const groupIds = new Set(groups.map((group) => group.id));
  const seenRooms = new Set();
  const seenGroups = new Set();
  const groupNodes = new Map();
  const normalize = (nodes, ancestors = new Set()) => {
    const result = [];
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (node?.kind === "room" && roomIds.has(node.id) && !seenRooms.has(node.id)) {
        seenRooms.add(node.id);
        result.push({ kind: "room", id: node.id });
      } else if (node?.kind === "group" && groupIds.has(node.id) && !seenGroups.has(node.id) && !ancestors.has(node.id)) {
        seenGroups.add(node.id);
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(node.id);
        const normalized = { kind: "group", id: node.id, children: normalize(node.children, nextAncestors) };
        groupNodes.set(node.id, normalized);
        result.push(normalized);
      }
    }
    return result;
  };
  const layout = normalize(raw);

  // 서버 갱신 중 생긴 부분 layout도 안전하게 표시한다. 기존 그룹 관계는 가능한 한 유지한다.
  for (const group of groups) {
    if (seenGroups.has(group.id)) continue;
    const node = { kind: "group", id: group.id, children: [] };
    seenGroups.add(group.id);
    groupNodes.set(group.id, node);
    layout.push(node);
  }
  for (const room of rooms) {
    if (seenRooms.has(room.id)) continue;
    const node = { kind: "room", id: room.id };
    const parent = groupNodes.get(room.groupId);
    if (parent) parent.children.push(node);
    else layout.push(node);
    seenRooms.add(room.id);
  }
  return layout;
}

function visibleRoomLayout(channel, layout, owner) {
  const roomsById = new Map((channel.rooms || []).map((room) => [room.id, room]));
  const filter = (nodes) => {
    const result = [];
    for (const node of nodes || []) {
      if (node.kind === "room") {
        const room = roomsById.get(node.id);
        if (room && canSeeRoom(channel, room)) result.push(node);
      } else if (node.kind === "group") {
        const children = filter(node.children);
        // 일반 멤버에게는 보이는 자손 방이 없는 그룹 전체를 숨긴다.
        if (owner || children.length) result.push({ kind: "group", id: node.id, children });
      }
    }
    return result;
  };
  return filter(layout);
}

function countLayoutRooms(nodes) {
  let count = 0;
  for (const node of nodes || []) count += node.kind === "room" ? 1 : countLayoutRooms(node.children);
  return count;
}

function fillRoomParentSelect(select, channel, selectedId = "") {
  if (!select || !channel) return;
  select.innerHTML = "";
  const root = document.createElement("option");
  root.value = "";
  root.textContent = "최상위";
  select.append(root);
  const groupsById = new Map((channel.roomGroups || []).map((group) => [group.id, group]));
  const appendGroups = (nodes, depth = 0) => {
    for (const node of nodes || []) {
      if (node.kind !== "group") continue;
      const group = groupsById.get(node.id);
      if (!group) continue;
      const option = document.createElement("option");
      option.value = group.id;
      option.textContent = `${"\u00a0\u00a0".repeat(depth)}${depth ? "↳ " : ""}${group.name}`;
      select.append(option);
      appendGroups(node.children, depth + 1);
    }
  };
  appendGroups(normalizedRoomLayout(channel));
  select.value = [...select.options].some((option) => option.value === selectedId) ? selectedId : "";
}

function buildRoomTree(channel, nodes, owner, parentGroupId, root = false) {
  const body = document.createElement("div");
  body.className = `room-group-rooms room-tree-children${root ? " room-tree-root" : ""}`;
  body.dataset.roomTreeParent = parentGroupId || "";
  const roomsById = new Map((channel.rooms || []).map((room) => [room.id, room]));
  const groupsById = new Map((channel.roomGroups || []).map((group) => [group.id, group]));
  for (const node of nodes || []) {
    if (node.kind === "room") {
      const room = roomsById.get(node.id);
      if (room) body.append(buildRoomItem(channel, room, owner));
    } else if (node.kind === "group") {
      const group = groupsById.get(node.id);
      if (group) body.append(buildRoomGroup(channel, group, node.children || [], owner));
    }
  }
  if (owner && !(nodes || []).length) {
    body.append(el("div", `room-group-empty room-tree-empty${root ? " room-root-empty" : ""}`,
      root ? "그룹 없이 두기" : "비어 있음 · 방을 끌어다 놓으세요"));
  }
  return body;
}

function roomGroupCollapseKey(channelId, groupId) {
  return `${channelId}:${groupId}`;
}

function isRoomGroupCollapsed(channelId, groupId) {
  return state.collapsedRoomGroups.has(roomGroupCollapseKey(channelId, groupId));
}

function toggleRoomGroup(channelId, groupId) {
  const key = roomGroupCollapseKey(channelId, groupId);
  if (state.collapsedRoomGroups.has(key)) state.collapsedRoomGroups.delete(key);
  else state.collapsedRoomGroups.add(key);
  try { localStorage.setItem("accordCollapsedRoomGroups", JSON.stringify([...state.collapsedRoomGroups])); } catch {}
  renderRooms();
}

function buildRoomGroup(channel, group, children, owner) {
  const section = document.createElement("section");
  section.className = "room-group room-tree-node";
  section.dataset.roomGroupId = group.id;
  section.dataset.roomNodeKind = "group";
  section.dataset.roomNodeId = group.id;
  if (owner) section.classList.add("room-group-draggable");
  const collapsed = isRoomGroupCollapsed(channel.id, group.id);
  if (collapsed) section.classList.add("collapsed");

  const head = document.createElement("div");
  head.className = "room-group-head";
  const toggle = document.createElement("button");
  toggle.className = "room-group-toggle";
  toggle.dataset.roomGroupToggle = group.id;
  toggle.dataset.channelId = channel.id;
  toggle.setAttribute("aria-expanded", String(!collapsed));
  if (owner) toggle.title = "드래그해 그룹 위치 변경";
  toggle.innerHTML = `<span class="room-group-caret" aria-hidden="true">▾</span><span class="room-group-name"></span><span class="room-group-count">${countLayoutRooms(children)}</span>`;
  toggle.querySelector(".room-group-name").textContent = group.name;
  head.append(toggle);
  if (owner) {
    const add = document.createElement("button");
    add.className = "room-group-action add";
    add.dataset.roomGroupAddRoom = group.id;
    add.title = "이 그룹에 방 만들기";
    add.textContent = "+";
    const rename = document.createElement("button");
    rename.className = "room-group-action";
    rename.dataset.roomGroupRename = group.id;
    rename.title = "그룹 이름 변경";
    rename.textContent = "✎";
    const del = document.createElement("button");
    del.className = "room-group-action danger";
    del.dataset.roomGroupDelete = group.id;
    del.title = "그룹 삭제 (내용은 상위 위치로 이동)";
    del.textContent = "×";
    head.append(add, rename, del);
  }
  section.append(head);

  const body = buildRoomTree(channel, children, owner, group.id);
  body.hidden = collapsed;
  section.append(body);
  return section;
}

function buildRoomItem(channel, room, owner) {
  const meta = ROOM_TYPE_META[room.type] || ROOM_TYPE_META.voice;
  const item = document.createElement("div");
  item.className = `room-item room-tree-node t-${room.type}`;
  item.dataset.roomNodeKind = "room";
  item.dataset.roomNodeId = room.id;
  if (owner) item.classList.add("room-draggable");
  if (state.currentRoom?.id === room.id) item.classList.add("active");
  if (state.activeChat?.roomId === room.id) item.classList.add("active");
  if (memoPaneOf(room.id)) item.classList.add("active");
  if (state.draw?.roomId === room.id) item.classList.add("active");
  if (state.table?.roomId === room.id) item.classList.add("active");
  if (state.activeLog?.roomId === room.id) item.classList.add("active");

  const head = document.createElement("button");
  head.className = "room-item-head";
  head.dataset.roomId = room.id;
  head.dataset.roomType = room.type;
  const icon = document.createElement("span");
  icon.className = "room-icon";
  icon.innerHTML = uiIcon(room.type);
  icon.title = meta.label;
  const name = document.createElement("span");
  name.className = "room-name";
  name.textContent = room.name;
  head.append(icon, name);
  if (state.activeChat?.roomId === room.id && memoSessions().length) head.title = "한 번 더 누르면 채팅만 크게 보기";

  // 지금 내가 실제로 접속(음성)해 있는 방을 거슬리지 않게 표시한다.
  // 채팅·메모 등 다른 방을 열어 봐도 음성방 접속은 유지되므로, 파란 active(=보는 방)와
  // 구분해 초록 '여기' 칩으로 어디에 있는지 한눈에 알 수 있게 한다.
  if (state.currentRoom?.id === room.id) {
    item.classList.add("here");
    const here = document.createElement("span");
    here.className = "room-here";
    here.textContent = "여기";
    here.title = "지금 이 방에 접속해 있습니다";
    head.append(here);
  }

  // 통화방뿐 아니라 채팅·메모·그림판·로그방을 지금 보고 있는 사람도 방 옆에 표시해
  // 다른 사람이 어디에 있는지 알 수 있게 한다.
  // 들어와 있는 사람은 이름 줄 대신 작은 얼굴로 보인다(통화방 = 통화 중, 그 외 = 보는 중).
  const occupants = state.presence[room.id] || [];
  if (occupants.length) {
    const faces = el("span", "room-faces");
    faces.title = `${occupants.map((o) => o.name).join(", ")} ${room.type === "voice" ? "통화 중" : "보는 중"}`;
    for (const occ of occupants.slice(0, 4)) {
      const face = el("span", "room-face");
      setAvatar(face, channel.members?.find((m) => m.id === occ.userId) || { displayName: occ.name });
      faces.append(face);
    }
    if (occupants.length > 4) faces.append(el("span", "room-faces-more", `+${occupants.length - 4}`));
    head.append(faces);
  }
  if (isRoomMuted(room.id)) {
    const mute = document.createElement("span");
    mute.className = "room-muted";
    mute.textContent = "🔕";
    mute.title = "이 방의 알림음이 꺼져 있습니다";
    head.append(mute);
  }
  const unread = room.type === "chat" ? (state.chatUnread[room.id] || 0) : 0;
  const mentions = room.type === "chat" ? (state.chatMentions[room.id] || 0) : 0;
  if (unread > 0 && state.activeChat?.roomId !== room.id) {
    const badge = document.createElement("span");
    badge.className = "room-unread" + (mentions > 0 ? " mention" : "");
    badge.textContent = mentions > 0 ? "@" : (unread > 99 ? "99+" : String(unread));
    badge.title = mentions > 0 ? `나를 맨션한 메시지 ${mentions}개` : `읽지 않은 메시지 ${unread}개`;
    head.append(badge);
  }
  if (owner) {
    const del = document.createElement("button");
    del.className = "room-del";
    del.dataset.roomDelete = room.id;
    del.dataset.channelId = channel.id;
    del.title = "방 삭제";
    del.textContent = "×";
    head.append(del);
  }
  item.append(head);
  return item;
}

function renderMemberList() {
  if (!dom.memberList) return;
  const channel = currentChannel();
  if (!channel) {
    dom.memberList.hidden = true;
    dom.memberList.innerHTML = "";
    return;
  }
  dom.memberList.hidden = false;
  dom.memberList.innerHTML = "";
  const online = new Set(state.online || []);
  const members = (channel.members || []).slice().sort((a, b) => {
    const ao = online.has(a.id) ? 0 : 1;
    const bo = online.has(b.id) ? 0 : 1;
    if (ao !== bo) return ao - bo;
    return String(a.displayName || "").localeCompare(String(b.displayName || ""));
  });
  const onlineCount = members.filter((m) => online.has(m.id)).length;

  const head = document.createElement("div");
  head.className = "member-head";
  head.textContent = `멤버 · ${onlineCount}/${members.length} 접속`;
  dom.memberList.append(head);

  const owner = isChannelOwner(channel);
  const creator = isChannelCreator(channel);
  const myId = state.auth.user?.id;
  for (const member of members) {
    const isOnline = online.has(member.id);
    const row = document.createElement("div");
    row.className = "member-row" + (isOnline ? "" : " offline");
    row.dataset.profileUser = member.id;

    const avatar = document.createElement("span");
    avatar.className = "account-avatar small";
    setAvatar(avatar, member);
    const dot = document.createElement("span");
    dot.className = "member-dot" + (isOnline ? " online" : "");
    avatar.append(dot);

    const info = document.createElement("div");
    info.className = "member-info";
    const name = document.createElement("b");
    name.textContent = member.displayName || `유저#${member.code}`;
    if (member.isCreator) {
      name.append(" ", makeBadge("창설자"));
    } else if (member.isManager) {
      name.append(" ", makeBadge("대표"));
    }
    const code = document.createElement("em");
    code.textContent = `#${member.code}`;
    info.append(name, code);

    row.append(avatar, info);

    const actions = document.createElement("div");
    actions.className = "member-actions";
    // 통화 중이면 같은 채널에서 접속해 있는(통화엔 없는) 사람을 통화로 부를 수 있다.
    const call = state.currentRoom;
    if (call && call.channelId === channel.id && isOnline && member.id !== myId
      && !(state.presence[call.id] || []).some((p) => p.userId === member.id)) {
      const rang = Date.now() - (state.rang?.[member.id] || 0) < 20000;
      const ring = el("button", "member-action-btn ring", rang ? "부름 보냄" : "부르기");
      ring.type = "button";
      ring.disabled = rang;
      ring.dataset.ringUser = member.id;
      ring.title = `${call.name} 통화로 부르기`;
      actions.append(ring);
    }
    // 창설자(또는 관리자)만 공동대표 지정/해제
    if (creator && !member.isCreator) {
      const mgr = document.createElement("button");
      mgr.className = "member-action-btn";
      mgr.dataset.managerUserId = member.id;
      mgr.dataset.managerValue = member.isManager ? "0" : "1";
      mgr.textContent = member.isManager ? "대표 해제" : "대표 지정";
      actions.append(mgr);
    }
    if (owner && !member.isCreator && member.id !== myId) {
      const kick = document.createElement("button");
      kick.className = "member-action-btn kick";
      kick.dataset.kickUserId = member.id;
      kick.title = "채널에서 내보내기";
      kick.textContent = "내보내기";
      actions.append(kick);
    }
    if (actions.childElementCount) row.append(actions);
    dom.memberList.append(row);
  }
  renderMemoSide();
}

function makeBadge(text) {
  const badge = document.createElement("span");
  badge.className = "owner-badge";
  badge.textContent = text;
  return badge;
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

// ===== 권한 미리보기 · 역할/권한 관리 모달 =====
function escapeHtml(str) { return escapeHtmlText(str); }

function previewTargetName(channel) {
  if (!channel) return "";
  if (rolePreview.kind === "role") {
    const role = (channel.roles || []).find((r) => r.id === rolePreview.id);
    return role ? role.name : "(삭제된 역할)";
  }
  const m = (channel.members || []).find((u) => u.id === rolePreview.id);
  return m ? (m.displayName || `유저#${m.code}`) : "(알 수 없는 유저)";
}

function buildPreviewBanner(channel) {
  const bar = document.createElement("div");
  bar.className = "preview-banner";
  const label = document.createElement("span");
  const kindText = rolePreview.kind === "role" ? "역할" : "유저";
  label.innerHTML = `👁 미리보기 · <b>${escapeHtml(previewTargetName(channel))}</b> ${kindText} 관점`;
  const stop = document.createElement("button");
  stop.className = "preview-stop";
  stop.textContent = "미리보기 종료";
  stop.dataset.previewStop = "1";
  bar.append(label, stop);
  return bar;
}

function startRolePreview(kind, id) {
  rolePreview.active = true;
  rolePreview.kind = kind;
  rolePreview.id = id;
  closePermsModal();
  renderRooms();
}

function stopRolePreview() {
  rolePreview.active = false;
  rolePreview.kind = "";
  rolePreview.id = "";
  renderRooms();
}

let permsModalEl = null;
const permsState = { tab: "roles", roomId: "", selectedRoleId: "" };

function permsChannel() {
  return currentChannel();
}

function openPermsModal(focusRoomId) {
  const channel = permsChannel();
  if (!channel || !isChannelOwner(channel)) return;
  if (focusRoomId) { permsState.tab = "rooms"; permsState.roomId = focusRoomId; }
  if (!permsState.roomId || !channel.rooms.some((r) => r.id === permsState.roomId)) {
    permsState.roomId = channel.rooms[0]?.id || "";
  }
  ensurePermsModal();
  permsModalEl.hidden = false;
  renderPermsModal();
}
function closePermsModal() { if (permsModalEl) permsModalEl.hidden = true; }

function ensurePermsModal() {
  if (permsModalEl) return;
  permsModalEl = document.createElement("div");
  permsModalEl.className = "modal-backdrop";
  permsModalEl.id = "permsModal";
  permsModalEl.hidden = true;
  permsModalEl.innerHTML = `
    <div class="modal perms-modal" role="dialog" aria-modal="true">
      <header class="modal-head">
        <h2>역할 · 권한 관리</h2>
        <button class="ghost small" data-perms-close="1">닫기</button>
      </header>
      <div class="perms-tabs">
        <button class="perms-tab" data-perms-tab="roles">역할</button>
        <button class="perms-tab" data-perms-tab="members">멤버</button>
        <button class="perms-tab" data-perms-tab="rooms">방별 권한</button>
        <button class="perms-tab" data-perms-tab="preview">미리보기</button>
      </div>
      <div class="modal-body perms-body"></div>
    </div>`;
  document.body.append(permsModalEl);
  permsModalEl.addEventListener("click", onPermsModalClick);
  permsModalEl.addEventListener("change", onPermsModalChange);
  // 새 역할 이름에서 Enter 로 바로 생성.
  permsModalEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target?.closest?.("[data-role-new]")) return;
    e.preventDefault();
    createRoleFromInput();
  });
}

function createRoleFromInput() {
  const channel = permsChannel();
  if (!channel) return;
  const input = permsModalEl.querySelector("[data-role-new]");
  const name = (input?.value || "").trim();
  sendSocket({ type: "channel:create-role", channelId: channel.id, name: name || "새 역할" });
  if (input) input.value = "";
}

function renderPermsModal() {
  if (!permsModalEl || permsModalEl.hidden) return;
  const channel = permsChannel();
  if (!channel) { closePermsModal(); return; }
  permsModalEl.querySelectorAll(".perms-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.permsTab === permsState.tab);
  });
  const body = permsModalEl.querySelector(".perms-body");
  body.innerHTML = "";
  if (permsState.tab === "roles") body.append(buildRolesPane(channel));
  else if (permsState.tab === "members") body.append(buildMembersPane(channel));
  else if (permsState.tab === "rooms") body.append(buildRoomPermsPane(channel));
  else body.append(buildPreviewPane(channel));
}

// 권한 항목 설명(역할 탭·멤버 탭 공용).
const CAP_META = {
  addEmoji: { icon: "➕", name: "커스텀 이모지 추가", short: "이모지 추가", desc: "채널에 새 이모지를 업로드할 수 있어요." },
  removeEmoji: { icon: "🗑", name: "커스텀 이모지 삭제", short: "이모지 삭제", desc: "채널에 등록된 이모지를 지울 수 있어요." },
  useEmoji: { icon: "😀", name: "커스텀 이모지 사용", short: "이모지 사용", desc: "채팅에 커스텀 이모지를 넣을 수 있어요.", gate: "emojiUseRestricted" },
  attachFile: { icon: "📎", name: "파일·이미지 첨부", short: "파일 첨부", desc: "채팅에 파일·이미지를 올릴 수 있어요.", gate: "attachRestricted" },
  renameRoom: { icon: "✏️", name: "방 이름 변경", short: "방 이름", desc: "채널의 방 이름을 바꿀 수 있어요." },
  manageFont: { icon: "🅰", name: "공유 글꼴 관리", short: "글꼴 관리", desc: "메모장 공유 글꼴을 올리고 지울 수 있어요." },
  manageRooms: { icon: "🗄", name: "방·그룹 관리", short: "방 관리", desc: "방과 그룹을 추가·삭제하고 순서를 바꿀 수 있어요. 방을 지우면 저장된 내용도 함께 사라져요." },
};
const CAP_KEYS = ["addEmoji", "removeEmoji", "useEmoji", "attachFile", "renameRoom", "manageFont", "manageRooms"];

// 스위치형 권한 카드(제목 + 설명 + 오른쪽 토글). data 속성은 호출부에서 지정한다.
function buildPermCard({ title, desc, checked, badge, dim, dataset }) {
  const card = document.createElement("label");
  card.className = "perm-card" + (dim ? " dim" : "");
  const textBox = document.createElement("div");
  textBox.className = "perm-card-text";
  const t = document.createElement("b");
  t.textContent = title;
  textBox.append(t);
  if (badge) {
    const bd = document.createElement("span");
    bd.className = "perm-badge";
    bd.textContent = badge;
    t.append(bd);
  }
  if (desc) textBox.append(el("span", "", desc));
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "perm-switch";
  input.checked = !!checked;
  for (const [k, v] of Object.entries(dataset || {})) input.dataset[k] = v;
  card.append(textBox, input);
  return card;
}

// --- 역할 관리 탭: 왼쪽 역할 목록 + 오른쪽 상세(디스코드식 마스터·디테일) ---
function buildRolesPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";
  const roles = channel.roles || [];

  const selId = permsState.selectedRoleId && roles.some((r) => r.id === permsState.selectedRoleId)
    ? permsState.selectedRoleId : (roles[0]?.id || "");

  const grid = document.createElement("div");
  grid.className = "rolemgr";

  // 왼쪽: 역할 목록 + 만들기
  const side = document.createElement("aside");
  side.className = "rolemgr-side";
  const sideHead = document.createElement("div");
  sideHead.className = "rolemgr-side-head";
  sideHead.innerHTML = `<span>역할</span><span class="role-count">${roles.length}</span>`;
  side.append(sideHead);

  const list = document.createElement("div");
  list.className = "rolemgr-list";
  for (const role of roles) {
    const btn = document.createElement("button");
    btn.className = "rolemgr-item" + (role.id === selId ? " active" : "");
    btn.dataset.roleSelect = role.id;
    btn.innerHTML = `<span class="role-dot" style="background:${role.color || "#5865f2"}"></span>
      <span class="role-name">${escapeHtml(role.name)}</span>
      <span class="role-count">${(role.memberIds || []).length}</span>`;
    list.append(btn);
  }
  if (!roles.length) list.append(el("p", "rolemgr-empty", "아직 역할이 없어요."));
  side.append(list);

  const add = document.createElement("div");
  add.className = "rolemgr-add";
  add.innerHTML = `<input class="perms-input" data-role-new placeholder="새 역할 이름" maxlength="24" />
    <button class="primary small" data-role-create="1" title="역할 만들기">＋</button>`;
  side.append(add);
  grid.append(side);

  // 오른쪽: 선택한 역할 상세
  const detail = document.createElement("section");
  detail.className = "rolemgr-detail";
  const role = roles.find((r) => r.id === selId);
  if (role) detail.append(buildRoleDetail(channel, role));
  else {
    const empty = document.createElement("div");
    empty.className = "rolemgr-detail-empty";
    empty.innerHTML = `<span class="rme-icon">🏷️</span>
      <b>역할로 여러 명을 한 번에 관리해요</b>
      <p>왼쪽 아래에서 역할을 만들면 이름·색·권한·멤버를 여기서 편집할 수 있어요.<br />
      개인 한 명에게만 권한을 주려면 위쪽 <b>멤버</b> 탭을 쓰세요.</p>`;
    detail.append(empty);
  }
  grid.append(detail);
  wrap.append(grid);
  return wrap;
}

function buildRoleDetail(channel, role) {
  const box = document.createElement("div");
  box.className = "rd";

  // 헤더: 색상 · 이름 · 삭제
  const head = document.createElement("div");
  head.className = "rd-head";
  head.innerHTML = `
    <label class="rd-color" title="역할 색상">
      <input type="color" data-role-color="${role.id}" value="${role.color || "#5865f2"}" /></label>
    <input class="perms-input rd-name" data-role-name="${role.id}" value="${escapeHtml(role.name)}" maxlength="24" placeholder="역할 이름" />
    <button class="rd-delete" data-role-delete="${role.id}" title="역할 삭제">삭제</button>`;
  box.append(head);

  // 권한 카드
  const sec = document.createElement("div");
  sec.className = "rd-section";
  sec.append(el("p", "rd-sec-title", "권한"));
  for (const cap of CAP_KEYS) {
    const meta = CAP_META[cap];
    const gateOff = meta.gate && !channel[meta.gate];
    sec.append(buildPermCard({
      title: `${meta.icon} ${meta.name}`,
      desc: gateOff ? "지금은 채널 제한이 꺼져 있어 모든 멤버가 할 수 있어요." : meta.desc,
      checked: roleCap(role, cap),
      badge: gateOff ? "제한 꺼짐" : "",
      dim: gateOff,
      dataset: { roleCap: cap, roleId: role.id },
    }));
  }
  box.append(sec);

  // 멤버 배정
  const members = channel.members || [];
  const msec = document.createElement("div");
  msec.className = "rd-section";
  const mt = el("p", "rd-sec-title", "멤버");
  mt.append(el("span", "role-count", String((role.memberIds || []).length)));
  msec.append(mt);
  const mlist = document.createElement("div");
  mlist.className = "rd-members";
  for (const m of members) {
    const has = (role.memberIds || []).includes(m.id);
    const row = document.createElement("label");
    row.className = "rd-member" + (has ? " on" : "");
    row.innerHTML = `<span class="rd-member-name">${escapeHtml(m.displayName || ("유저#" + m.code))} <em>#${escapeHtml(m.code)}</em></span>
      <input class="perm-switch" type="checkbox" data-role-member="${role.id}" data-user-id="${m.id}" ${has ? "checked" : ""} />`;
    mlist.append(row);
  }
  if (!members.length) mlist.append(el("p", "modal-hint", "채널 멤버가 없어요."));
  msec.append(mlist);
  box.append(msec);
  return box;
}

// --- 멤버 탭: 채널 기본 제한 + 멤버 한 명에게만 주는 개별 권한 ---
function buildMembersPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";

  const gateBox = document.createElement("div");
  gateBox.className = "perms-channel-box";
  gateBox.append(el("p", "rd-sec-title", "채널 기본 제한"));
  gateBox.append(el("p", "modal-hint", "끄면 모든 멤버가 자유롭게 사용할 수 있어요. 켜면 아래에서 권한을 받은 사람과 대표만 가능해요."));
  gateBox.append(buildPermCard({
    title: "😀 커스텀 이모지 사용 제한",
    desc: channel.emojiUseRestricted ? "권한을 받은 사람만 커스텀 이모지를 쓸 수 있어요." : "지금은 모두가 커스텀 이모지를 쓸 수 있어요.",
    checked: !!channel.emojiUseRestricted,
    dataset: { channelPerm: "emojiUseRestricted" },
  }));
  gateBox.append(buildPermCard({
    title: "📎 파일·이미지 첨부 제한",
    desc: channel.attachRestricted ? "권한을 받은 사람만 파일을 올릴 수 있어요." : "지금은 모두가 파일을 올릴 수 있어요.",
    checked: !!channel.attachRestricted,
    dataset: { channelPerm: "attachRestricted" },
  }));
  wrap.append(gateBox);

  const title = el("p", "rd-sec-title", "멤버별 개별 권한");
  wrap.append(title);
  wrap.append(el("p", "modal-hint", "역할과 별개로 이 사람에게만 권한을 열어줍니다. 초록색 ‘역할’ 표시는 이미 역할로 허용된 권한이에요."));

  const list = document.createElement("div");
  list.className = "mp-list";
  for (const m of channel.members || []) {
    const isOwner = isChannelOwnerId(channel, m.id);
    const up = channel.userPerms?.[m.id] || {};
    const myRoles = (channel.roles || []).filter((r) => (r.memberIds || []).includes(m.id));

    const row = document.createElement("div");
    row.className = "mp-row";
    const who = document.createElement("div");
    who.className = "mp-who";
    who.innerHTML = `<span class="mp-name">${escapeHtml(m.displayName || ("유저#" + m.code))} <em>#${escapeHtml(m.code)}</em></span>`;
    const chips = document.createElement("div");
    chips.className = "mp-roles";
    if (isOwner) chips.append(el("span", "mp-chip owner", "대표"));
    for (const r of myRoles) {
      const c = el("span", "mp-chip", r.name);
      c.style.setProperty("--chip", r.color || "#5865f2");
      chips.append(c);
    }
    if (!isOwner && !myRoles.length) chips.append(el("span", "mp-chip none", "역할 없음"));
    who.append(chips);
    row.append(who);

    const caps = document.createElement("div");
    caps.className = "mp-caps";
    for (const cap of CAP_KEYS) {
      const meta = CAP_META[cap];
      const viaRole = myRoles.some((r) => roleCap(r, cap));
      const mine = !!up[cap];
      const gateOff = meta.gate && !channel[meta.gate];
      const b = document.createElement("button");
      b.className = "mp-pill" + (isOwner ? " owner" : mine ? " on" : viaRole ? " via" : "") + (gateOff ? " gate-off" : "");
      b.dataset.userPermPill = cap;
      b.dataset.userId = m.id;
      b.dataset.value = mine ? "0" : "1";
      b.disabled = isOwner;
      b.textContent = `${meta.icon} ${meta.short}`;
      b.title = isOwner ? "대표는 항상 모든 권한을 가집니다."
        : gateOff ? `채널 제한이 꺼져 있어 지금은 모두 가능합니다. (${meta.name})`
        : viaRole && !mine ? `역할로 이미 허용됨 — 클릭하면 이 멤버에게 개별 허용도 추가합니다. (${meta.name})`
        : mine ? `개별 허용됨 — 클릭하면 해제합니다. (${meta.name})`
        : `클릭하면 이 멤버에게만 허용합니다. (${meta.name})`;
      if (viaRole && !mine && !isOwner) b.append(el("span", "mp-pill-tag", "역할"));
      caps.append(b);
    }
    row.append(caps);
    list.append(row);
  }
  wrap.append(list);
  return wrap;
}

// --- 방별 권한 탭 ---
const PERM_LABELS = {
  access: "접근",
  use: { chat: "채팅", draw: "그리기", table: "편집", memo: "편집", voice: "발언", log: "보기", ai: "AI 사용" },
};
function useLabelFor(roomType) {
  return PERM_LABELS.use[roomType] || "사용";
}
// 권한 표 헤더 라벨.
function permHeaderLabel(roomType, key) {
  if (key === "access") return "접근";
  if (key === "use") return useLabelFor(roomType);
  if (key === "voice") return "마이크·스피커";
  if (key === "sound") return "소리 공유";
  if (key === "screen") return "화면 공유";
  return key;
}
// 이 방 타입에서 편집할 권한 키 목록.
function permKeysForRoom(roomType) {
  if (roomType === "voice") return ["access", "voice", "sound", "screen"]; // 통화방 세부 권한
  if (roomType === "log") return ["access"]; // 로그는 접근만
  return ["access", "use"];
}

function buildRoomPermsPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";

  const sel = document.createElement("div");
  sel.className = "perms-room-select";
  const label = document.createElement("span");
  label.textContent = "방 선택";
  const dropdown = document.createElement("select");
  dropdown.dataset.roomSelect = "1";
  for (const r of channel.rooms) {
    const opt = document.createElement("option");
    opt.value = r.id;
    opt.textContent = `${(ROOM_TYPE_META[r.type] || {}).icon || ""} ${r.name}`;
    if (r.id === permsState.roomId) opt.selected = true;
    dropdown.append(opt);
  }
  sel.append(label, dropdown);
  wrap.append(sel);

  const room = channel.rooms.find((r) => r.id === permsState.roomId);
  if (!room) { wrap.append(el("p", "modal-hint", "방을 선택하세요.")); return wrap; }

  const keys = permKeysForRoom(room.type);
  const hint = document.createElement("p");
  hint.className = "modal-hint";
  hint.textContent = room.type === "log"
    ? "로그방은 기본적으로 관리자·대표만 볼 수 있습니다. 아래에서 역할/유저에게 접근을 허용하세요."
    : (room.type === "voice"
      ? "통화방은 접근 외에 마이크·스피커(듣기), 소리 공유, 화면 공유 권한을 따로 설정할 수 있습니다. 역할 칸은 허용 → 거부 → 기본, 특정 유저 칸은 허용 ↔ 거부로 바뀌고 오른쪽 × 로 유저를 제거합니다."
      : "역할 칸은 허용 → 거부 → 기본(상속) 순으로 바뀝니다. 특정 유저 칸은 허용 ↔ 거부로 토글하고, 오른쪽 × 로 유저를 표에서 제거합니다.");
  wrap.append(hint);

  // 헤더
  const table = document.createElement("div");
  table.className = "perms-table";
  // 컬럼: 대상 + 권한들 + 삭제(정렬용 마지막 칸)
  table.style.setProperty("--perm-cols", `1.6fr ${keys.map(() => "1fr").join(" ")} 40px`);
  const header = document.createElement("div");
  header.className = "perms-trow perms-thead";
  header.append(el("div", "perms-tcell name", "대상"));
  for (const k of keys) {
    header.append(el("div", "perms-tcell", permHeaderLabel(room.type, k)));
  }
  header.append(el("div", "perms-tcell perms-del-cell", ""));
  table.append(header);

  // 역할 행
  for (const role of channel.roles || []) {
    table.append(buildPermRow(room, "role", role.id,
      `<span class="role-dot" style="background:${role.color || "#5865f2"}"></span>${escapeHtml(role.name)}`, keys));
  }
  // 유저별(오버라이드가 있는 유저 + 추가 버튼)
  const userOverrides = Object.keys((room.perms && room.perms.users) || {});
  for (const uid of userOverrides) {
    const m = (channel.members || []).find((u) => u.id === uid);
    const nm = m ? escapeHtml(m.displayName || ("유저#" + m.code)) : "(비멤버)";
    table.append(buildPermRow(room, "user", uid, `<span class="perms-user-ic">@</span>${nm}`, keys, true));
  }
  wrap.append(table);

  // 특정 유저 추가 드롭다운
  const addUser = document.createElement("div");
  addUser.className = "perms-room-select";
  addUser.append(el("span", "", "특정 유저 추가"));
  const udd = document.createElement("select");
  udd.dataset.permAddUser = "1";
  udd.append(new Option("멤버 선택…", ""));
  for (const m of channel.members || []) {
    if (userOverrides.includes(m.id)) continue;
    udd.append(new Option(`${m.displayName || ("유저#" + m.code)} #${m.code}`, m.id));
  }
  addUser.append(udd);
  wrap.append(addUser);
  return wrap;
}

// 권한 행. 역할은 3단계(허용/거부/기본), 유저는 2단계(허용↔거부) + 삭제 버튼.
// perm 값: true(허용)/false(거부)/undefined(상속=기본)
function buildPermRow(room, kind, targetId, labelHtml, keys, isUser) {
  const row = document.createElement("div");
  row.className = "perms-trow";
  const nameCell = document.createElement("div");
  nameCell.className = "perms-tcell name";
  nameCell.innerHTML = labelHtml;
  row.append(nameCell);
  const bucket = kind === "user" ? "users" : "roles";
  const entry = (room.perms && room.perms[bucket] && room.perms[bucket][targetId]) || {};
  for (const k of keys) {
    const cell = document.createElement("div");
    cell.className = "perms-tcell";
    const cur = entry[k]; // true/false/undefined
    const btn = document.createElement("button");
    btn.dataset.permSet = "1";
    btn.dataset.kind = kind;
    btn.dataset.targetId = targetId;
    btn.dataset.perm = k;
    btn.dataset.roomId = room.id;
    if (isUser) {
      // 유저: 허용 ↔ 거부 (상속 없음). 명시하지 않은 값은 기본(허용)으로 표시.
      const deny = cur === false;
      btn.className = "perm-tri " + (deny ? "deny" : "allow");
      btn.textContent = deny ? "✕ 거부" : "✓ 허용";
    } else {
      const stateName = cur === true ? "allow" : cur === false ? "deny" : "inherit";
      btn.className = "perm-tri " + stateName;
      btn.textContent = stateName === "allow" ? "✓ 허용" : stateName === "deny" ? "✕ 거부" : "– 기본";
    }
    cell.append(btn);
    row.append(cell);
  }
  // 삭제 열 — 유저 행에만 버튼, 나머지는 정렬용 빈 칸.
  const delCell = document.createElement("div");
  delCell.className = "perms-tcell perms-del-cell";
  if (isUser) {
    const del = document.createElement("button");
    del.className = "perms-user-del";
    del.dataset.permUserDel = targetId;
    del.dataset.roomId = room.id;
    del.title = "이 유저 권한 제거";
    del.textContent = "×";
    delCell.append(del);
  }
  row.append(delCell);
  return row;
}

// --- 미리보기 탭 ---
function buildPreviewPane(channel) {
  const wrap = document.createElement("div");
  wrap.className = "perms-pane";
  wrap.append(el("p", "modal-hint", "역할이나 멤버를 고르면 그 관점에서 보이는 방·기능을 미리 확인합니다. 실제 화면에도 적용해 볼 수 있어요."));

  const picker = document.createElement("div");
  picker.className = "perms-preview-picks";
  // 역할 목록
  const roleCol = document.createElement("div");
  roleCol.className = "perms-preview-col";
  roleCol.append(el("p", "perms-subtitle", "역할"));
  for (const role of channel.roles || []) {
    const b = document.createElement("button");
    b.className = "perms-pick";
    b.dataset.previewPick = "role";
    b.dataset.id = role.id;
    b.innerHTML = `<span class="role-dot" style="background:${role.color || "#5865f2"}"></span>${escapeHtml(role.name)}`;
    roleCol.append(b);
  }
  if (!(channel.roles || []).length) roleCol.append(el("p", "modal-hint", "역할 없음"));
  // 멤버 목록
  const userCol = document.createElement("div");
  userCol.className = "perms-preview-col";
  userCol.append(el("p", "perms-subtitle", "멤버"));
  for (const m of channel.members || []) {
    const b = document.createElement("button");
    b.className = "perms-pick";
    b.dataset.previewPick = "user";
    b.dataset.id = m.id;
    b.textContent = m.displayName || ("유저#" + m.code);
    userCol.append(b);
  }
  picker.append(roleCol, userCol);
  wrap.append(picker);

  // 결과 미리보기(선택된 대상이 있으면)
  const target = permsState.previewTarget;
  if (target) {
    const res = document.createElement("div");
    res.className = "perms-preview-result";
    const isUserOwner = target.kind === "user" && isChannelOwnerId(channel, target.id);
    res.append(el("p", "perms-subtitle",
      `결과 · ${escapeHtml(previewNameOf(channel, target))}${isUserOwner ? " (대표 → 전권)" : ""}`));
    for (const room of channel.rooms) {
      const p = target.kind === "user"
        ? roomPermsForUser(channel, room, target.id, false)
        : { ...resolveRoomPermsWith(room, [target.id], null), owner: false };
      const line = document.createElement("div");
      line.className = "perms-preview-line" + (p.access ? "" : " no-access");
      const ic = (ROOM_TYPE_META[room.type] || {}).icon || "";
      let caps = p.access ? "접근 O" : "접근 X (숨김)";
      if (p.access && (room.type === "chat" || room.type === "draw" || room.type === "table" || room.type === "memo" || room.type === "ai")) {
        caps += ` · ${useLabelFor(room.type)} ${p.use ? "O" : "X"}`;
      }
      line.innerHTML = `<span>${ic} ${escapeHtml(room.name)}</span><span class="perms-caps">${caps}</span>`;
      res.append(line);
    }
    const apply = document.createElement("button");
    apply.className = "primary";
    apply.dataset.previewApply = "1";
    apply.textContent = "이 관점으로 실제 화면 미리보기";
    res.append(apply);
    wrap.append(res);
  }
  return wrap;
}

function previewNameOf(channel, target) {
  if (target.kind === "role") {
    const r = (channel.roles || []).find((x) => x.id === target.id);
    return r ? r.name + " 역할" : "역할";
  }
  const m = (channel.members || []).find((x) => x.id === target.id);
  return m ? (m.displayName || ("유저#" + m.code)) : "유저";
}

// 작은 엘리먼트 헬퍼
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function onPermsModalClick(event) {
  const channel = permsChannel();
  if (!channel) return;
  const t = event.target;
  if (t === permsModalEl || t.closest?.("[data-perms-close]")) { closePermsModal(); return; }
  const tab = t.closest?.("[data-perms-tab]");
  if (tab) { permsState.tab = tab.dataset.permsTab; renderPermsModal(); return; }
  const cid = channel.id;

  // 역할 추가
  if (t.closest?.("[data-role-create]")) { createRoleFromInput(); return; }
  // 멤버 탭: 개별 권한 알약 토글
  const pill = t.closest?.("[data-user-perm-pill]");
  if (pill) {
    sendSocket({ type: "channel:set-user-perm", channelId: cid, userId: pill.dataset.userId,
      cap: pill.dataset.userPermPill, value: pill.dataset.value === "1" });
    return;
  }
  const roleSel = t.closest?.("[data-role-select]");
  if (roleSel) { permsState.selectedRoleId = roleSel.dataset.roleSelect; renderPermsModal(); return; }
  const roleDel = t.closest?.("[data-role-delete]");
  if (roleDel) {
    if (window.confirm("이 역할을 삭제할까요? 관련 권한 설정도 함께 지워집니다.")) {
      sendSocket({ type: "channel:delete-role", channelId: cid, roleId: roleDel.dataset.roleDelete });
    }
    return;
  }
  // 권한 토글: 역할은 기본→허용→거부→기본, 유저는 허용↔거부.
  const tri = t.closest?.("[data-perm-set]");
  if (tri) {
    let next;
    if (tri.dataset.kind === "user") {
      next = tri.classList.contains("deny") ? true : false; // 허용 ↔ 거부
    } else {
      const cur = tri.classList.contains("allow") ? true : tri.classList.contains("deny") ? false : undefined;
      next = cur === undefined ? true : cur === true ? false : null; // null=상속으로
    }
    sendSocket({ type: "channel:set-room-perm", channelId: cid, roomId: tri.dataset.roomId,
      kind: tri.dataset.kind, targetId: tri.dataset.targetId, perm: tri.dataset.perm, value: next });
    return;
  }
  // 유저 권한 행 삭제(오버라이드 통째로 제거)
  const permUserDel = t.closest?.("[data-perm-user-del]");
  if (permUserDel) {
    sendSocket({ type: "channel:clear-room-perm", channelId: cid, roomId: permUserDel.dataset.roomId,
      kind: "user", targetId: permUserDel.dataset.permUserDel });
    return;
  }
  // 미리보기 대상 선택
  const pick = t.closest?.("[data-preview-pick]");
  if (pick) { permsState.previewTarget = { kind: pick.dataset.previewPick, id: pick.dataset.id }; renderPermsModal(); return; }
  const applyPrev = t.closest?.("[data-preview-apply]");
  if (applyPrev && permsState.previewTarget) {
    startRolePreview(permsState.previewTarget.kind, permsState.previewTarget.id);
    return;
  }
}

// 역할 이름/색 변경, 방 선택, 유저 추가 (change 이벤트)
function onPermsModalChange(event) {
  const channel = permsChannel();
  if (!channel) return;
  const cid = channel.id;
  const t = event.target;
  const rn = t.closest?.("[data-role-name]");
  if (rn) { sendSocket({ type: "channel:update-role", channelId: cid, roleId: rn.dataset.roleName, name: rn.value }); return; }
  const rc = t.closest?.("[data-role-color]");
  if (rc) { sendSocket({ type: "channel:update-role", channelId: cid, roleId: rc.dataset.roleColor, color: rc.value }); return; }
  const cap = t.closest?.("[data-role-cap]");
  if (cap) { sendSocket({ type: "channel:update-role", channelId: cid, roleId: cap.dataset.roleId, [cap.dataset.roleCap]: cap.checked }); return; }
  const chPerm = t.closest?.("[data-channel-perm]");
  if (chPerm) { sendSocket({ type: "channel:set-perms", channelId: cid, [chPerm.dataset.channelPerm]: chPerm.checked }); return; }
  const rs = t.closest?.("[data-room-select]");
  if (rs) { permsState.roomId = rs.value; renderPermsModal(); return; }
  const memberChk = t.closest?.("[data-role-member]");
  if (memberChk) {
    sendSocket({ type: "channel:set-role-member", channelId: cid, roleId: memberChk.dataset.roleMember,
      userId: memberChk.dataset.userId, value: memberChk.checked });
    return;
  }
  const au = t.closest?.("[data-perm-add-user]");
  if (au && au.value) {
    // 접근 권한을 기본으로 명시(오버라이드 행 생성). 상속과 동일 효과지만 행이 나타난다.
    sendSocket({ type: "channel:set-room-perm", channelId: cid, roomId: permsState.roomId,
      kind: "user", targetId: au.value, perm: "access", value: true });
  }
}

// ===== 채널 이벤트 · 모달 =====
let roomGroupModalEl = null;
let roomGroupEditId = "";

function closeRoomGroupModal() {
  roomGroupModalEl?.remove();
  roomGroupModalEl = null;
  roomGroupEditId = "";
}

function openRoomGroupModal(groupId = "", parentGroupId = "") {
  const channel = currentChannel();
  if (!channel || !canManageRooms(channel)) return;
  closeRoomGroupModal();
  const group = (channel.roomGroups || []).find((g) => g.id === groupId) || null;
  roomGroupEditId = group?.id || "";
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal room-group-modal" role="dialog" aria-modal="true" aria-labelledby="roomGroupModalTitle">
      <header class="modal-head">
        <h2 id="roomGroupModalTitle">${group ? "그룹 이름 변경" : "방 그룹 만들기"}</h2>
        <button class="ghost small" data-room-group-close="1" type="button">닫기</button>
      </header>
      <div class="modal-body">
        <label class="field"><span>그룹 이름</span><input data-room-group-name maxlength="32" autocomplete="off" placeholder="예: 프로젝트" /></label>
        ${group ? "" : '<label class="field"><span>위치</span><select data-room-group-parent></select></label>'}
        <p class="account-message" data-room-group-message aria-live="polite"></p>
        <div class="modal-actions"><button class="primary" data-room-group-save="1" type="button">${group ? "저장" : "만들기"}</button></div>
      </div>
    </div>`;
  document.body.append(backdrop);
  roomGroupModalEl = backdrop;
  const input = backdrop.querySelector("[data-room-group-name]");
  const parentSelect = backdrop.querySelector("[data-room-group-parent]");
  input.value = group?.name || "";
  if (parentSelect) fillRoomParentSelect(parentSelect, channel, parentGroupId);
  const submit = () => {
    const activeChannel = currentChannel();
    const name = input.value.trim();
    if (!activeChannel || !name) {
      backdrop.querySelector("[data-room-group-message]").textContent = "그룹 이름을 입력해 주세요.";
      input.focus();
      return;
    }
    sendSocket({
      type: roomGroupEditId ? "channel:rename-room-group" : "channel:add-room-group",
      channelId: activeChannel.id,
      ...(roomGroupEditId ? { groupId: roomGroupEditId } : { parentGroupId: parentSelect?.value || "" }),
      name,
    });
    closeRoomGroupModal();
  };
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop || event.target.closest?.("[data-room-group-close]")) closeRoomGroupModal();
    else if (event.target.closest?.("[data-room-group-save]")) submit();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); submit(); }
    else if (event.key === "Escape") closeRoomGroupModal();
  });
  window.setTimeout(() => { input.focus(); input.select(); }, 0);
}

let roomTreeDropIndicator = null;
let roomPointerDrag = null;
let suppressRoomClickUntil = 0;

function ensureRoomTreeDropIndicator() {
  if (!roomTreeDropIndicator) roomTreeDropIndicator = el("div", "room-tree-drop-indicator");
  return roomTreeDropIndicator;
}

function clearRoomTreeDropTargets() {
  dom.roomList?.querySelectorAll(".room-group.drop-into").forEach((node) => node.classList.remove("drop-into"));
}

function directRoomGroupBody(section) {
  return section?.querySelector?.(":scope > .room-tree-children") || null;
}

function canDropRoomTreeIn(container) {
  if (!container?.matches?.(".room-tree-children") || !dom.roomList?.contains(container)) return false;
  const drag = roomPointerDrag;
  // 그룹을 자기 자신 또는 자신의 자손 그룹 안으로 넣으면 순환 구조가 된다.
  return !(drag?.kind === "group" && drag.source?.contains(container));
}

function placeRoomTreeDropIndicator(container, before = null) {
  if (!canDropRoomTreeIn(container)) return false;
  const indicator = ensureRoomTreeDropIndicator();
  const empty = [...container.children].find((child) => child.classList?.contains("room-tree-empty")) || null;
  container.insertBefore(indicator, before?.parentElement === container ? before : empty);
  // 들어갈 그룹 전체(머리줄+내용)를 칠한다. 칠해진 그룹이 없으면 그룹 밖(최상위)이다.
  if (!container.classList.contains("room-tree-root")) container.parentElement?.classList.add("drop-into");
  return true;
}

// 드롭 위치 판정은 '어느 칸 위에 있나'만 본다(칸 안의 높이 비율로 안/밖을 가르지 않는다).
//   그룹 머리줄 어디든 → 그 그룹 안(펼쳐져 있으면 맨 위, 접혀 있으면 맨 끝)
//   펼친 그룹의 내용 영역 → 그 그룹 안, 커서 높이의 방 사이
//   방 위 → 그 방의 앞/뒤(같은 그룹 안)
// 그룹 앞에 두려면 앞쪽 방의 아래 절반, 뒤에 두려면 다음 방의 위 절반에 놓는다.
function updateRoomTreePointerDrop(clientX, clientY) {
  // 히트 테스트(elementFromPoint)와 위치 계산(getBoundingClientRect)이 반드시 같은 레이아웃을
  // 보도록, 이전 프레임에서 꽂아 둔 인디케이터를 먼저 뗀다.
  clearRoomTreeDropTargets();
  roomTreeDropIndicator?.remove();
  const point = document.elementFromPoint(clientX, clientY);
  if (!point || (!dom.roomList?.contains(point) && point !== dom.roomList)) return false;

  const container = point.closest?.(".room-tree-children") || null;
  let over = point.closest?.(".room-tree-node") || null;
  // 빈 그룹 영역에서는 closest 노드가 그 영역을 소유한 그룹이므로 형제가 아니라 내부 드롭으로 본다.
  if (over?.parentElement !== container) over = null;

  if (over?.dataset.roomNodeKind === "group" && over !== roomPointerDrag?.source) {
    const head = over.querySelector(":scope > .room-group-head");
    const body = directRoomGroupBody(over);
    if (head && clientY < head.getBoundingClientRect().bottom) {
      // 접힌 그룹은 펼치지 않는다(커서 밑 레이아웃이 갑자기 바뀌지 않게). 드롭하면 그때 펼친다.
      const first = body?.hidden ? null : body?.querySelector(":scope > .room-tree-node");
      return placeRoomTreeDropIndicator(body, first);
    }
    // 그룹 카드의 옆·아래 여백: 내용 높이 안이면 그 그룹 안, 그 아래면 그룹 뒤.
    if (body && !body.hidden && clientY < body.getBoundingClientRect().bottom) {
      return placeRoomTreeDropIndicator(body, roomTreeBeforeNodeAt(body, clientY));
    }
    return placeRoomTreeDropIndicator(container, over.nextSibling);
  }

  if (over && canDropRoomTreeIn(container)) {
    const target = over.dataset.roomNodeKind === "group" ? (over.querySelector(":scope > .room-group-head") || over) : over;
    const rect = target.getBoundingClientRect();
    return placeRoomTreeDropIndicator(container, clientY > rect.top + rect.height / 2 ? over.nextSibling : over);
  }

  if (container) {
    return canDropRoomTreeIn(container) && placeRoomTreeDropIndicator(container, roomTreeBeforeNodeAt(container, clientY));
  }

  // 트리 아래의 빈 영역은 루트 마지막 위치로 취급한다.
  const root = dom.roomList.querySelector(".room-tree-root");
  return root ? placeRoomTreeDropIndicator(root, roomTreeBeforeNodeAt(root, clientY)) : false;
}

// 커서를 따라다니는 이름표: "op → 빈그룹" / "op → 최상위". 어디로 들어가는지 글로도 확정해 준다.
function updateRoomDragGhost(drag, clientX, clientY) {
  if (!drag.ghost) {
    drag.ghost = el("div", "room-drag-ghost");
    document.body.append(drag.ghost);
  }
  const host = drag.hasTarget ? roomTreeDropIndicator?.parentElement : null;
  const groupName = host && !host.classList.contains("room-tree-root")
    ? host.parentElement?.querySelector(":scope > .room-group-head .room-group-name")?.textContent
    : "";
  drag.ghost.textContent = !drag.hasTarget ? `${drag.label} · 여기에는 놓을 수 없습니다`
    : groupName ? `${drag.label} → 📁 ${groupName}` : `${drag.label} → 최상위`;
  drag.ghost.classList.toggle("invalid", !drag.hasTarget);
  drag.ghost.style.transform = `translate(${clientX + 14}px, ${clientY + 14}px)`;
}

function roomTreeBeforeNodeAt(container, clientY) {
  for (const child of container.children) {
    if (!child.matches?.(".room-tree-node") || child === roomTreeDropIndicator) continue;
    const rect = child.dataset.roomNodeKind === "group"
      ? (child.querySelector(":scope > .room-group-head") || child).getBoundingClientRect()
      : child.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return child;
  }
  return null;
}

function scrollRoomTreeForPointer(clientY) {
  const list = dom.roomList;
  if (!list) return;
  const rect = list.getBoundingClientRect();
  const edge = Math.min(56, rect.height / 4);
  let delta = 0;
  if (clientY < rect.top + edge) delta = -Math.ceil((rect.top + edge - clientY) / 4);
  else if (clientY > rect.bottom - edge) delta = Math.ceil((clientY - (rect.bottom - edge)) / 4);
  if (delta) list.scrollTop += Math.max(-18, Math.min(18, delta));
}

function serializeRoomTreeNode(element, drag) {
  const kind = element?.dataset.roomNodeKind;
  const id = element?.dataset.roomNodeId;
  if (kind === "room" && id) return { kind, id };
  if (kind === "group" && id) {
    return { kind, id, children: serializeRoomTreeContainer(directRoomGroupBody(element), drag) };
  }
  return null;
}

function serializeRoomTreeContainer(container, drag) {
  const layout = [];
  for (const child of container?.children || []) {
    if (child === roomTreeDropIndicator) {
      const moved = serializeRoomTreeNode(drag.source, drag);
      if (moved) layout.push(moved);
    } else if (child === drag.source) {
      continue;
    } else if (child.matches?.(".room-tree-node")) {
      const node = serializeRoomTreeNode(child, drag);
      if (node) layout.push(node);
    }
  }
  return layout;
}

function roomLayoutContainsEveryNode(layout, channel) {
  const expectedRooms = new Set((channel.rooms || []).map((room) => room.id));
  const expectedGroups = new Set((channel.roomGroups || []).map((group) => group.id));
  const seenRooms = new Set();
  const seenGroups = new Set();
  const visit = (nodes) => {
    for (const node of nodes || []) {
      if (node.kind === "room") {
        if (!expectedRooms.has(node.id) || seenRooms.has(node.id)) return false;
        seenRooms.add(node.id);
      } else if (node.kind === "group") {
        if (!expectedGroups.has(node.id) || seenGroups.has(node.id)) return false;
        seenGroups.add(node.id);
        if (!visit(node.children)) return false;
      } else return false;
    }
    return true;
  };
  return visit(layout) && seenRooms.size === expectedRooms.size && seenGroups.size === expectedGroups.size;
}

function clearRoomPointerDrag() {
  dom.roomList?.classList.remove("room-pointer-drag-active");
  dom.roomList?.querySelectorAll(".dragging, .dragging-group").forEach((node) => node.classList.remove("dragging", "dragging-group"));
  clearRoomTreeDropTargets();
  roomTreeDropIndicator?.remove();
  roomPointerDrag?.ghost?.remove();
  roomPointerDrag = null;
  state.roomDragHeld = false;
  if (state.roomRenderPending) {
    state.roomRenderPending = false;
    renderRooms();
  }
}

function finishRoomPointerDrag(event, commit) {
  const drag = roomPointerDrag;
  if (!drag) return;
  if (drag.active) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    suppressRoomClickUntil = Date.now() + 400;
    const channel = currentChannel();
    if (commit && drag.hasTarget && channel && canManageRooms(channel)) {
      const root = dom.roomList.querySelector(".room-tree-root");
      const layout = serializeRoomTreeContainer(root, drag);
      if (roomLayoutContainsEveryNode(layout, channel)) {
        sendSocket({ type: "channel:reorder-room-layout", channelId: channel.id, layout });
        // 서버 응답을 기다리는 동안 원래 자리로 튀었다 돌아오지 않게 바로 반영한다(서버가 곧 확정본을 다시 보낸다).
        channel.roomLayout = layout;
        // 접힌 그룹에 넣었으면 펼쳐서 들어간 결과를 바로 보여 준다.
        const host = roomTreeDropIndicator?.parentElement;
        const targetGroupId = host && !host.classList.contains("room-tree-root") ? host.parentElement?.dataset.roomGroupId : "";
        if (targetGroupId && isRoomGroupCollapsed(channel.id, targetGroupId)) {
          state.collapsedRoomGroups.delete(roomGroupCollapseKey(channel.id, targetGroupId));
          try { localStorage.setItem("accordCollapsedRoomGroups", JSON.stringify([...state.collapsedRoomGroups])); } catch {}
        }
        state.roomRenderPending = true;
      } else {
        // 내게 숨겨진 방은 목록에 없어 전체 순서를 만들 수 없다.
        setMessage("볼 수 없는 방이 있어 순서를 바꿀 수 없습니다.");
      }
    }
  }
  clearRoomPointerDrag();
}

function confirmRemoveRoomGroup(groupId) {
  const channel = currentChannel();
  if (channel && window.confirm("이 그룹을 삭제할까요? 내부 방과 하위 그룹은 상위 위치로 이동합니다.")) {
    sendSocket({ type: "channel:remove-room-group", channelId: channel.id, groupId });
  }
}

// 터치(폰·태블릿)에서는 끌어 옮기기가 스크롤에 먹혀(pointercancel) 순서를 못 바꾼다.
// 길게 눌러 여는 메뉴에서 '위로/아래로/그룹으로 이동…' 으로 같은 layout 을 만들어 보낸다.
function isRoomMoveMenuWanted() {
  return isMobileWeb() || window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

function locateRoomTreeNode(nodes, kind, id) {
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].kind === kind && nodes[i].id === id) return { list: nodes, index: i };
    const found = nodes[i].kind === "group" && locateRoomTreeNode(nodes[i].children, kind, id);
    if (found) return found;
  }
  return null;
}

// to: "up" | "down" | { parentId } ("" = 최상위)
function moveRoomTreeNode(kind, id, to) {
  const channel = currentChannel();
  if (!channel || !canManageRooms(channel)) return;
  const layout = structuredClone(normalizedRoomLayout(channel));
  const at = locateRoomTreeNode(layout, kind, id);
  if (!at) return;
  if (to === "up" || to === "down") {
    const next = at.index + (to === "up" ? -1 : 1);
    if (next < 0 || next >= at.list.length) return;
    [at.list[at.index], at.list[next]] = [at.list[next], at.list[at.index]];
  } else {
    const host = to.parentId ? locateRoomTreeNode(layout, "group", to.parentId) : null;
    const target = host ? host.list[host.index].children : layout;
    // 그룹을 자기 자신이나 자손 그룹 안으로 넣으면 순환 구조가 된다.
    if (kind === "group" && host && locateRoomTreeNode([at.list[at.index]], "group", to.parentId)) return;
    target.push(at.list.splice(at.index, 1)[0]);
  }
  if (!roomLayoutContainsEveryNode(layout, channel)) {
    setMessage("볼 수 없는 방이 있어 순서를 바꿀 수 없습니다.");
    return;
  }
  sendSocket({ type: "channel:reorder-room-layout", channelId: channel.id, layout });
  // 접힌 그룹에 넣었으면 펼쳐서 들어간 결과를 보여 준다(끌어 옮기기와 같다).
  if (to.parentId && isRoomGroupCollapsed(channel.id, to.parentId)) toggleRoomGroup(channel.id, to.parentId);
}

function roomMoveMenuItems(kind, id, pos) {
  const channel = currentChannel();
  const at = channel && locateRoomTreeNode(normalizedRoomLayout(channel), kind, id);
  if (!at) return [];
  const items = [];
  if (at.index > 0) items.push({ label: "위로 이동", action: () => moveRoomTreeNode(kind, id, "up") });
  if (at.index < at.list.length - 1) items.push({ label: "아래로 이동", action: () => moveRoomTreeNode(kind, id, "down") });
  items.push({
    label: "그룹으로 이동…",
    action: () => {
      // 대상 목록은 방 만들기 모달의 상위 그룹 선택과 같은 순서·들여쓰기로 만든다.
      const select = document.createElement("select");
      fillRoomParentSelect(select, channel);
      const targets = [...select.options].filter((option) => !(kind === "group" && option.value
        && locateRoomTreeNode([at.list[at.index]], "group", option.value)));
      openChatContextMenu(targets.map((option) => ({
        label: option.textContent,
        action: () => moveRoomTreeNode(kind, id, { parentId: option.value }),
      })), pos);
    },
  });
  return items;
}

function bindRoomDragEvents() {
  dom.memberList?.addEventListener("click", (event) => {
    const jump = event.target?.closest?.("[data-memo-jump]");
    const controller = state.memo?.pane.controller;
    if (jump && controller) { controller.setSelection(Number(jump.dataset.memoJump) || 0); controller.focus(); return; }
    const link = event.target?.closest?.("[data-memo-link]");
    if (link) openRoom(link.dataset.memoLink, "memo");
  });
  dom.chatSideClose?.addEventListener("click", closeChatView);
  dom.mainHome?.addEventListener("click", (event) => {
    const tab = event.target?.closest?.("[data-home-tab]");
    if (tab) { state.homeSel[state.currentChannelId] = tab.dataset.homeTab; renderHome(); return; }
    if (event.target?.closest?.("[data-home-call]")) { showCallView(); return; }
    const target = event.target?.closest?.("[data-home-open]");
    if (!target) return;
    const room = currentChannel()?.rooms.find((r) => r.id === target.dataset.homeOpen);
    if (room) openRoom(room.id, room.type);
  });
  dom.roomFilter?.addEventListener("input", renderRooms); // 새로 그린 뒤 거른다(지우면 숨김·펼침이 원래대로)
  dom.roomFilter?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { dom.roomFilter.value = ""; renderRooms(); dom.roomFilter.blur(); }
    // Enter: 걸러진 첫 방을 연다.
    if (event.key === "Enter" && !event.isComposing) dom.roomList.querySelector(".room-item:not([hidden]) .room-item-head")?.click();
  });
  dom.roomList?.addEventListener("pointerdown", (event) => {
    // 거르는 중엔 숨은 방이 있어 끌어 놓으면 순서가 틀어진다.
    if (event.button !== 0 || roomPointerDrag || dom.roomList.classList.contains("filtering")) return;
    const channel = currentChannel();
    if (!channel || !canManageRooms(channel) || rolePreview.active) return;
    const item = event.target?.closest?.('.room-item.room-draggable[data-room-node-kind="room"]');
    if (item && !event.target?.closest?.("[data-room-delete]")) {
      const label = item.querySelector(".room-name")?.textContent || "방";
      roomPointerDrag = { kind: "room", id: item.dataset.roomNodeId, label, source: item, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, hasTarget: false };
    } else {
      const group = event.target?.closest?.('.room-group.room-group-draggable[data-room-node-kind="group"]');
      const head = event.target?.closest?.(".room-group-head");
      if (!group || head?.parentElement !== group || event.target?.closest?.(".room-group-action")) return;
      const label = `📁 ${head.querySelector(".room-group-name")?.textContent || "그룹"}`;
      roomPointerDrag = { kind: "group", id: group.dataset.roomNodeId, label, source: group, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, hasTarget: false };
    }
  });

  window.addEventListener("pointermove", (event) => {
    const drag = roomPointerDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      drag.active = true;
      state.roomDragHeld = true;
      // 누른 뒤 움직이기 전에 목록이 다시 그려졌을 수 있으니 지금 화면의 같은 요소로 바꿔 잡는다.
      drag.source = dom.roomList.querySelector(`[data-room-node-kind="${drag.kind}"][data-room-node-id="${CSS.escape(drag.id)}"]`) || drag.source;
      roomTreeDropIndicator?.remove();
      dom.roomList.classList.add("room-pointer-drag-active");
      drag.source.classList.add(drag.kind === "room" ? "dragging" : "dragging-group");
    }
    event.preventDefault();
    scrollRoomTreeForPointer(event.clientY);
    drag.hasTarget = updateRoomTreePointerDrop(event.clientX, event.clientY);
    updateRoomDragGhost(drag, event.clientX, event.clientY);
  });

  window.addEventListener("pointerup", (event) => {
    if (roomPointerDrag?.pointerId === event.pointerId) finishRoomPointerDrag(event, true);
  });
  window.addEventListener("pointercancel", (event) => {
    if (roomPointerDrag?.pointerId === event.pointerId) finishRoomPointerDrag(event, false);
  });
  // 일부 Chromium 드래그 경로에서 pointerup 없이 mouseup만 오는 경우도 종료를 보장한다.
  window.addEventListener("mouseup", (event) => {
    if (roomPointerDrag && event.button === 0) finishRoomPointerDrag(event, true);
  });
  window.addEventListener("blur", () => finishRoomPointerDrag(null, false));
}

function bindChannelEvents() {
  bindCropEvents();
  bindRoomDragEvents();
  dom.channelIconInput?.addEventListener("change", () => {
    const file = dom.channelIconInput.files?.[0];
    const channel = currentChannel();
    if (!file || !channel) return;
    openCropModal(file, (dataUrl) => {
      sendSocket({ type: "channel:set-icon", channelId: channel.id, icon: dataUrl });
      setChannelMenuMessage("아이콘을 저장했습니다.", true);
    });
    dom.channelIconInput.value = "";
  });
  dom.channelRail?.addEventListener("click", (event) => {
    const home = event.target?.closest?.("[data-dm-home]");
    if (home) { openDmMode(); return; }
    const add = event.target?.closest?.("[data-channel-add]");
    if (add) { closeDmMode(); openChannelModal(); return; }
    const icon = event.target?.closest?.("[data-channel-id]");
    if (icon) { closeDmMode(); selectChannel(icon.dataset.channelId); }
  });
  // 우클릭으로 채널 설정 열기(#6)
  dom.channelRail?.addEventListener("contextmenu", (event) => {
    const icon = event.target?.closest?.("[data-channel-id]");
    if (!icon) return;
    event.preventDefault();
    selectChannel(icon.dataset.channelId);
    openChannelMenu();
  });

  dom.roomList?.addEventListener("click", (event) => {
    if (Date.now() < suppressRoomClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const del = event.target?.closest?.("[data-room-delete]");
    if (del) {
      event.stopPropagation();
      if (window.confirm("이 방을 삭제할까요? 저장된 내용도 사라집니다.")) {
        sendSocket({ type: "channel:remove-room", channelId: del.dataset.channelId, roomId: del.dataset.roomDelete });
      }
      return;
    }
    const previewStop = event.target?.closest?.("[data-preview-stop]");
    if (previewStop) { stopRolePreview(); return; }
    const groupToggle = event.target?.closest?.("[data-room-group-toggle]");
    if (groupToggle) {
      toggleRoomGroup(groupToggle.dataset.channelId, groupToggle.dataset.roomGroupToggle);
      return;
    }
    const groupAddRoom = event.target?.closest?.("[data-room-group-add-room]");
    if (groupAddRoom) { openRoomModal(groupAddRoom.dataset.roomGroupAddRoom); return; }
    const groupRename = event.target?.closest?.("[data-room-group-rename]");
    if (groupRename) { openRoomGroupModal(groupRename.dataset.roomGroupRename); return; }
    const groupDelete = event.target?.closest?.("[data-room-group-delete]");
    if (groupDelete) { confirmRemoveRoomGroup(groupDelete.dataset.roomGroupDelete); return; }
    const head = event.target?.closest?.(".room-item-head");
    if (head) openRoom(head.dataset.roomId, head.dataset.roomType);
  });

  // '+ 방 / + 그룹' 은 이제 목록 스크롤러 밖의 고정 버튼이라 직접 바인딩한다.
  dom.roomListActions?.addEventListener("click", (event) => {
    if (event.target?.closest?.("[data-room-group-add]")) { openRoomGroupModal(); return; }
    if (event.target?.closest?.("[data-room-add]")) openRoomModal();
  });

  // 메모방 휠클릭(가운데 버튼) = 브라우저처럼 전환 없이 배경 탭으로만 열기.
  dom.roomList?.addEventListener("mousedown", (event) => {
    if (event.button === 1 && event.target?.closest?.(".room-item-head")) event.preventDefault(); // 자동 스크롤 방지
  });
  dom.roomList?.addEventListener("auxclick", (event) => {
    if (event.button !== 1 || Date.now() < suppressRoomClickUntil) return;
    const head = event.target?.closest?.(".room-item-head");
    if (!head || head.dataset.roomType !== "memo") return;
    event.preventDefault();
    openMemoRoom(head.dataset.roomId, { background: true });
  });

  // 방 우클릭 → 이름 변경(대표자 또는 방 이름 변경 권한 보유자)
  dom.roomList?.addEventListener("contextmenu", (event) => {
    // 그룹 머리줄 우클릭 → 그룹 관리 메뉴(방 관리 권한자만)
    const groupHead = event.target?.closest?.(".room-group-head");
    if (groupHead) {
      const channel = currentChannel();
      const groupId = groupHead.parentElement?.dataset.roomGroupId;
      if (!channel || !groupId || !canManageRooms(channel) || rolePreview.active) return;
      event.preventDefault();
      openChatContextMenu([
        { label: "이 그룹에 방 만들기", action: () => openRoomModal(groupId) },
        { label: "하위 그룹 만들기", action: () => openRoomGroupModal("", groupId) },
        { label: "그룹 이름 변경", action: () => openRoomGroupModal(groupId) },
        ...(isRoomMoveMenuWanted() ? roomMoveMenuItems("group", groupId, { x: event.clientX, y: event.clientY }) : []),
        { label: "그룹 삭제", danger: true, action: () => confirmRemoveRoomGroup(groupId) },
      ], { x: event.clientX, y: event.clientY });
      return;
    }
    const head = event.target?.closest?.(".room-item-head");
    if (!head) return;
    event.preventDefault();
    const roomId = head.dataset.roomId;
    const channel = currentChannel();
    const items = [];
    // 알림 켜고끄기는 권한과 무관하게 누구나 가능
    items.push({ label: isRoomMuted(roomId) ? "알림 켜기" : "알림 끄기", action: () => toggleRoomMute(roomId) });
    if (channel && (isChannelOwner(channel) || canRenameRoom(channel))) {
      items.push({ label: "방 설정", action: () => openRoomRenameModal(roomId) });
    }
    if (channel && canManageRooms(channel) && !rolePreview.active && isRoomMoveMenuWanted()) {
      items.push(...roomMoveMenuItems("room", roomId, { x: event.clientX, y: event.clientY }));
    }
    openChatContextMenu(items, { x: event.clientX, y: event.clientY });
  });

  // 방 이름 변경 모달
  dom.roomRenameClose?.addEventListener("click", closeRoomRenameModal);
  dom.roomRenameModal?.addEventListener("click", (e) => { if (e.target === dom.roomRenameModal) closeRoomRenameModal(); });
  dom.roomRenameConfirm?.addEventListener("click", confirmRoomRename);
  dom.roomPermsButton?.addEventListener("click", () => {
    const id = roomRenameTargetId;
    closeRoomRenameModal();
    openPermsModal(id);
  });
  dom.roomStatsButton?.addEventListener("click", () => {
    const id = roomRenameTargetId;
    closeRoomRenameModal();
    openRoomStatsModal(id);
  });
  dom.roomRenameInput?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirmRoomRename(); } });

  // 방 상단 헤더(제목) 클릭 → 바로 "방 설정" 열기(권한 있을 때만)
  dom.currentRoomName?.addEventListener("click", () => {
    const room = state.currentRoom;
    if (!room) return;
    const channel = state.channels.find((c) => c.id === room.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(room.id);
  });
  dom.chatRoomName?.addEventListener("click", () => {
    const active = state.activeChat;
    if (!active) return;
    const channel = state.channels.find((c) => c.id === active.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(active.roomId);
  });
  dom.memoRoomName?.addEventListener("click", () => {
    const memo = state.memo;
    if (!memo) return;
    const channel = state.channels.find((c) => c.id === memo.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(memo.roomId);
  });
  dom.drawRoomName?.addEventListener("click", () => {
    const draw = state.draw;
    if (!draw) return;
    const channel = state.channels.find((c) => c.id === draw.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(draw.roomId);
  });

  // 방 통계 모달
  dom.roomStatsClose?.addEventListener("click", closeRoomStatsModal);
  dom.roomStatsModal?.addEventListener("click", (e) => { if (e.target === dom.roomStatsModal) closeRoomStatsModal(); });

  dom.memberList?.addEventListener("click", (event) => {
    const channel = currentChannel();
    if (!channel) return;
    const ring = event.target?.closest?.("[data-ring-user]");
    if (ring) {
      sendSocket({ type: "call:ring", userId: ring.dataset.ringUser });
      state.rang = { ...state.rang, [ring.dataset.ringUser]: Date.now() };
      renderMemberList();
      setTimeout(renderMemberList, 20500);
      return;
    }
    const mgr = event.target?.closest?.("[data-manager-user-id]");
    if (mgr) {
      sendSocket({ type: "channel:set-manager", channelId: channel.id, userId: mgr.dataset.managerUserId, value: mgr.dataset.managerValue === "1" });
      return;
    }
    const kick = event.target?.closest?.("[data-kick-user-id]");
    if (kick) {
      if (window.confirm("이 멤버를 채널에서 내보낼까요?")) {
        sendSocket({ type: "channel:kick", channelId: channel.id, userId: kick.dataset.kickUserId });
      }
      return;
    }
    // 관리 버튼이 아닌 곳을 누르면 프로필 카드를 띄운다.
    const row = event.target?.closest?.("[data-profile-user]");
    if (row) openProfileCard(row.dataset.profileUser, row);
  });

  dom.channelMenuButton?.addEventListener("click", openChannelMenu);

  // 채널 만들기/참가 모달
  dom.channelModalClose?.addEventListener("click", closeChannelModal);
  dom.channelModal?.addEventListener("click", (e) => { if (e.target === dom.channelModal) closeChannelModal(); });
  dom.channelTabCreate?.addEventListener("click", () => setChannelModalTab("create"));
  dom.channelTabJoin?.addEventListener("click", () => setChannelModalTab("join"));
  dom.channelWho?.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-template]");
    if (!pick) return;
    dom.channelWho.querySelectorAll("[data-template]").forEach((b) => b.classList.toggle("active", b === pick));
    renderChannelMade();
  });
  dom.channelCreateForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    // 이름은 비워도 된다: "닉네임의 채널"
    const name = dom.channelCreateName.value.trim() || dom.channelCreateName.placeholder;
    const template = dom.channelWho?.querySelector(".active")?.dataset.template || "solo";
    setChannelModalMessage("만드는 중...", true);
    state.openFirstMemo = true;
    sendSocket({ type: "channel:create", name, template });
  });
  dom.channelJoinForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = dom.channelJoinCode.value.trim().toUpperCase();
    if (!code) { setChannelModalMessage("초대 코드를 입력해 주세요."); return; }
    setChannelModalMessage("참가 중...", true);
    sendSocket({ type: "channel:join", code });
  });

  // 방 추가 모달
  dom.roomModalClose?.addEventListener("click", closeRoomModal);
  dom.roomModal?.addEventListener("click", (e) => { if (e.target === dom.roomModal) closeRoomModal(); });
  dom.roomModalConfirm?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel || state.pendingRoomAdd) return;
    // 이름은 비워도 된다: 서버가 종류별 기본 이름(메모장 · 통화방 …)을 붙인다.
    const name = dom.roomModalName.value.trim();
    const type = document.querySelector('input[name="roomType"]:checked')?.value || "memo";
    localStorage.setItem("accordLastRoomType", type);
    setRoomModalMessage("추가 중...", true);
    dom.roomModalConfirm.disabled = true;
    // 창은 서버가 답할 때까지 열어 둔다: 실패하면 이유를 여기 보여 주고, 성공하면 새 방을 바로 연다(channels 처리부).
    state.pendingRoomAdd = { channelId: channel.id, type, known: new Set(channel.rooms.map((room) => room.id)) };
    clearTimeout(state.pendingRoomAddTimer);
    state.pendingRoomAddTimer = setTimeout(() => finishRoomAdd("응답이 없습니다. 연결을 확인하고 다시 눌러 주세요."), 8000);
    sendSocket({
      type: "channel:add-room",
      channelId: channel.id,
      name,
      roomType: type,
      parentGroupId: dom.roomModalParent?.value || "",
    });
  });
  dom.roomModalName?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    dom.roomModalConfirm?.click();
  });
  dom.roomTypeGrid?.addEventListener("change", updateRoomModalPlaceholder);

  // 채널 관리 모달
  dom.channelMenuClose?.addEventListener("click", closeChannelMenu);
  dom.channelMenuModal?.addEventListener("click", (e) => { if (e.target === dom.channelMenuModal) closeChannelMenu(); });
  dom.copyInviteButton?.addEventListener("click", async () => {
    const code = dom.channelInviteCode.textContent || "";
    try {
      await writeTextToClipboard(code);
      setChannelMenuMessage("초대 코드를 복사했습니다.", true);
    } catch {
      setChannelMenuMessage("복사에 실패했습니다.");
    }
  });
  dom.channelRenameButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel) return;
    const name = dom.channelRenameInput.value.trim();
    if (!name) { setChannelMenuMessage("이름을 입력해 주세요."); return; }
    sendSocket({ type: "channel:rename", channelId: channel.id, name });
    setChannelMenuMessage("저장했습니다.", true);
  });
  dom.channelRolesButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel || !isChannelOwner(channel)) return;
    closeChannelMenu();
    openPermsModal();
  });
  dom.channelLeaveButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel) return;
    if (window.confirm(`'${channel.name}' 채널에서 나갈까요?`)) {
      sendSocket({ type: "channel:leave", channelId: channel.id });
      closeChannelMenu();
    }
  });
  dom.channelDeleteButton?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel) return;
    if (window.confirm(`'${channel.name}' 채널을 삭제할까요? 되돌릴 수 없습니다.`)) {
      sendSocket({ type: "channel:delete", channelId: channel.id });
      closeChannelMenu();
    }
  });
}

function selectChannel(channelId) {
  if (!channelId || channelId === state.currentChannelId) return;
  // 다른 채널의 방을 보고 있었다면 닫는다(방 목록이 새 채널로 바뀌므로).
  if (state.activeChat && state.activeChat.channelId !== channelId) closeChatView();
  if (memoSessions().some((m) => m.channelId !== channelId)) closeMemoView();
  if (state.draw && state.draw.channelId !== channelId) closeDrawView();
  if (state.table && state.table.channelId !== channelId) closeTableView();
  if (state.activeLog && state.activeLog.channelId !== channelId) closeLogView();
  state.currentChannelId = channelId;
  renderChannels();
}

function openRoom(roomId, roomType) {
  // 다른 방을 보는 중에 새 통화방에 들어가면 화면은 두고 캡슐만 띄운다. 이미 들어간 통화방을 누르면 통화 화면.
  const viewing = viewedRoomId();
  if (roomType === "voice" && viewing && viewing !== state.currentRoom?.id && state.currentRoom?.id !== roomId) {
    joinRoom(roomId);
    return;
  }
  document.body.classList.remove("home-open");
  dom.layout?.classList.remove("mobile-rooms-open");
  dom.toggleRoomsButton?.setAttribute("aria-pressed", "false");
  if (roomType === "voice") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    joinRoom(roomId);
  } else if (roomType === "chat") {
    // 메모를 보고 있으면 메모(탭 포함)는 두고 채팅을 옆에 연다. 좁은 화면은 예전처럼 하나만.
    // 옆에 떠 있는 그 채팅방을 한 번 더 누르면 메모를 닫고 채팅만 넓게 본다.
    const again = document.body.classList.contains("chat-side") && state.activeChat?.roomId === roomId;
    const side = !again && memoSessions().length > 0 && !window.matchMedia("(max-width: 920px)").matches;
    if (!side) closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    openChatRoom(roomId);
    document.body.classList.toggle("chat-side", side && Boolean(state.activeChat));
    autoResizeChatInput(); // 옆 채팅으로 보이게 된 뒤 입력창 높이를 다시 잰다
  } else if (roomType === "memo") {
    if (!document.body.classList.contains("chat-side")) closeChatView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    openMemoRoom(roomId);
  } else if (roomType === "draw") {
    closeChatView();
    closeMemoView();
    closeTableView();
    closeLogView();
    closeAiView();
    openDrawRoom(roomId);
  } else if (roomType === "table") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeLogView();
    closeAiView();
    openTableRoom(roomId);
  } else if (roomType === "log") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeAiView();
    openLogRoom(roomId);
  } else if (roomType === "ai") {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    openAiRoom(roomId);
  } else {
    closeChatView();
    closeMemoView();
    closeDrawView();
    closeTableView();
    closeLogView();
    closeAiView();
    const meta = ROOM_TYPE_META[roomType] || {};
    setMessage(`${meta.label || "이 방"}은 다음 단계에서 열립니다. (준비 중)`);
  }
}

// ===== 채팅방 =====
const CHAT_UPLOAD_MAX = 50 * 1024 * 1024; // 50MB
const CHAT_GROUP_GAP = 5 * 60 * 1000; // 5분 이내 같은 사람 메시지는 묶어서 표시
const CHAT_TYPING_TTL = 5000;
const CHAT_MAX_FILES = 10;

function findRoomInChannels(roomId) {
  for (const channel of state.channels) {
    const room = (channel.rooms || []).find((r) => r.id === roomId);
    if (room) return { channel, room };
  }
  return null;
}

function openChatRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.activeChat?.roomId === roomId) {
    document.body.classList.add("chat-open");
    if (!isMobileWeb()) dom.chatInput?.focus(); // 모바일은 방을 열 때마다 키보드가 메시지를 가린다
    return;
  }
  state.activeChat = { roomId, channelId: found.channel.id, name: found.room.name };
  state.chatMessages = [];
  state.chatPendingFiles = [];
  clearChatTypers();
  delete state.chatUnread[roomId];
  delete state.chatMentions[roomId];
  document.body.classList.add("chat-open");
  if (dom.chatRoomName) dom.chatRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.chatRoomName, found.channel);
  if (dom.chatSubtitle) dom.chatSubtitle.textContent = found.channel.name;
  if (dom.chatMessages) dom.chatMessages.innerHTML = '<p class="chat-loading">불러오는 중…</p>';
  renderChatAttachments();
  setChatHint("");
  if (dom.chatInput) { dom.chatInput.value = ""; autoResizeChatInput(); }
  clearChatInputPreview();
  closeChatMentionMenu();
  closeEmojiPicker();
  applyChatReadOnly(found);
  sendSocket({ type: "chat:open", roomId });
  renderRooms();
  if (!isMobileWeb()) dom.chatInput?.focus();
}

// 읽기 전용 방에서는 대표자가 아닌 사람의 입력창을 잠근다.
function applyChatReadOnly(found) {
  const writable = canWriteRoom(found.channel, found.room);
  if (state.activeChat) state.activeChat.writable = writable;
  if (dom.chatInput) {
    dom.chatInput.disabled = !writable;
    dom.chatInput.placeholder = writable ? "메시지를 입력하세요" : "읽기 전용 방입니다 (대표자만 작성)";
  }
  const canAttach = writable && canAttachCh(found.channel);
  if (dom.chatSendButton) dom.chatSendButton.disabled = !writable;
  if (dom.chatAttachButton) {
    dom.chatAttachButton.disabled = !canAttach;
    dom.chatAttachButton.title = canAttach ? "파일 첨부" : "파일 첨부 권한이 없어요";
  }
  if (dom.chatEmojiButton) dom.chatEmojiButton.disabled = !writable;
  if (!writable) closeEmojiPicker();
}

function closeChatView() {
  if (!state.activeChat) return;
  sendSocket({ type: "chat:close" });
  state.activeChat = null;
  state.chatPendingFiles = [];
  clearChatTypers();
  closeChatMentionMenu();
  closeEmojiPicker();
  clearChatInputPreview();
  document.body.classList.remove("chat-open", "chat-side");
  exitFocusMode();
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 채팅방이 사라졌거나 이름이 바뀌었는지 확인한다.
function verifyActiveChat() {
  if (!state.activeChat) return;
  const found = findRoomInChannels(state.activeChat.roomId);
  if (!found || found.room.type !== "chat") { closeChatView(); return; }
  state.activeChat.name = found.room.name;
  state.activeChat.channelId = found.channel.id;
  if (dom.chatRoomName) dom.chatRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.chatRoomName, found.channel);
  if (dom.chatSubtitle) dom.chatSubtitle.textContent = found.channel.name;
  applyChatReadOnly(found); // 읽기 전용 설정이 바뀌었을 수 있어 재적용
  renderChatMessages(); // 멤버 정보가 새로 도착했을 수 있어 아바타 갱신
}

// ===== AI방 (다같이 쓰는 AI 대화방) =====
// 각자 자기 입력창을 쓰고, 입력 중인 내용은 남에게 미리보기로만 보인다(입력창 공유 없음).
let aiDraftTimer = 0;
let aiDraftPruneTimer = 0;

function openAiRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.ai?.roomId === roomId) {
    document.body.classList.add("ai-open");
    // 폰·폴드에서는 들어가자마자 키보드가 대화를 가리지 않게 자동 포커스하지 않는다.
    if (!isMobileWeb()) dom.aiInput?.focus();
    return;
  }
  state.ai = {
    roomId,
    channelId: found.channel.id,
    name: found.room.name,
    config: found.channel.aiConfig || { hasKey: false, model: "" },
    memory: { prompt: "", notes: "" },
    settings: { model: "", thinking: "auto" },
    sessions: [],
    activeSessionId: "",
    messages: [],
    files: [],
    thinking: false,
    writable: true,
    remoteDrafts: {}, // byId -> { name, text, at }
    composing: false,
  };
  document.body.classList.add("ai-open");
  if (dom.aiRoomName) dom.aiRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.aiRoomName, found.channel);
  if (dom.aiSubtitle) dom.aiSubtitle.textContent = found.channel.name;
  if (dom.aiMessages) dom.aiMessages.innerHTML = '<p class="ai-empty">불러오는 중…</p>';
  if (dom.aiSessions) dom.aiSessions.hidden = true;
  if (dom.aiMemory) dom.aiMemory.hidden = true;
  dom.aiHistoryButton?.setAttribute("aria-pressed", "false");
  dom.aiMemoryButton?.setAttribute("aria-pressed", "false");
  if (dom.aiDrafts) dom.aiDrafts.innerHTML = "";
  if (dom.aiInput) { dom.aiInput.value = ""; autoResizeAi(); }
  for (const f of state.aiPendingFiles) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
  state.aiPendingFiles = [];
  renderAiAttachments();
  setAiHint("");
  closeAiRefMenu();
  renderAiControls();
  sendSocket({ type: "ai:open", roomId });
  sendSocket({ type: "ai:models", channelId: found.channel.id });
  renderRooms();
  if (!isMobileWeb()) dom.aiInput?.focus();
}

function closeAiView() {
  if (!state.ai) return;
  sendSocket({ type: "ai:close" });
  state.ai = null;
  clearTimeout(aiDraftPruneTimer);
  closeAiRefMenu();
  if (dom.aiDrafts) dom.aiDrafts.innerHTML = "";
  if (dom.aiMemory) dom.aiMemory.hidden = true;
  document.body.classList.remove("ai-open");
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 AI방이 사라졌거나 이름/설정이 바뀌었는지 확인한다.
function verifyActiveAi() {
  if (!state.ai) return;
  const found = findRoomInChannels(state.ai.roomId);
  if (!found || found.room.type !== "ai") { closeAiView(); return; }
  state.ai.name = found.room.name;
  state.ai.channelId = found.channel.id;
  state.ai.config = found.channel.aiConfig || state.ai.config;
  state.ai.writable = canWriteRoom(found.channel, found.room);
  if (dom.aiRoomName) dom.aiRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.aiRoomName, found.channel);
  if (dom.aiSubtitle) dom.aiSubtitle.textContent = found.channel.name;
  applyAiWritable();
}

function applyAiState(msg) {
  if (!state.ai || msg.roomId !== state.ai.roomId) return;
  if (msg.config) state.ai.config = msg.config;
  if (msg.memory) state.ai.memory = msg.memory;
  if (msg.settings) state.ai.settings = msg.settings;
  state.ai.sessions = Array.isArray(msg.sessions) ? msg.sessions : [];
  state.ai.activeSessionId = msg.activeSessionId || "";
  state.ai.messages = Array.isArray(msg.messages) ? msg.messages : [];
  state.ai.files = Array.isArray(msg.files) ? msg.files : [];
  state.ai.thinking = Boolean(msg.thinking);
  if (typeof msg.writable === "boolean") state.ai.writable = msg.writable;
  const now = Date.now();
  state.ai.remoteDrafts = {};
  for (const d of Array.isArray(msg.drafts) ? msg.drafts : []) {
    if (d && d.byId && d.text) state.ai.remoteDrafts[d.byId] = { name: d.byName || "누군가", text: d.text, at: now };
  }
  renderAiControls();
  renderAiMemory();
  renderAiFiles();
  renderAiSessions();
  renderAiMessages();
  renderAiThinking();
  renderAiDrafts();
  applyAiWritable();
}

function renderAiControls() {
  if (!state.ai || !dom.aiModelSelect || !dom.aiThinkingSelect) return;
  const st = state.ai.settings || { model: "", thinking: "auto", refScope: true };
  const chDefault = state.ai.config?.model;
  const models = state.aiModels[state.ai.channelId] || [];
  dom.aiModelSelect.innerHTML = "";
  dom.aiModelSelect.append(new Option(chDefault ? `모델: 채널 기본 (${chDefault})` : "모델을 고르세요", "", false, !st.model));
  for (const [provider, label] of Object.entries(AI_PROVIDERS)) {
    const list = models.filter((m) => m.provider === provider);
    if (!list.length) continue;
    const group = document.createElement("optgroup");
    group.label = label;
    for (const { id } of list) group.append(new Option(/image/i.test(id) ? `${id} (그림)` : id, id, false, id === st.model));
    dom.aiModelSelect.append(group);
  }
  // 목록에 없는 모델(채널이 자유 입력한 값 등)도 선택 상태로 보이게 한 항목 추가.
  if (st.model && !models.some((m) => m.id === st.model)) {
    dom.aiModelSelect.append(new Option(st.model, st.model, false, true));
  }
  dom.aiThinkingSelect.innerHTML = "";
  for (const [v, l] of AI_THINKING_CHOICES) dom.aiThinkingSelect.append(new Option(l, v, false, v === st.thinking));
  const ro = state.ai.writable === false;
  dom.aiModelSelect.disabled = ro;
  // 서버는 Gemini 2.5 계열에서만 thinkingConfig 를 보낸다. 그 외 모델에선 생각 수준이 무의미하므로 비활성.
  const eff = st.model || state.ai.config?.model || "";
  const thinkable = /2\.5/.test(eff) && !/image/i.test(eff);
  dom.aiThinkingSelect.disabled = ro || !thinkable;
  dom.aiThinkingSelect.title = thinkable ? "생각 수준" : "이 모델은 생각 수준 조절을 지원하지 않습니다";
  if (dom.aiRefScopeToggle) {
    dom.aiRefScopeToggle.checked = st.refScope !== false;
    dom.aiRefScopeToggle.disabled = ro;
  }
}

function renderAiSessions() {
  const box = dom.aiSessions;
  if (!box || !state.ai) return;
  box.innerHTML = "";
  if (!state.ai.sessions.length) {
    const p = document.createElement("p");
    p.className = "ai-sessions-empty";
    p.textContent = "대화 기록이 없습니다.";
    box.append(p);
    return;
  }
  for (const s of [...state.ai.sessions].reverse()) {
    const row = document.createElement("div");
    row.className = "ai-session-row";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ai-session-item" + (s.id === state.ai.activeSessionId ? " active" : "");
    btn.dataset.sessionId = s.id;
    const title = document.createElement("span");
    title.textContent = s.title || "새 대화";
    const meta = document.createElement("span");
    meta.className = "ai-session-meta";
    meta.textContent = `${s.count || 0}개 메시지 · ${s.createdAt ? new Date(s.createdAt).toLocaleDateString() : ""}`;
    btn.append(title, meta);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ai-session-del";
    del.dataset.delSession = s.id;
    del.title = "이 대화 삭제";
    del.textContent = "✕";
    row.append(btn, del);
    box.append(row);
  }
}

function renderAiMessages() {
  const box = dom.aiMessages;
  if (!box || !state.ai) return;
  box.innerHTML = "";
  if (!state.ai.messages.length) {
    const p = document.createElement("p");
    p.className = "ai-empty";
    p.textContent = "무엇이든 물어보세요. 이 방의 모두가 같은 대화를 봅니다.";
    box.append(p);
    return;
  }
  for (const m of state.ai.messages) {
    const row = document.createElement("div");
    row.className = "ai-msg chat-msg " + (m.role === "user" ? "user" : "model");
    const role = document.createElement("div");
    role.className = "ai-msg-role";
    role.textContent = m.role === "user" ? (m.name || "누군가") : (m.model ? `AI · ${m.model}` : "AI");
    const body = document.createElement("div");
    body.className = "ai-msg-body chat-msg-text";
    // 마크다운 렌더(채팅과 동일 파서). 맨션·이모지는 AI방과 무관하므로 빈 값으로 넘긴다.
    body.innerHTML = renderChatText(m.text || "", Object.create(null), []); // 빈 맵도 프로토타입 없이(:constructor: 오인 방지)
    for (const url of Array.isArray(m.images) ? m.images : []) {
      if (typeof url !== "string" || !url.startsWith("/uploads/")) continue;
      // 채팅과 같은 컴포넌트 재사용 → 클릭 시 크게 보기, 우클릭/⋯로 저장·복사 가능.
      const imgBox = renderChatFile({ url, kind: "image", name: url.split("/").pop() || "생성된 이미지" });
      imgBox.querySelector("img")?.addEventListener("load", () => { if (dom.aiScroll) dom.aiScroll.scrollTop = dom.aiScroll.scrollHeight; });
      body.append(imgBox);
    }
    // 사용자가 이번 메시지에 첨부한 파일(방 지식과 별개, 이 메시지에만).
    for (const f of Array.isArray(m.files) ? m.files : []) {
      if (typeof f?.url !== "string" || !f.url.startsWith("/uploads/")) continue;
      body.append(renderChatFile({ url: f.url, kind: f.kind, name: f.name }));
    }
    row.append(role, body);
    if (m.text) {
      const actions = document.createElement("div");
      actions.className = "chat-msg-actions";
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "chat-act more";
      copyBtn.textContent = "📋";
      copyBtn.title = "텍스트 복사";
      copyBtn.addEventListener("click", (e) => { e.stopPropagation(); copyAiText(m.text); });
      actions.append(copyBtn);
      row.append(actions);
    }
    box.append(row);
  }
  if (dom.aiScroll) dom.aiScroll.scrollTop = dom.aiScroll.scrollHeight;
}

function renderAiMemory() {
  if (!state.ai) return;
  const mem = state.ai.memory || { prompt: "", notes: "" };
  // 편집 중이 아닐 때만 값을 덮어써서 입력을 방해하지 않는다.
  if (dom.aiMemoryPrompt && document.activeElement !== dom.aiMemoryPrompt) dom.aiMemoryPrompt.value = mem.prompt || "";
  if (dom.aiMemoryNotes && document.activeElement !== dom.aiMemoryNotes) dom.aiMemoryNotes.value = mem.notes || "";
  const ro = state.ai.writable === false;
  if (dom.aiMemoryPrompt) dom.aiMemoryPrompt.disabled = ro;
  if (dom.aiMemoryNotes) dom.aiMemoryNotes.disabled = ro;
  if (dom.aiMemorySave) dom.aiMemorySave.disabled = ro;
}

function setAiMemoryState(text, ok = false) {
  if (!dom.aiMemoryState) return;
  dom.aiMemoryState.textContent = text || "";
  dom.aiMemoryState.classList.toggle("ok", Boolean(ok));
}

// ----- 이 AI방 파일(GPT 프로젝트 파일처럼, 방의 모든 대화에서 AI가 참고) -----
function renderAiFiles() {
  const box = dom.aiFilesList;
  if (!box || !state.ai) return;
  box.innerHTML = "";
  const files = state.ai.files || [];
  if (!files.length) {
    const p = document.createElement("p");
    p.className = "ai-sessions-empty";
    p.textContent = "추가된 파일이 없습니다.";
    box.append(p);
    return;
  }
  const ro = state.ai.writable === false;
  for (const f of files) {
    const row = document.createElement("div");
    row.className = "ai-session-row";
    const item = document.createElement("span");
    item.className = "ai-session-item";
    const title = document.createElement("span");
    title.textContent = f.name || "파일";
    const meta = document.createElement("span");
    meta.className = "ai-session-meta";
    meta.textContent = formatBytes(f.size || 0);
    item.append(title, meta);
    row.append(item);
    if (!ro) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ai-session-del";
      del.dataset.delFile = f.id;
      del.title = "이 파일 삭제";
      del.textContent = "✕";
      row.append(del);
    }
    box.append(row);
  }
}

// 방 지식(GPT 프로젝트 파일처럼 이 방의 모든 대화에서 참고) — 사이드바 "이 AI방 파일" 패널에서 추가.
async function handleAiRoomFiles(fileList) {
  if (!state.ai) return;
  for (const file of [...fileList]) {
    if (file.size > CHAT_UPLOAD_MAX) { setAiHint(`${file.name}: 50MB를 넘어 첨부할 수 없습니다.`); continue; }
    setAiHint(`${file.name} 업로드 중…`);
    try {
      const result = await uploadChatFile(file);
      sendSocket({
        type: "ai:add-file", roomId: state.ai.roomId,
        url: result.url, name: file.name, size: result.size, mime: result.mime || file.type,
      });
      setAiHint(`${file.name} 추가됨 · 이 방의 모든 대화에서 참고합니다.`);
    } catch (error) {
      setAiHint(error.message || "업로드에 실패했습니다.");
    }
  }
}

// 이번 메시지에만 붙는 첨부(채팅 첨부와 같은 느낌) — 방 지식과 달리 이 대화 턴에만 쓰인다.
async function handleAiPendingFiles(fileList) {
  if (!state.ai) return;
  for (const file of [...fileList]) {
    if (state.aiPendingFiles.length >= AI_ATTACH_MAX_FILES) {
      setAiHint(`한 메시지에 최대 ${AI_ATTACH_MAX_FILES}개까지 첨부할 수 있습니다.`);
      break;
    }
    if (file.size > CHAT_UPLOAD_MAX) { setAiHint(`${file.name}: 50MB를 넘어 첨부할 수 없습니다.`); continue; }
    const isImage = (file.type || "").startsWith("image/");
    const entry = {
      name: file.name,
      size: file.size,
      mime: file.type || "application/octet-stream",
      kind: isImage ? "image" : "file",
      uploading: true,
      url: "",
      previewUrl: isImage ? URL.createObjectURL(file) : "",
    };
    state.aiPendingFiles.push(entry);
    renderAiAttachments();
    setAiHint("");
    try {
      const result = await uploadChatFile(file);
      entry.url = result.url;
      entry.size = Number.isFinite(result.size) ? result.size : entry.size;
      entry.mime = result.mime || entry.mime;
      entry.uploading = false;
      if (isImage && entry.size > AI_ATTACH_MAX_BYTES) setAiHint(`${entry.name}: 용량이 커서 AI가 이미지를 보지 못할 수 있습니다.`);
      renderAiAttachments();
    } catch (error) {
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
      state.aiPendingFiles = state.aiPendingFiles.filter((f) => f !== entry);
      renderAiAttachments();
      setAiHint(error.message || "업로드에 실패했습니다.");
    }
  }
}

function renderAiAttachments() {
  const box = dom.aiAttachments;
  if (!box) return;
  box.innerHTML = "";
  if (!state.aiPendingFiles.length) { box.hidden = true; return; }
  box.hidden = false;
  for (const f of state.aiPendingFiles) {
    const chip = document.createElement("div");
    chip.className = "chat-attach-chip" + (f.uploading ? " uploading" : "");
    if (f.kind === "image" && (f.previewUrl || f.url)) {
      chip.classList.add("has-thumb");
      const thumb = document.createElement("img");
      thumb.className = "chat-attach-thumb";
      thumb.src = f.previewUrl || f.url;
      thumb.alt = f.name || "이미지";
      chip.append(thumb);
    }
    const label = document.createElement("span");
    label.className = "chat-attach-name";
    label.textContent = f.uploading ? `${f.name} · 업로드 중…` : `${f.name} · ${formatBytes(f.size)}`;
    chip.append(label);
    if (!f.uploading) {
      const remove = document.createElement("button");
      remove.className = "chat-attach-remove";
      remove.type = "button";
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        state.aiPendingFiles = state.aiPendingFiles.filter((x) => x !== f);
        renderAiAttachments();
      });
      chip.append(remove);
    }
    box.append(chip);
  }
}

function renderAiThinking() {
  if (dom.aiThinking) dom.aiThinking.hidden = !state.ai?.thinking;
}

function applyAiWritable() {
  if (!state.ai) return;
  const cfg = state.ai.config || {};
  const ok = state.ai.writable !== false;
  if (dom.aiInput) {
    dom.aiInput.disabled = !ok;
    dom.aiInput.placeholder = ok
      ? (cfg.hasKey ? "무엇이든 물어보세요 · #로 방 참조 · 결과는 전원 공유" : "채널 관리 → AI방 설정에서 API 키를 등록하세요")
      : "읽기 전용 방입니다";
  }
  if (dom.aiSendButton) dom.aiSendButton.disabled = !ok;
  if (dom.aiNewButton) dom.aiNewButton.disabled = !ok;
  if (dom.aiAttachButton) dom.aiAttachButton.disabled = !ok;
  if (dom.aiRoomFileButton) dom.aiRoomFileButton.disabled = !ok;
  renderAiMemory();
  renderAiFiles();
  renderAiControls();
}

function setAiHint(text) {
  if (dom.aiComposerHint) dom.aiComposerHint.textContent = text || "";
}

async function copyAiText(text) {
  try {
    await writeTextToClipboard(text);
  } catch {
    if (!copyTextWithFallback(text)) { setAiHint("복사에 실패했습니다."); return; }
  }
  setAiHint("복사했습니다.");
  setTimeout(() => setAiHint(""), 1500);
}

function autoResizeAi() {
  const el = dom.aiInput;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(180, el.scrollHeight) + "px";
}

function handleAiIncomingMessage(msg) {
  if (!state.ai || msg.roomId !== state.ai.roomId) return;
  // 다른 세션 앞으로 온 메시지(주로 세션 전환 직전에 시작된 응답)는 무시한다.
  // 서버엔 저장되므로 해당 세션을 열면 보인다. ai:new / ai:switch 는 별도 ai:state 로 따라간다.
  if (msg.sessionId && state.ai.activeSessionId && msg.sessionId !== state.ai.activeSessionId) return;
  state.ai.messages.push(msg.message);
  if (state.ai.messages.length > 400) state.ai.messages.shift();
  renderAiMessages();
}

// ----- 입력 미리보기(draft): 내가 입력 중인 내용을 남에게만 보여준다 -----
function sendAiDraft() {
  if (!state.ai) return;
  if (aiDraftTimer) return;
  aiDraftTimer = setTimeout(() => {
    aiDraftTimer = 0;
    if (!state.ai || !dom.aiInput) return;
    sendSocket({ type: "ai:draft", roomId: state.ai.roomId, text: dom.aiInput.value });
  }, AI_DRAFT_THROTTLE);
}

function clearMyDraft() {
  if (state.ai) sendSocket({ type: "ai:draft", roomId: state.ai.roomId, text: "" });
}

function handleAiDraft(msg) {
  if (!state.ai || msg.roomId !== state.ai.roomId) return;
  if (msg.byId && msg.byId === state.auth.user?.id) return;
  const drafts = state.ai.remoteDrafts || (state.ai.remoteDrafts = {});
  if (!msg.text) delete drafts[msg.byId];
  else drafts[msg.byId] = { name: msg.byName || "누군가", text: msg.text, at: Date.now() };
  renderAiDrafts();
}

// 갱신 없이 오래된 "입력 중" 표시는 걷어낸다.
function renderAiDrafts() {
  const box = dom.aiDrafts;
  if (!box || !state.ai) return;
  const drafts = state.ai.remoteDrafts || {};
  const now = Date.now();
  box.innerHTML = "";
  let live = 0;
  for (const [id, d] of Object.entries(drafts)) {
    if (!d || !d.text || now - (d.at || 0) > AI_DRAFT_TTL) { delete drafts[id]; continue; }
    live++;
    if (live > 3) continue; // 표시는 최대 3명까지(줄 자체도 CSS 로 한 줄 말줄임).
    const line = document.createElement("p");
    line.className = "ai-draft-line";
    const who = document.createElement("b");
    who.textContent = `${d.name} 입력 중`;
    line.append(who, document.createTextNode(`: ${d.text}`));
    box.append(line);
  }
  clearTimeout(aiDraftPruneTimer);
  if (live) aiDraftPruneTimer = setTimeout(renderAiDrafts, AI_DRAFT_TTL + 500);
}

// ----- #방이름 자동완성: 같은 채널의 메모장·채팅방을 골라 넣는다(서버가 canAccessRoom 재확인) -----
// 서버는 아는 방 이름을 #뒤 문자열 앞머리와 대조하므로 공백 있는 이름도 된다. #이 든 이름만 제외(accord: 블록 문법과 충돌).
const aiRefState = { items: [], index: 0, start: -1, end: -1 };

function closeAiRefMenu() {
  aiRefState.items = [];
  aiRefState.index = 0;
  aiRefState.start = -1;
  aiRefState.end = -1;
  if (dom.aiRefMenu) { dom.aiRefMenu.hidden = true; dom.aiRefMenu.innerHTML = ""; }
}

// groupId 가 속한 최상위(맨 바깥) 그룹 id. 그룹 밖(채널 루트)이면 "". server.js topRoomGroupId 와 동일 규칙.
function topRoomGroupId(channel, groupId) {
  const groups = channel?.roomGroups || [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const seen = new Set();
  let cur = String(groupId || "");
  while (cur) {
    if (seen.has(cur)) return "";
    seen.add(cur);
    const g = byId.get(cur);
    if (!g) return "";
    const parent = String(g.parentGroupId || "");
    if (!parent) return cur;
    cur = parent;
  }
  return "";
}

function updateAiRefMenu() {
  const input = dom.aiInput;
  const menu = dom.aiRefMenu;
  // composing 중에도 목록은 계속 갱신한다 — 여기서 닫으면 한글 입력 중(글자 조합 중) 메뉴가 깜빡이며 사라진다.
  // Enter/Tab으로 실제 삽입하는 쪽(handleAiRefKeydown)에서만 composing 을 막으면 충분하다.
  if (!input || !menu || input.disabled || !state.ai) { closeAiRefMenu(); return; }
  const caret = input.selectionStart ?? input.value.length;
  if (caret !== (input.selectionEnd ?? caret)) { closeAiRefMenu(); return; }
  // 공백 있는 방 이름을 이어 칠 수 있게 줄 끝까지 받는다(매칭되는 방이 없으면 아래에서 메뉴가 닫힌다).
  const match = input.value.slice(0, caret).match(/(?:^|\s)#([^#\n]{0,40})$/u);
  if (!match) { closeAiRefMenu(); return; }
  const query = (match[1] || "").toLocaleLowerCase("ko");
  const channel = state.channels.find((c) => c.id === state.ai.channelId);
  const aiRoom = channel?.rooms?.find((r) => r.id === state.ai.roomId);
  const scopeRoot = state.ai.settings?.refScope === false ? "" : topRoomGroupId(channel, aiRoom?.groupId);
  const rooms = (channel?.rooms || []).filter((r) => {
    if (r.type === "voice") return false; // 서버 aiRefCandidates 와 같게 — 음성방 말고는 다 참조할 수 있다
    if (String(r.name || "").includes("#")) return false; // #이 든 이름은 참조 문법과 충돌
    if (scopeRoot && topRoomGroupId(channel, r.groupId) !== scopeRoot) return false; // AI방이 그룹 안이면 그 그룹 밖 방은 제외
    return !query || String(r.name).toLocaleLowerCase("ko").includes(query);
  }); // 개수 제한 없음 — 메뉴가 스크롤된다(자르면 뒤쪽 방은 이름을 쳐야만 보였다)
  if (!rooms.length) { closeAiRefMenu(); return; }
  aiRefState.items = rooms;
  aiRefState.index = Math.min(aiRefState.index, rooms.length - 1);
  aiRefState.start = caret - match[1].length - 1;
  aiRefState.end = caret;
  renderAiRefMenu();
}

function renderAiRefMenu() {
  const menu = dom.aiRefMenu;
  if (!menu || !aiRefState.items.length) { closeAiRefMenu(); return; }
  menu.innerHTML = "";
  aiRefState.items.forEach((room, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-mention-option" + (index === aiRefState.index ? " active" : "");
    button.dataset.refIndex = String(index);
    const meta = ROOM_TYPE_META[room.type] || {};
    const icon = document.createElement("span");
    icon.className = "room-icon";
    icon.textContent = meta.icon || "";
    const label = document.createElement("span");
    label.className = "chat-mention-option-label";
    const name = document.createElement("b");
    name.textContent = room.name;
    const kind = document.createElement("em");
    kind.textContent = meta.label || "";
    label.append(name, kind);
    button.append(icon, label);
    menu.append(button);
  });
  menu.hidden = false;
  menu.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}

function insertAiRef(index = aiRefState.index) {
  const input = dom.aiInput;
  const room = aiRefState.items[index];
  if (!input || !room || aiRefState.start < 0) return;
  input.setRangeText(`#${room.name} `, aiRefState.start, aiRefState.end, "end");
  input.focus();
  closeAiRefMenu();
  autoResizeAi();
  if (!state.ai?.composing) sendAiDraft();
}

function handleAiRefKeydown(event) {
  if (!aiRefState.items.length || dom.aiRefMenu?.hidden) return false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    aiRefState.index = (aiRefState.index + step + aiRefState.items.length) % aiRefState.items.length;
    renderAiRefMenu();
    return true;
  }
  if (((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") && !event.isComposing && !state.ai?.composing) {
    event.preventDefault();
    insertAiRef();
    return true;
  }
  if (event.key === "Escape") { event.preventDefault(); closeAiRefMenu(); return true; }
  return false;
}

function sendAiPrompt() {
  if (!state.ai || !dom.aiInput) return;
  if (state.aiPendingFiles.some((f) => f.uploading)) { setAiHint("파일 업로드가 끝난 뒤 보낼 수 있습니다."); return; }
  const text = dom.aiInput.value.trim();
  const files = state.aiPendingFiles.filter((f) => f.url).map((f) => ({ url: f.url, name: f.name, size: f.size, mime: f.mime, kind: f.kind }));
  if (!text && !files.length) return;
  if (state.ai.writable === false) { setAiHint("읽기 전용 방입니다."); return; }
  if (!state.ai.config?.hasKey) { setAiHint("API 키가 없습니다. 채널 관리 → AI방 설정에서 Gemini, Claude, GPT 키 중 하나를 등록하세요."); return; }
  if (state.ai.thinking) { setAiHint("AI가 응답 중입니다. 잠시 후 시도하세요."); return; }
  setAiHint("");
  sendSocket({ type: "ai:send", roomId: state.ai.roomId, text, files });
  dom.aiInput.value = "";
  autoResizeAi();
  clearMyDraft();
  closeAiRefMenu();
  for (const f of state.aiPendingFiles) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
  state.aiPendingFiles = [];
  renderAiAttachments();
}

function bindAiEvents() {
  dom.aiInput?.addEventListener("input", () => {
    autoResizeAi();
    if (!state.ai?.composing) sendAiDraft();
    updateAiRefMenu();
  });
  dom.aiInput?.addEventListener("compositionstart", () => { if (state.ai) state.ai.composing = true; });
  dom.aiInput?.addEventListener("compositionend", () => {
    if (state.ai) state.ai.composing = false;
    sendAiDraft();
    updateAiRefMenu();
  });
  dom.aiInput?.addEventListener("keydown", (e) => {
    if (handleAiRefKeydown(e)) return;
    // 소프트 키보드엔 Shift+Enter 가 없어 안드로이드 앱에선 Enter = 줄바꿈, 보내기는 버튼으로.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !state.ai?.composing && !isAndroidApp()) {
      e.preventDefault();
      sendAiPrompt();
    }
  });
  for (const eventName of ["click", "keyup"]) {
    dom.aiInput?.addEventListener(eventName, (e) => {
      if (eventName === "keyup" && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) return;
      updateAiRefMenu();
    });
  }
  dom.aiRefMenu?.addEventListener("pointerdown", (e) => e.preventDefault());
  dom.aiRefMenu?.addEventListener("click", (e) => {
    const option = e.target?.closest?.("[data-ref-index]");
    if (option) insertAiRef(Number(option.dataset.refIndex));
  });
  dom.aiInput?.addEventListener("blur", () => { clearMyDraft(); closeAiRefMenu(); });
  dom.aiSendButton?.addEventListener("click", sendAiPrompt);
  dom.aiNewButton?.addEventListener("click", () => {
    if (state.ai) sendSocket({ type: "ai:new", roomId: state.ai.roomId });
  });
  dom.aiHistoryButton?.addEventListener("click", () => toggleAiAside("sessions"));
  dom.aiMemoryButton?.addEventListener("click", () => toggleAiAside("memory"));
  dom.aiModelSelect?.addEventListener("change", () => {
    if (state.ai) sendSocket({ type: "ai:set-settings", roomId: state.ai.roomId, model: dom.aiModelSelect.value });
  });
  dom.aiThinkingSelect?.addEventListener("change", () => {
    if (state.ai) sendSocket({ type: "ai:set-settings", roomId: state.ai.roomId, thinking: dom.aiThinkingSelect.value });
  });
  dom.aiRefScopeToggle?.addEventListener("change", () => {
    if (state.ai) sendSocket({ type: "ai:set-settings", roomId: state.ai.roomId, refScope: dom.aiRefScopeToggle.checked });
  });
  dom.aiSessions?.addEventListener("click", (e) => {
    if (!state.ai) return;
    const del = e.target?.closest?.("[data-del-session]");
    if (del) {
      // 두 번 눌러 삭제(모달 없이). 첫 클릭 = 확인 표시, 3초 뒤 원복.
      if (del.dataset.armed === "1") {
        sendSocket({ type: "ai:delete", roomId: state.ai.roomId, sessionId: del.dataset.delSession });
      } else {
        del.dataset.armed = "1";
        del.textContent = "삭제?";
        del.classList.add("armed");
        setTimeout(() => { del.dataset.armed = ""; del.textContent = "✕"; del.classList.remove("armed"); }, 3000);
      }
      return;
    }
    const item = e.target?.closest?.("[data-session-id]");
    if (!item) return;
    if (item.dataset.sessionId === state.ai.activeSessionId) return;
    sendSocket({ type: "ai:switch", roomId: state.ai.roomId, sessionId: item.dataset.sessionId });
    // 좁은 화면에선 기록 목록이 대화를 덮는 오버레이라, 고르면 닫아 대화를 보여 준다.
    if (matchMedia("(max-width: 720px)").matches) toggleAiAside("sessions");
  });
  dom.aiMemorySave?.addEventListener("click", () => {
    if (!state.ai || state.ai.writable === false) return;
    sendSocket({
      type: "ai:set-memory",
      roomId: state.ai.roomId,
      prompt: dom.aiMemoryPrompt?.value || "",
      notes: dom.aiMemoryNotes?.value || "",
    });
    setAiMemoryState("저장 중…");
  });
  dom.aiAttachButton?.addEventListener("click", () => dom.aiFileInput?.click());
  dom.aiFileInput?.addEventListener("change", () => {
    if (dom.aiFileInput.files?.length) handleAiPendingFiles(dom.aiFileInput.files);
    dom.aiFileInput.value = "";
  });
  dom.aiInput?.addEventListener("paste", (event) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) { event.preventDefault(); handleAiPendingFiles(files); }
  });
  dom.aiRoomFileButton?.addEventListener("click", () => dom.aiRoomFileInput?.click());
  dom.aiRoomFileInput?.addEventListener("change", () => {
    if (dom.aiRoomFileInput.files?.length) handleAiRoomFiles(dom.aiRoomFileInput.files);
    dom.aiRoomFileInput.value = "";
  });
  dom.aiFilesList?.addEventListener("click", (e) => {
    const del = e.target?.closest?.("[data-del-file]");
    if (del && state.ai) sendSocket({ type: "ai:remove-file", roomId: state.ai.roomId, fileId: del.dataset.delFile });
  });
  dom.adminAiPromptSave?.addEventListener("click", () => {
    sendSocket({ type: "admin:set-ai-prompt", prompt: dom.adminAiPrompt?.value || "" });
  });
  dom.aiSettingsSave?.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel || !isChannelOwner(channel)) return;
    const payload = { type: "channel:set-ai", channelId: channel.id, keys: {} };
    for (const [provider, input] of Object.entries(dom.aiKeyInputs)) {
      const key = input.value.trim();
      input.value = "";
      if (!key) continue; // 빈칸 저장은 키를 건드리지 않음(모델만 변경 가능)
      payload.keys[provider] = key;
      setAiKeyPlaceholder(provider, true);
    }
    if (dom.aiModelInput) payload.model = dom.aiModelInput.value.trim();
    sendSocket(payload);
    sendSocket({ type: "ai:models", channelId: channel.id });
    setAiSettingsState("저장했습니다.", true);
  });
  document.querySelectorAll("[data-ai-key-clear]").forEach((button) => button.addEventListener("click", () => {
    const channel = currentChannel();
    if (!channel || !isChannelOwner(channel)) return;
    const provider = button.dataset.aiKeyClear;
    sendSocket({ type: "channel:set-ai", channelId: channel.id, keys: { [provider]: null } });
    sendSocket({ type: "ai:models", channelId: channel.id });
    setAiKeyPlaceholder(provider, false);
    setAiSettingsState(`${AI_PROVIDERS[provider]} 키를 지웠습니다.`, true);
  }));
}

function setAiKeyPlaceholder(provider, saved) {
  const label = AI_PROVIDERS[provider];
  dom.aiKeyInputs[provider].placeholder = saved ? `${label} 키 저장됨 · 새 키를 넣으면 교체` : `${label} API 키 붙여넣기`;
}

function setAiSettingsState(text, ok = false) {
  if (!dom.aiSettingsState) return;
  dom.aiSettingsState.textContent = text || "";
  dom.aiSettingsState.classList.toggle("ok", Boolean(ok));
}

// AI방 좌측 패널(대화 기록 / 메모리)은 한 번에 하나만 연다.
function toggleAiAside(which) {
  const panels = { sessions: dom.aiSessions, memory: dom.aiMemory };
  const buttons = { sessions: dom.aiHistoryButton, memory: dom.aiMemoryButton };
  const target = panels[which];
  if (!target) return;
  const open = target.hidden;
  for (const [k, el] of Object.entries(panels)) {
    if (!el) continue;
    el.hidden = k !== which || !open;
    buttons[k]?.setAttribute("aria-pressed", el.hidden ? "false" : "true");
  }
  if (which === "memory" && open) renderAiMemory();
}

function handleIncomingChat(msg) {
  if (!msg || !msg.roomId) return;
  if (state.activeChat?.roomId === msg.roomId) {
    const nearBottom = isChatNearBottom();
    state.chatMessages.push(msg);
    if (state.chatMessages.length > 1000) state.chatMessages.shift();
    removeChatTyper(msg.userId);
    renderChatMessages();
    if (nearBottom || msg.userId === state.auth.user?.id) scrollChatToBottomSettled();
  } else if (msg.userId !== state.auth.user?.id) {
    state.chatUnread[msg.roomId] = (state.chatUnread[msg.roomId] || 0) + 1;
    if (Array.isArray(msg.mentions) && msg.mentions.includes(state.auth.user?.id)) {
      state.chatMentions[msg.roomId] = (state.chatMentions[msg.roomId] || 0) + 1;
      setMessage(`${msg.name || "누군가"}님이 회원님을 맨션했습니다.`);
      playUiSound("dm", msg.roomId);
    } else {
      playUiSound("chat", msg.roomId);
    }
    renderRooms();
  }
}

function resolveChatUser(msg) {
  const channel = state.channels.find((c) => c.id === state.activeChat?.channelId);
  const member = channel?.members?.find((m) => m.id === msg.userId);
  return member || { displayName: msg.name, avatar: "" };
}

function renderChatMessages() {
  const container = dom.chatMessages;
  if (!container) return;
  container.innerHTML = "";
  if (!state.chatMessages.length) {
    const empty = document.createElement("p");
    empty.className = "chat-empty";
    empty.textContent = "아직 메시지가 없습니다. 첫 메시지를 남겨보세요.";
    container.append(empty);
    return;
  }
  let prev = null;
  let currentBody = null;
  for (const msg of state.chatMessages) {
    const grouped = prev && prev.userId === msg.userId && prev.by === msg.by && (msg.at - prev.at) < CHAT_GROUP_GAP; // by = AI 글을 시킨 사람
    if (!grouped) {
      const group = document.createElement("div");
      group.className = "chat-group";
      const avatar = document.createElement("span");
      avatar.className = "chat-avatar account-avatar small profile-link";
      avatar.dataset.profileUser = msg.userId || "";
      setAvatar(avatar, resolveChatUser(msg));
      currentBody = document.createElement("div");
      currentBody.className = "chat-group-body";
      const head = document.createElement("div");
      head.className = "chat-msg-head";
      const name = document.createElement("b");
      name.className = "chat-msg-name profile-link";
      name.dataset.profileUser = msg.userId || "";
      name.textContent = msg.name || "이름없음";
      const time = document.createElement("span");
      time.className = "chat-msg-time";
      time.textContent = formatChatTime(msg.at);
      head.append(name, time);
      // AI방이 보낸 글 — 사람이 아니라 "AI" 멤버. 프로필이 없으니 눌리지 않고, 누가 시켰는지 옆에 적는다.
      if (msg.ai) {
        for (const node of [avatar, name]) {
          node.classList.remove("profile-link");
          delete node.dataset.profileUser;
        }
        avatar.classList.add("chat-ai-avatar");
        avatar.textContent = "🤖";
        name.after(el("span", "chat-ai-badge", "AI"));
        if (msg.by) time.append(` · ${msg.by} 요청`);
      }
      currentBody.append(head);
      group.append(avatar, currentBody);
      container.append(group);
    }
    currentBody.append(renderChatMessageBody(msg));
    prev = msg;
  }
}

function renderChatMessageBody(msg) {
  const wrap = document.createElement("div");
  wrap.className = "chat-msg";
  wrap.dataset.msgId = msg.id || "";
  if (Array.isArray(msg.mentions) && msg.mentions.includes(state.auth.user?.id)) wrap.classList.add("mentioned");
  // 편집 중이면 텍스트 대신 인라인 편집기를 보여준다.
  if (chatEditingId === msg.id) {
    wrap.append(buildChatEditor(msg));
    return wrap;
  }
  if (msg.text) {
    const text = document.createElement("div");
    text.className = "chat-msg-text markdown-inline";
    // 이모지만 보낸 메시지는 크게(점보) 표시한다.
    if (chatEmojiOnly(msg.text)) text.classList.add("jumbo");
    // 사용자가 입력한 텍스트를 이스케이프한 뒤 일부 마크다운(코드블록/인라인코드/굵게 등)만 허용
    text.innerHTML = renderChatText(msg.text, undefined, msg.mentions);
    hydrateLinkImagePreviews(text);
    if (msg.editedAt) {
      const edited = document.createElement("span");
      edited.className = "chat-msg-edited";
      edited.textContent = " (수정됨)";
      edited.title = "수정됨: " + formatChatTime(msg.editedAt);
      text.append(edited);
    }
    wrap.append(text);
  }
  if (Array.isArray(msg.files) && msg.files.length) {
    const files = document.createElement("div");
    files.className = "chat-files";
    for (const file of msg.files) files.append(renderChatFile(file));
    wrap.append(files);
  }
  // 모든 메시지에 ⋯ 메뉴(복사)를 붙인다. 삭제 권한이 있으면 즉시삭제(🗑)도 추가.
  const canDelete = canDeleteChatMessage(msg);
  const actions = document.createElement("div");
  actions.className = "chat-msg-actions";
  const more = document.createElement("button");
  more.type = "button";
  more.className = "chat-act more";
  more.textContent = "⋯";
  more.title = "더보기";
  more.addEventListener("click", (e) => { e.stopPropagation(); openChatMsgMenu(msg, more); });
  actions.append(more);
  if (canDelete) {
    const trash = document.createElement("button");
    trash.type = "button";
    trash.className = "chat-act trash";
    trash.textContent = "🗑";
    trash.title = "바로 삭제 (Shift)";
    trash.addEventListener("click", (e) => { e.stopPropagation(); deleteChatMessage(msg.id, true); });
    actions.append(trash);
  }
  wrap.append(actions);
  // 우클릭도 ⋯ 메뉴와 동일하게 동작(이미지 위 우클릭은 이미지 메뉴가 stopPropagation 으로 가로챈다).
  wrap.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openChatMsgMenu(msg, null, { x: e.clientX, y: e.clientY });
  });
  return wrap;
}

function canDeleteChatMessage(msg) {
  const myId = state.auth.user?.id;
  if (msg.userId === myId) return true; // 본인 메시지
  const channel = state.channels.find((c) => c.id === state.activeChat?.channelId);
  return isChannelOwner(channel); // 대표자(또는 관리자)는 전체 삭제
}

function deleteChatMessage(msgId, immediate) {
  if (!state.activeChat) return;
  if (!immediate && !window.confirm("이 메시지를 삭제할까요?")) return;
  sendSocket({ type: "chat:delete", roomId: state.activeChat.roomId, msgId });
}

// ── 채팅 검색 (일반/정규식, 유저별·방별·날짜별) ──
let chatSearchModalEl = null;
let chatSearchDebounceTimer = null;
let chatSearchReqCounter = 0;
let chatSearchLatestReqId = 0;
let chatSearchLatestQuery = { q: "", regex: false };

function escapeRegExpClient(s) { return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function ensureChatSearchModal() {
  if (chatSearchModalEl) return;
  chatSearchModalEl = document.createElement("div");
  chatSearchModalEl.className = "modal-backdrop";
  chatSearchModalEl.id = "chatSearchModal";
  chatSearchModalEl.hidden = true;
  chatSearchModalEl.innerHTML = `
    <div class="modal chat-search-modal" role="dialog" aria-modal="true">
      <header class="modal-head">
        <h2>채팅 검색</h2>
        <button class="ghost small" data-chat-search-close="1">닫기</button>
      </header>
      <div class="modal-body chat-search-body">
        <div class="chat-search-box">
          <input type="text" id="chatSearchInput" placeholder="검색어 입력 (정규식 지원)" autocomplete="off" />
        </div>
        <div class="chat-search-filter-row">
          <label class="chat-search-regex-label"><input type="checkbox" id="chatSearchRegex" /> 정규식</label>
          <select id="chatSearchRoomSelect" class="log-filter-select"></select>
          <select id="chatSearchUserSelect" class="log-filter-select"></select>
          <input type="date" id="chatSearchFrom" class="log-filter-date" title="시작 날짜" />
          <input type="date" id="chatSearchTo" class="log-filter-date" title="끝 날짜" />
        </div>
        <p class="chat-search-hint" id="chatSearchHint">검색어를 입력하거나 필터를 선택하세요.</p>
        <ul class="chat-search-results" id="chatSearchResults"></ul>
      </div>
    </div>`;
  document.body.append(chatSearchModalEl);
  chatSearchModalEl.addEventListener("click", (e) => {
    if (e.target === chatSearchModalEl || e.target.closest("[data-chat-search-close]")) { closeChatSearchModal(); return; }
    const item = e.target.closest("[data-chat-search-jump]");
    if (item) jumpToChatMessage(item.dataset.roomId, item.dataset.chatSearchJump);
  });
  chatSearchModalEl.querySelector("#chatSearchInput").addEventListener("input", () => {
    clearTimeout(chatSearchDebounceTimer);
    chatSearchDebounceTimer = setTimeout(runChatSearch, 250);
  });
  for (const id of ["chatSearchRegex", "chatSearchRoomSelect", "chatSearchUserSelect", "chatSearchFrom", "chatSearchTo"]) {
    chatSearchModalEl.querySelector(`#${id}`).addEventListener("change", runChatSearch);
  }
}

function onChatSearchModalKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeChatSearchModal(); } }

function openChatSearchModal() {
  if (!state.activeChat) return;
  const channel = state.channels.find((c) => c.id === state.activeChat.channelId);
  if (!channel) return;
  ensureChatSearchModal();
  const roomSelect = chatSearchModalEl.querySelector("#chatSearchRoomSelect");
  roomSelect.innerHTML = '<option value="">전체 채팅방</option>' +
    (channel.rooms || []).filter((r) => r.type === "chat")
      .map((r) => `<option value="${r.id}">${escapeHtmlText(r.name)}</option>`).join("");
  roomSelect.value = state.activeChat.roomId;
  const userSelect = chatSearchModalEl.querySelector("#chatSearchUserSelect");
  const members = (channel.members || []).slice().sort((a, b) => String(a.displayName || "").localeCompare(String(b.displayName || "")));
  userSelect.innerHTML = '<option value="">전체 유저</option>' +
    members.map((m) => `<option value="${m.id}">${escapeHtmlText(m.displayName || "이름없음")}</option>`).join("");
  chatSearchModalEl.querySelector("#chatSearchInput").value = "";
  chatSearchModalEl.querySelector("#chatSearchRegex").checked = false;
  chatSearchModalEl.querySelector("#chatSearchFrom").value = "";
  chatSearchModalEl.querySelector("#chatSearchTo").value = "";
  chatSearchModalEl.querySelector("#chatSearchResults").innerHTML = "";
  chatSearchModalEl.querySelector("#chatSearchHint").textContent = "검색어를 입력하거나 필터를 선택하세요.";
  chatSearchModalEl.hidden = false;
  document.addEventListener("keydown", onChatSearchModalKey, true);
  chatSearchModalEl.querySelector("#chatSearchInput").focus();
}

function closeChatSearchModal() {
  if (!chatSearchModalEl || chatSearchModalEl.hidden) return;
  chatSearchModalEl.hidden = true;
  document.removeEventListener("keydown", onChatSearchModalKey, true);
}

function runChatSearch() {
  if (!chatSearchModalEl || !state.activeChat) return;
  const q = chatSearchModalEl.querySelector("#chatSearchInput").value.trim();
  const regex = chatSearchModalEl.querySelector("#chatSearchRegex").checked;
  const targetRoomId = chatSearchModalEl.querySelector("#chatSearchRoomSelect").value;
  const userId = chatSearchModalEl.querySelector("#chatSearchUserSelect").value;
  const fromVal = chatSearchModalEl.querySelector("#chatSearchFrom").value;
  const toVal = chatSearchModalEl.querySelector("#chatSearchTo").value;
  const from = fromVal ? new Date(`${fromVal}T00:00:00`).getTime() : 0;
  const to = toVal ? new Date(`${toVal}T23:59:59.999`).getTime() : 0;
  const hint = chatSearchModalEl.querySelector("#chatSearchHint");
  if (!q && !userId && !from && !to) {
    chatSearchModalEl.querySelector("#chatSearchResults").innerHTML = "";
    hint.textContent = "검색어를 입력하거나 필터를 선택하세요.";
    return;
  }
  if (regex) {
    try { new RegExp(q, "iu"); } catch { hint.textContent = "정규식이 올바르지 않습니다."; return; }
  }
  hint.textContent = "검색 중…";
  const reqId = ++chatSearchReqCounter;
  chatSearchLatestReqId = reqId;
  chatSearchLatestQuery = { q, regex };
  sendSocket({ type: "chat:search", roomId: state.activeChat.roomId, targetRoomId, q, regex, userId, from, to, reqId });
}

function handleChatSearchResult(message) {
  if (!chatSearchModalEl || chatSearchModalEl.hidden || message.reqId !== chatSearchLatestReqId) return;
  const results = Array.isArray(message.results) ? message.results : [];
  const { q, regex } = chatSearchLatestQuery;
  const hint = chatSearchModalEl.querySelector("#chatSearchHint");
  hint.textContent = results.length
    ? `${results.length}개 결과${message.truncated ? " (최근 순 상위 200개만 표시)" : ""}`
    : "결과가 없습니다.";
  const list = chatSearchModalEl.querySelector("#chatSearchResults");
  list.innerHTML = results.map((r) => renderChatSearchResultItem(r, q, regex)).join("");
}

function renderChatSearchResultItem(msg, q, regex) {
  const snippet = highlightChatSearchText(msg.text || "", q, regex);
  const files = Array.isArray(msg.files) && msg.files.length ? `<span class="chat-search-files">📎 ${msg.files.length}</span>` : "";
  return `<li class="chat-search-result" data-chat-search-jump="${msg.id}" data-room-id="${msg.roomId}">
    <div class="chat-search-result-head">
      <b>${escapeHtmlText(msg.name || "이름없음")}</b>
      <span class="chat-search-result-room">#${escapeHtmlText(msg.roomName || "")}</span>
      <span class="chat-search-result-time">${escapeHtmlText(formatChatTime(msg.at))}</span>
    </div>
    <div class="chat-search-result-text">${snippet}${files}</div>
  </li>`;
}

function highlightChatSearchText(text, q, regex) {
  const escaped = escapeHtmlText(text);
  if (!q) return escaped;
  try {
    const re = new RegExp(regex ? q : escapeRegExpClient(q), "giu");
    return escaped.replace(re, (m) => `<mark>${m}</mark>`);
  } catch {
    return escaped;
  }
}

// ── 채팅 서랍(사진·영상·파일·링크 모아보기) — 현재 방에 이미 로드된 state.chatMessages 기준(서버 왕복 불필요) ──
let chatDrawerModalEl = null;
let chatDrawerTab = "image";

function ensureChatDrawerModal() {
  if (chatDrawerModalEl) return;
  chatDrawerModalEl = document.createElement("div");
  chatDrawerModalEl.className = "modal-backdrop";
  chatDrawerModalEl.id = "chatDrawerModal";
  chatDrawerModalEl.hidden = true;
  chatDrawerModalEl.innerHTML = `
    <div class="modal chat-drawer-modal" role="dialog" aria-modal="true">
      <header class="modal-head">
        <h2>서랍</h2>
        <button class="ghost small" data-chat-drawer-close="1">닫기</button>
      </header>
      <div class="chat-drawer-tabs">
        <button class="chat-drawer-tab" data-chat-drawer-tab="image" type="button">사진</button>
        <button class="chat-drawer-tab" data-chat-drawer-tab="video" type="button">영상</button>
        <button class="chat-drawer-tab" data-chat-drawer-tab="file" type="button">파일</button>
        <button class="chat-drawer-tab" data-chat-drawer-tab="link" type="button">링크</button>
      </div>
      <div class="modal-body chat-drawer-body" id="chatDrawerBody"></div>
    </div>`;
  document.body.append(chatDrawerModalEl);
  chatDrawerModalEl.addEventListener("click", (e) => {
    if (e.target === chatDrawerModalEl || e.target.closest("[data-chat-drawer-close]")) { closeChatDrawerModal(); return; }
    const tab = e.target.closest("[data-chat-drawer-tab]");
    if (tab) { chatDrawerTab = tab.dataset.chatDrawerTab; renderChatDrawer(); return; }
    const jump = e.target.closest("[data-chat-drawer-jump]");
    if (jump) { jumpToChatMessage(jump.dataset.roomId, jump.dataset.chatDrawerJump); closeChatDrawerModal(); return; }
    const img = e.target.closest("[data-chat-drawer-image]");
    if (img) openImageViewer({ src: img.dataset.chatDrawerImage, title: img.dataset.chatDrawerName || "이미지" });
  });
}

function onChatDrawerModalKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeChatDrawerModal(); } }

function openChatDrawerModal() {
  if (!state.activeChat) return;
  ensureChatDrawerModal();
  chatDrawerTab = "image";
  chatDrawerModalEl.hidden = false;
  renderChatDrawer();
  document.addEventListener("keydown", onChatDrawerModalKey, true);
}

function closeChatDrawerModal() {
  if (!chatDrawerModalEl || chatDrawerModalEl.hidden) return;
  chatDrawerModalEl.hidden = true;
  document.removeEventListener("keydown", onChatDrawerModalKey, true);
}

function collectChatDrawerItems() {
  const groups = { image: [], video: [], file: [], link: [] };
  const linkRe = /(https?:\/\/[^\s<]+)/g;
  for (const msg of state.chatMessages) {
    for (const f of (msg.files || [])) {
      const isImage = f.kind === "image" || /^image\//.test(f.mime || "");
      const isVideo = /^video\//.test(f.mime || "");
      groups[isImage ? "image" : isVideo ? "video" : "file"].push({ file: f, msg });
    }
    if (msg.text) {
      let m;
      while ((m = linkRe.exec(msg.text))) groups.link.push({ url: m[1], msg });
      linkRe.lastIndex = 0;
    }
  }
  return groups;
}

function renderChatDrawer() {
  if (!chatDrawerModalEl) return;
  chatDrawerModalEl.querySelectorAll("[data-chat-drawer-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.chatDrawerTab === chatDrawerTab);
  });
  const items = collectChatDrawerItems()[chatDrawerTab] || [];
  const body = chatDrawerModalEl.querySelector("#chatDrawerBody");
  if (!items.length) {
    body.innerHTML = '<p class="chat-drawer-empty">아직 없습니다.</p>';
    return;
  }
  if (chatDrawerTab === "image") {
    body.innerHTML = `<div class="chat-drawer-grid">${items.map((it) => `
      <button type="button" class="chat-drawer-thumb" data-chat-drawer-image="${it.file.url}" data-chat-drawer-name="${escapeHtmlText(it.file.name || "")}" title="${escapeHtmlText(it.file.name || "")}">
        <img src="${it.file.url}" loading="lazy" alt="${escapeHtmlText(it.file.name || "이미지")}" />
      </button>`).join("")}</div>`;
  } else if (chatDrawerTab === "video") {
    body.innerHTML = `<div class="chat-drawer-grid">${items.map((it) => `
      <div class="chat-drawer-thumb chat-drawer-video">
        <video src="${it.file.url}" controls preload="metadata"></video>
      </div>`).join("")}</div>`;
  } else if (chatDrawerTab === "file") {
    body.innerHTML = `<ul class="chat-drawer-list">${items.map((it) => chatDrawerRow(
      `<a href="${it.file.url}" target="_blank" rel="noopener" download="${escapeHtmlText(it.file.name || "file")}" class="chat-drawer-file-link">📄 ${escapeHtmlText(it.file.name || "파일")}</a>
       <span class="chat-drawer-meta">${formatBytes(it.file.size || 0)} · ${escapeHtmlText(it.msg.name || "")} · ${escapeHtmlText(formatChatTime(it.msg.at))}</span>`,
      it.msg
    )).join("")}</ul>`;
  } else {
    body.innerHTML = `<ul class="chat-drawer-list">${items.map((it) => chatDrawerRow(
      `<a href="${escapeHtmlText(it.url)}" target="_blank" rel="noopener" class="chat-drawer-link">${escapeHtmlText(it.url)}</a>
       <span class="chat-drawer-meta">${escapeHtmlText(it.msg.name || "")} · ${escapeHtmlText(formatChatTime(it.msg.at))}</span>`,
      it.msg
    )).join("")}</ul>`;
  }
}

function chatDrawerRow(innerHtml, msg) {
  return `<li class="chat-drawer-row">
    ${innerHtml}
    <button type="button" class="chat-drawer-jump-btn" data-chat-drawer-jump="${msg.id}" data-room-id="${msg.roomId}" title="메시지로 이동">↩</button>
  </li>`;
}

// ── 자기 메시지 수정(인라인 편집) ──
let chatEditingId = "";

function startEditChatMessage(msgId) {
  chatEditingId = msgId;
  renderChatMessages();
  const ta = document.querySelector(`.chat-edit-box[data-edit-id="${CSS.escape(msgId)}"] textarea`);
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); autoResizeEl(ta); }
}

function cancelEditChatMessage() {
  if (!chatEditingId) return;
  chatEditingId = "";
  renderChatMessages();
}

function saveEditChatMessage(msgId, text) {
  const trimmed = String(text || "").replace(/\s+$/, "");
  const msg = state.chatMessages.find((m) => m.id === msgId);
  if (!trimmed) { setChatHint("빈 메시지로 수정할 수 없습니다. (지우려면 삭제를 쓰세요)"); return; }
  if (msg && trimmed === msg.text) { cancelEditChatMessage(); return; } // 변경 없음
  sendSocket({
    type: "chat:edit",
    roomId: state.activeChat.roomId,
    msgId,
    text: trimmed,
    mentions: collectChatMentionIds(trimmed),
  });
  chatEditingId = "";
  renderChatMessages();
}

function buildChatEditor(msg) {
  const box = document.createElement("div");
  box.className = "chat-edit-box";
  box.dataset.editId = msg.id;
  const ta = document.createElement("textarea");
  ta.className = "chat-edit-input";
  ta.value = msg.text || "";
  ta.rows = 1;
  ta.addEventListener("input", () => autoResizeEl(ta));
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !isAndroidApp()) { e.preventDefault(); saveEditChatMessage(msg.id, ta.value); }
    else if (e.key === "Escape") { e.preventDefault(); cancelEditChatMessage(); }
  });
  const actions = document.createElement("div");
  actions.className = "chat-edit-actions";
  const hint = document.createElement("span");
  hint.className = "chat-edit-hint";
  hint.textContent = isAndroidApp() ? "" : "Enter 저장 · Esc 취소";
  const cancel = document.createElement("button");
  cancel.type = "button"; cancel.className = "ghost small"; cancel.textContent = "취소";
  cancel.addEventListener("click", cancelEditChatMessage);
  const save = document.createElement("button");
  save.type = "button"; save.className = "primary small"; save.textContent = "저장";
  save.addEventListener("click", () => saveEditChatMessage(msg.id, ta.value));
  actions.append(hint, cancel, save);
  box.append(ta, actions);
  return box;
}

function autoResizeEl(el) {
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 200) + "px";
}

function openChatMsgMenu(msg, anchor, pos) {
  const items = [];
  if (msg.text) {
    items.push({ label: "복사", action: () => copyTextToClipboard(msg.text) });
  }
  if (msg.text && msg.userId === state.auth.user?.id && state.activeChat?.writable) {
    items.push({ label: "수정", action: () => startEditChatMessage(msg.id) });
  }
  if (canDeleteChatMessage(msg)) {
    items.push({ label: "삭제", danger: true, action: () => deleteChatMessage(msg.id, false) });
  }
  if (!items.length) return;
  let at = pos;
  if (!at && anchor) { const r = anchor.getBoundingClientRect(); at = { x: r.left, y: r.bottom + 4 }; }
  openChatContextMenu(items, at || { x: 0, y: 0 });
}

// 공용 컨텍스트 메뉴(메시지 ⋯ / 이미지 우클릭·⋯ 공용)
// 이전에는 close 리스너를 { once:true } 로 걸어, 메뉴가 열린 상태에서 다시 우클릭하면
// 남아있던 contextmenu 리스너가 "새로 연" 메뉴를 곧바로 닫아 첫 1회만 보이는 버그가 있었다.
// → 열 때 등록한 리스너를 close 시 반드시 정리(chatCtxCleanup)하도록 바꿔 재우클릭도 정상 동작.
let chatCtxCleanup = null;
function openChatContextMenu(items, pos) {
  closeChatContextMenu();
  const menu = document.createElement("div");
  menu.className = "chat-msg-menu";
  menu.id = "chatContextMenu";
  for (const it of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-msg-menu-item" + (it.danger ? " danger" : "");
    btn.textContent = it.label;
    btn.addEventListener("click", (e) => { e.stopPropagation(); closeChatContextMenu(); it.action(); });
    menu.append(btn);
  }
  document.body.append(menu);
  // 화면 밖으로 나가지 않게 위치 보정
  const mw = menu.offsetWidth || 150;
  const mh = menu.offsetHeight || 80;
  const left = Math.max(8, Math.min(pos.x, window.innerWidth - mw - 8));
  const top = Math.max(8, Math.min(pos.y, window.innerHeight - mh - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const close = () => closeChatContextMenu();
  // 메뉴 안 빈 곳·슬라이더 클릭은 닫지 않는다(항목은 스스로 닫는다).
  const onClick = (e) => { if (!menu.contains(e.target)) close(); };
  // 터치: 키보드가 내려가며 생기는 resize·scroll 에 메뉴가 바로 사라지므로, 대신 메뉴 밖을 누르면 닫는다
  // (사용자 스크롤도 늘 pointerdown 으로 시작한다).
  const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
  const onOutside = (e) => { if (!menu.contains(e.target)) close(); };
  setTimeout(() => {
    document.addEventListener("click", onClick);
    document.addEventListener("contextmenu", close);
    if (touch) document.addEventListener("pointerdown", onOutside);
    else {
      window.addEventListener("scroll", close, true);
      window.addEventListener("resize", close);
    }
    chatCtxCleanup = () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("contextmenu", close);
      document.removeEventListener("pointerdown", onOutside);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, 0);
}

function closeChatContextMenu() {
  if (chatCtxCleanup) { chatCtxCleanup(); chatCtxCleanup = null; }
  document.getElementById("chatContextMenu")?.remove();
}

async function copyTextToClipboard(text) {
  // 일렉트론 앱은 비보안(http) 컨텍스트라 navigator.clipboard 가 없거나 거부됨 → execCommand 폴백.
  try {
    await writeTextToClipboard(text);
    setChatHint("복사했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  } catch {
    try {
      copyTextWithFallback(text);
      setChatHint("복사했습니다.");
      setTimeout(() => setChatHint(""), 1500);
    } catch {
      setChatHint("복사에 실패했습니다.");
    }
  }
}

// 이미지 저장: blob으로 받아 다운로드(같은 서버 origin이라 CORS 문제 없음)
async function saveChatImage(src, name) {
  try {
    const res = await fetch(src);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = name || src.split("/").pop() || "image";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
  } catch {
    setChatHint("이미지를 저장하지 못했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  }
}

// 이미지 복사: 클립보드는 PNG만 안정적으로 지원 → 필요시 캔버스로 PNG 변환
async function copyChatImage(src) {
  try {
    const res = await fetch(src);
    let blob = await res.blob();
    if (blob.type !== "image/png") blob = await imageBlobToPng(blob);
    // 일렉트론 앱: 비보안 컨텍스트라 navigator.clipboard가 막히므로 네이티브 브리지 사용
    if (window.voiceDesktop?.copyImage) {
      const dataUrl = await blobToDataUrl(blob);
      const r = await window.voiceDesktop.copyImage(dataUrl);
      if (!r?.ok) throw new Error(r?.error || "copy failed");
    } else {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    }
    setChatHint("이미지를 복사했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  } catch {
    setChatHint("이미지 복사에 실패했습니다.");
    setTimeout(() => setChatHint(""), 1500);
  }
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("read failed"));
    r.readAsDataURL(blob);
  });
}

// 이미지 컨텍스트 메뉴(⋯ 버튼·우클릭 공용): 저장 / 복사 / 크게 보기 / 새 탭
function openChatImageMenu(url, file, pos) {
  openChatContextMenu([
    { label: "이미지 저장", action: () => saveChatImage(url, file.name) },
    { label: "이미지 복사", action: () => copyChatImage(url) },
    { label: "크게 보기", action: () => openImageViewer({ src: url, title: file.name || "이미지" }) },
    { label: "새 탭에서 열기", action: () => window.open(url, "_blank", "noopener") },
  ], pos);
}

function imageBlobToPng(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d").drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob((out) => out ? resolve(out) : reject(new Error("convert failed")), "image/png");
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("load failed")); };
    img.src = url;
  });
}

// ===== 이미지 크게 보기 + 크롭 (첨부 미리보기 확대·크롭, 커스텀 이모지 업로드 공용) =====
let imageViewerEl = null;
function onImageViewerKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeImageViewer(); } }
function closeImageViewer() {
  if (imageViewerEl) {
    if (imageViewerEl._cleanup) imageViewerEl._cleanup();
    imageViewerEl.remove();
    imageViewerEl = null;
  }
  document.removeEventListener("keydown", onImageViewerKey, true);
}

// opts: { src, title, crop(bool), aspect(number|null), maxOut(px), applyLabel,
//         outputType, quality, onApply(blob) }
function openImageViewer(opts) {
  closeImageViewer();
  const o = opts || {};
  const backdrop = document.createElement("div");
  backdrop.className = "img-viewer-backdrop";
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeImageViewer(); });

  const panel = document.createElement("div");
  panel.className = "img-viewer" + (o.crop ? " cropping" : "");
  backdrop.append(panel);

  const head = document.createElement("div");
  head.className = "img-viewer-head";
  const titleEl = document.createElement("span");
  titleEl.className = "img-viewer-title";
  titleEl.textContent = o.title || (o.crop ? "이미지 자르기" : "이미지 보기");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "img-viewer-close";
  closeBtn.textContent = "✕";
  closeBtn.title = "닫기";
  closeBtn.addEventListener("click", closeImageViewer);
  head.append(titleEl, closeBtn);
  panel.append(head);

  const stage = document.createElement("div");
  stage.className = "img-viewer-stage";
  const img = document.createElement("img");
  img.className = "img-viewer-img";
  img.alt = o.title || "이미지";
  img.draggable = false;
  stage.append(img);
  // 터치: 확대할 방법이 없어 이미지를 탭하면 원본 크기(1:1)로 보고 한 손가락으로 끌어 본다.
  if (!o.crop && matchMedia("(hover: none) and (pointer: coarse)").matches) {
    img.addEventListener("click", () => stage.classList.toggle("zoomed"));
  }
  let cropBox = null;
  if (o.crop) {
    cropBox = document.createElement("div");
    cropBox.className = "img-crop-box";
    for (const pos of ["nw", "ne", "sw", "se"]) {
      const h = document.createElement("span");
      h.className = "img-crop-handle " + pos;
      h.dataset.handle = pos;
      cropBox.append(h);
    }
    stage.append(cropBox);
  }
  panel.append(stage);

  const foot = document.createElement("div");
  foot.className = "img-viewer-foot";
  if (o.crop) {
    const hint = document.createElement("span");
    hint.className = "img-viewer-hint";
    hint.textContent = o.aspect ? "영역을 끌어 조절하세요 (정사각형)." : "모서리를 끌어 자를 영역을 조절하세요.";
    const spacer = document.createElement("span");
    spacer.style.flex = "1";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "ghost small";
    cancel.textContent = "취소";
    cancel.addEventListener("click", closeImageViewer);
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = "primary small";
    apply.textContent = o.applyLabel || "적용";
    apply.addEventListener("click", () => doCropApply());
    foot.append(hint, spacer, cancel, apply);
  } else {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ghost small";
    open.textContent = "새 탭에서 열기";
    open.addEventListener("click", () => window.open(o.src, "_blank", "noopener"));
    foot.append(open);
  }
  panel.append(foot);

  document.body.append(backdrop);
  imageViewerEl = backdrop;
  document.addEventListener("keydown", onImageViewerKey, true);

  // 크롭 상태: crop 은 stage 좌표(표시 픽셀) 기준. layout 은 contain 렌더된 이미지 박스.
  const crop = { x: 0, y: 0, w: 0, h: 0 };
  let layout = { left: 0, top: 0, w: 0, h: 0, scale: 1 };

  function computeLayout() {
    const sw = stage.clientWidth || 1, sh = stage.clientHeight || 1;
    const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
    const scale = Math.min(sw / nw, sh / nh);
    const w = nw * scale, h = nh * scale;
    return { left: (sw - w) / 2, top: (sh - h) / 2, w, h, scale };
  }
  function clampCrop() {
    crop.w = Math.max(24, Math.min(crop.w, layout.w));
    crop.h = Math.max(24, Math.min(crop.h, layout.h));
    crop.x = Math.max(layout.left, Math.min(crop.x, layout.left + layout.w - crop.w));
    crop.y = Math.max(layout.top, Math.min(crop.y, layout.top + layout.h - crop.h));
  }
  function drawCrop() {
    clampCrop();
    cropBox.style.left = crop.x + "px";
    cropBox.style.top = crop.y + "px";
    cropBox.style.width = crop.w + "px";
    cropBox.style.height = crop.h + "px";
  }
  function initCrop() {
    let cw, ch;
    if (o.aspect) {
      if (layout.w / layout.h > o.aspect) { ch = layout.h * 0.9; cw = ch * o.aspect; }
      else { cw = layout.w * 0.9; ch = cw / o.aspect; }
    } else {
      // 터치: 이미지가 스테이지 가장자리에 닿으면 손잡이 절반이 잘려, 처음 영역을 살짝 안쪽으로 둔다.
      const inset = matchMedia("(hover: none) and (pointer: coarse)").matches ? 24 : 0;
      cw = Math.max(24, layout.w - inset * 2); ch = Math.max(24, layout.h - inset * 2);
    }
    crop.w = cw; crop.h = ch;
    crop.x = layout.left + (layout.w - cw) / 2;
    crop.y = layout.top + (layout.h - ch) / 2;
    drawCrop();
  }
  function resizeCrop(handle, start, dx, dy) {
    let x = start.x, y = start.y, w = start.w, h = start.h;
    const right = start.x + start.w, bottom = start.y + start.h;
    if (handle.includes("e")) w = start.w + dx;
    if (handle.includes("s")) h = start.h + dy;
    if (handle.includes("w")) { x = start.x + dx; w = start.w - dx; }
    if (handle.includes("n")) { y = start.y + dy; h = start.h - dy; }
    if (o.aspect) {
      h = w / o.aspect;
      if (handle.includes("n")) y = bottom - h;
    }
    if (w >= 24 && h >= 24) { crop.x = x; crop.y = y; crop.w = w; crop.h = h; drawCrop(); }
  }
  function doCropApply() {
    const sc = layout.scale || 1;
    const sx = (crop.x - layout.left) / sc;
    const sy = (crop.y - layout.top) / sc;
    const sw = crop.w / sc, sh = crop.h / sc;
    let outW = sw, outH = sh;
    const maxOut = o.maxOut || 0;
    if (maxOut && Math.max(outW, outH) > maxOut) {
      const r = maxOut / Math.max(outW, outH);
      outW *= r; outH *= r;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(outW));
    canvas.height = Math.max(1, Math.round(outH));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const type = o.outputType || "image/png";
    canvas.toBlob((blob) => {
      if (blob && o.onApply) o.onApply(blob);
      closeImageViewer();
    }, type, o.quality || 0.92);
  }

  if (o.crop) {
    // 한 번에 한 포인터만 끈다(두 번째 손가락 무시). 제스처가 취소돼도(pointercancel) 리스너를 정리한다.
    let dragId = null;
    cropBox.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (dragId !== null) return;
      dragId = e.pointerId;
      const handle = e.target?.dataset?.handle || "";
      const startX = e.clientX, startY = e.clientY;
      const start = { ...crop };
      const move = (ev) => {
        if (ev.pointerId !== dragId) return;
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (handle) resizeCrop(handle, start, dx, dy);
        else { crop.x = start.x + dx; crop.y = start.y + dy; drawCrop(); }
      };
      const up = (ev) => {
        if (ev.pointerId !== dragId) return;
        dragId = null;
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        document.removeEventListener("pointercancel", up);
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
      document.addEventListener("pointercancel", up);
    });
  }

  img.onload = () => {
    layout = computeLayout();
    if (o.crop) initCrop();
  };
  img.src = o.src;

  // 창 크기 변화 시 레이아웃/크롭 재계산.
  const ro = new ResizeObserver(() => {
    const prev = layout;
    layout = computeLayout();
    if (o.crop && prev.w) {
      const r = layout.w / prev.w;
      crop.x = layout.left + (crop.x - prev.left) * r;
      crop.y = layout.top + (crop.y - prev.top) * r;
      crop.w *= r; crop.h *= r;
      drawCrop();
    }
  });
  ro.observe(stage);
  backdrop._cleanup = () => ro.disconnect();
}

// ── 경량 코드 구문 강조(외부 의존성 없음, 디스코드/원다크식) ──
// 원본 코드를 토큰 스캔해 각 토큰을 escape 후 <span class="hl-*">로 감싼다(XSS 안전: 태그는 우리가 넣는 span 뿐).
const HL_CFG = (() => {
  const kw = (s) => new Set(s.split(/\s+/));
  const cLike = { line: ["//"], block: ["/*", "*/"], hash: false };
  const hashLine = { line: ["#"], block: null, hash: true };
  const K = {
    js: "await async break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static super switch this throw try typeof var void while with yield null true false undefined of get set as from",
    py: "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False self match case",
    c: "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false nullptr class public private protected virtual namespace template new delete using this string vector auto override final",
    cs: "abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while async await yield get set",
    java: "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record",
    go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota string int bool error make len append",
    rust: "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while",
    php: "abstract and array as break case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum extends final finally fn for foreach function global goto if implements include instanceof insteadof interface isset list match namespace new or print private protected public readonly require return static switch throw trait try unset use var while yield true false null self this",
    ruby: "def end if elsif else unless while until for in do begin rescue ensure raise return yield class module self nil true false and or not then case when break next redo retry super attr_accessor require puts",
    sql: "select from where insert update delete into values create table drop alter join left right inner outer on group by order having limit distinct as and or not null primary key foreign references default index union all set",
  };
  const map = {
    javascript: { ...cLike, keywords: kw(K.js) }, js: null,
    typescript: { ...cLike, keywords: kw(K.js + " interface type enum namespace declare implements readonly public private protected abstract keyof infer never unknown any") }, ts: null,
    jsx: null, tsx: null, json: { ...cLike, keywords: kw("true false null") },
    python: { ...hashLine, keywords: kw(K.py) }, py: null,
    c: { ...cLike, keywords: kw(K.c) }, "c++": { ...cLike, keywords: kw(K.c) }, cpp: null, h: null, hpp: null,
    "c#": { ...cLike, keywords: kw(K.cs) }, cs: null, csharp: null,
    java: { ...cLike, keywords: kw(K.java) }, kotlin: { ...cLike, keywords: kw(K.java + " fun val when object companion data sealed suspend") }, kt: null,
    swift: { ...cLike, keywords: kw("func let var if else guard switch case for while return class struct enum protocol extension import true false nil self init deinit weak lazy") },
    go: { ...cLike, keywords: kw(K.go) }, golang: null,
    rust: { ...cLike, keywords: kw(K.rust) }, rs: null,
    php: { line: ["//", "#"], block: ["/*", "*/"], keywords: kw(K.php) },
    ruby: { ...hashLine, keywords: kw(K.ruby) }, rb: null,
    bash: { ...hashLine, keywords: kw("if then else elif fi for while do done case esac in function return echo export local read exit cd source") }, sh: null, shell: null, zsh: null,
    sql: { line: ["--"], block: ["/*", "*/"], keywords: kw(K.sql), ci: true },
    yaml: { ...hashLine, keywords: kw("true false null yes no") }, yml: null, toml: { ...hashLine, keywords: kw("true false") },
    css: { line: [], block: ["/*", "*/"], keywords: kw("") },
    html: { line: [], block: ["<!--", "-->"], keywords: kw("") }, xml: null,
  };
  // 별칭(null) 해소
  const alias = { js: "javascript", ts: "typescript", tsx: "typescript", jsx: "javascript", py: "python", cpp: "c++", h: "c", hpp: "c++", cs: "c#", csharp: "c#", kt: "kotlin", golang: "go", rs: "rust", rb: "ruby", sh: "bash", shell: "bash", zsh: "bash", yml: "yaml", xml: "html" };
  for (const [k, v] of Object.entries(alias)) map[k] = map[v];
  return map;
})();
const HL_DEFAULT = { line: ["//", "#"], block: ["/*", "*/"], hash: true, keywords: new Set() };

// 코드 문자열을 훑어 {from,to,cls} 토큰 범위를 돌려준다(HTML 문자열이 아니라 오프셋).
// highlightCode(미리보기/채팅 HTML)와 라이브 모드 CM6 데코레이션(client/memo-editor.js, window.AccordMemoRender 브릿지)이
// 이 하나의 토크나이저를 공유한다 — 두 번째 파서를 새로 만들지 않기 위함.
function highlightTokens(code, lang) {
  const cfg = HL_CFG[(lang || "").toLowerCase()] || HL_DEFAULT;
  const src = String(code || "");
  const n = src.length;
  let i = 0;
  const tokens = [];
  const idStart = (c) => /[A-Za-z_$]/.test(c);
  const idPart = (c) => /[A-Za-z0-9_$]/.test(c);
  while (i < n) {
    const c = src[i];
    // 줄 주석
    const lc = cfg.line.find((tok) => src.startsWith(tok, i));
    if (lc) { let j = src.indexOf("\n", i); if (j < 0) j = n; tokens.push({ from: i, to: j, cls: "comment" }); i = j; continue; }
    // 블록 주석
    if (cfg.block && src.startsWith(cfg.block[0], i)) {
      let j = src.indexOf(cfg.block[1], i + cfg.block[0].length);
      j = j < 0 ? n : j + cfg.block[1].length;
      tokens.push({ from: i, to: j, cls: "comment" }); i = j; continue;
    }
    // 문자열
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === c) { j++; break; }
        if (src[j] === "\n" && c !== "`") break;
        j++;
      }
      tokens.push({ from: i, to: j, cls: "string" }); i = j; continue;
    }
    // 숫자
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
      let j = i; while (j < n && /[0-9a-fA-FxXbBoO._]/.test(src[j])) j++;
      tokens.push({ from: i, to: j, cls: "number" }); i = j; continue;
    }
    // 식별자/키워드
    if (idStart(c)) {
      let j = i; while (j < n && idPart(src[j])) j++;
      const word = src.slice(i, j);
      const key = cfg.ci ? word.toLowerCase() : word;
      if (cfg.keywords.has(key)) tokens.push({ from: i, to: j, cls: "keyword" });
      else {
        // 뒤에 '(' 가 오면 함수 호출로 취급
        let k = j; while (k < n && (src[k] === " " || src[k] === "\t")) k++;
        if (src[k] === "(") tokens.push({ from: i, to: j, cls: "fn" });
      }
      i = j; continue;
    }
    i++;
  }
  return tokens;
}
function highlightCode(code, lang) {
  const src = String(code || "");
  let out = "";
  let last = 0;
  for (const t of highlightTokens(src, lang)) {
    out += escapeHtmlText(src.slice(last, t.from));
    out += `<span class="hl-${t.cls}">${escapeHtmlText(src.slice(t.from, t.to))}</span>`;
    last = t.to;
  }
  out += escapeHtmlText(src.slice(last));
  return out;
}

// 채팅 메시지 텍스트: 이스케이프 후 코드블록/헤딩/인용/리스트/인라인 서식만 허용(XSS 안전).
// 언어 태그(```cs 등)와 # 헤딩, > 인용, - / 1. 리스트, --- 구분선, :이모지: 를 지원한다.
function renderChatText(src, emojiMap, mentionIds) {
  const map = emojiMap || activeChatEmojiMap();
  const str = String(src || "");
  // 1) 코드펜스(``` 또는 ```lang)를 먼저 분리해 블록으로 보호한다.
  const fence = /```([a-zA-Z0-9+#._-]*)\n([\s\S]*?)```|```([\s\S]*?)```/g;
  const segments = []; // { code:bool, lang, value }
  let last = 0;
  let m;
  while ((m = fence.exec(str))) {
    if (m.index > last) segments.push({ code: false, value: str.slice(last, m.index) });
    if (m[2] !== undefined) segments.push({ code: true, lang: (m[1] || "").toLowerCase(), value: m[2].replace(/\n$/, "") });
    else segments.push({ code: true, lang: "", value: (m[3] || "").replace(/^\n/, "").replace(/\n$/, "") });
    last = fence.lastIndex;
  }
  if (last < str.length) segments.push({ code: false, value: str.slice(last) });
  if (!segments.length) return "";

  const out = [];
  for (const seg of segments) {
    if (seg.code) {
      const langTag = seg.lang ? `<span class="chat-code-lang">${escapeHtmlText(seg.lang)}</span>` : "";
      out.push(`<pre class="chat-code"${seg.lang ? ` data-lang="${escapeHtmlText(seg.lang)}"` : ""}>${langTag}<code>${highlightCode(seg.value, seg.lang)}</code></pre>`);
      continue;
    }
    out.push(renderChatBlocks(seg.value.replace(/^\n+/, "").replace(/\n+$/, ""), map, mentionIds));
  }
  return out.join("");
}

// 코드펜스 사이의 일반 텍스트를 블록(헤딩/인용/리스트/문단) 단위로 렌더한다.
function renderChatBlocks(text, map, mentionIds) {
  if (!text) return "";
  const lines = text.split("\n");
  const html = [];
  let list = null;      // "ul" | "ol" | null
  let para = [];        // 연속된 일반 줄(문단) 버퍼
  const flushList = () => { if (list) { html.push(`</${list}>`); list = null; } };
  const flushPara = () => {
    if (para.length) { html.push(`<p>${para.map((l) => inlineChat(l, map, mentionIds)).join("<br>")}</p>`); para = []; }
  };
  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    const hr = /^\s*([-*_])(\s*\1){2,}\s*$/.test(line);
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (heading) {
      flushPara(); flushList();
      const lv = heading[1].length;
      html.push(`<h${lv} class="chat-h">${inlineChat(heading[2], map, mentionIds)}</h${lv}>`);
    } else if (hr) {
      flushPara(); flushList(); html.push('<hr class="chat-hr" />');
    } else if (quote) {
      flushPara(); flushList();
      html.push(`<blockquote class="chat-quote">${inlineChat(quote[1], map, mentionIds)}</blockquote>`);
    } else if (ul) {
      flushPara();
      if (list !== "ul") { flushList(); html.push('<ul class="chat-list">'); list = "ul"; }
      html.push(`<li>${inlineChat(ul[1], map, mentionIds)}</li>`);
    } else if (ol) {
      flushPara();
      if (list !== "ol") { flushList(); html.push('<ol class="chat-list">'); list = "ol"; }
      html.push(`<li>${inlineChat(ol[1], map, mentionIds)}</li>`);
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara(); flushList();
  return html.join("");
}

// 채팅용 인라인 서식(굵게/기울임/취소선/인라인코드/링크/커스텀 이모지).
// inlineMarkdown 은 이미 이스케이프된 문자열을 받도록 설계돼 있어 먼저 escape 한다(XSS 안전).
function inlineChat(str, map, mentionIds) {
  const protectedMentions = protectChatMentions(String(str || "").replace(/[\u0000-\u0002]/g, ""), mentionIds); // 자리표시자 문자 위조 방지
  let out = inlineMarkdown(escapeHtmlText(protectedMentions.text));
  out = replaceCustomEmoji(out, map);
  out = out.replace(/\u0002MENTION(\d+)\u0002/g, (whole, index) => protectedMentions.html[Number(index)] || whole);
  return out;
}

function regexEscape(text) {
  return String(text || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function activeChatMentionMembers(mentionIds) {
  const channel = activeChatChannel();
  const allowed = Array.isArray(mentionIds) ? new Set(mentionIds) : null;
  return (channel?.members || [])
    .filter((member) => member?.id && member.displayName && (!allowed || allowed.has(member.id)))
    .slice()
    .sort((a, b) => String(b.displayName).length - String(a.displayName).length);
}

// 맨션을 마크다운 파싱 전에 자리표시자로 보호해 닉네임 안의 *, _, [] 등이 문법으로 해석되지 않게 한다.
function protectChatMentions(value, mentionIds) {
  let text = String(value || "");
  const html = [];
  for (const special of ["everyone", "here"]) {
    const re = new RegExp(`(^|[\\s([{])@${special}(?=$|[\\s.,!?…:;)\\]}>])`, "giu");
    text = text.replace(re, (whole, prefix) => {
      const index = html.length;
      html.push(`<span class="chat-mention chat-mention-special">@${special}</span>`);
      return `${prefix}MENTION${index}`;
    });
  }
  for (const member of activeChatMentionMembers(mentionIds)) {
    const name = String(member.displayName || "");
    if (!name) continue;
    const re = new RegExp(`(^|[\\s([{])@${regexEscape(name)}(?=$|[\\s.,!?…:;)\\]}>])`, "gu");
    text = text.replace(re, (whole, prefix) => {
      const index = html.length;
      html.push(`<span class="chat-mention" data-profile-user="${escapeHtmlText(member.id)}">@${escapeHtmlText(name)}</span>`);
      return `${prefix}\u0002MENTION${index}\u0002`;
    });
  }
  return { text, html };
}

function collectChatMentionIds(value) {
  const found = [];
  const text = String(value || "");
  for (const member of activeChatMentionMembers()) {
    const name = String(member.displayName || "");
    if (!name) continue;
    const re = new RegExp(`(^|[\\s([{])@${regexEscape(name)}(?=$|[\\s.,!?…:;)\\]}>])`, "u");
    if (re.test(text) && !found.includes(member.id)) found.push(member.id);
  }
  return found;
}

const chatMentionState = { items: [], index: 0, start: -1, end: -1 };

function closeChatMentionMenu() {
  chatMentionState.items = [];
  chatMentionState.index = 0;
  chatMentionState.start = -1;
  chatMentionState.end = -1;
  if (dom.chatMentionMenu) {
    dom.chatMentionMenu.hidden = true;
    dom.chatMentionMenu.innerHTML = "";
  }
}

// @everyone(전체)·@here(현재 접속중) — 서버(cleanChatMentions)가 실제 대상 id 목록을 권위 있게 재계산한다.
const CHAT_MENTION_SPECIALS = [
  { id: "__everyone__", displayName: "everyone", special: "everyone", icon: "📢", label: "전체", hint: "채널의 모든 멤버" },
  { id: "__here__", displayName: "here", special: "here", icon: "🟢", label: "현재 접속중", hint: "지금 온라인인 멤버" },
];

function updateChatMentionMenu() {
  const input = dom.chatInput;
  const menu = dom.chatMentionMenu;
  if (!input || !menu || input.disabled || !state.activeChat) { closeChatMentionMenu(); return; }
  const caret = input.selectionStart ?? input.value.length;
  if (caret !== (input.selectionEnd ?? caret)) { closeChatMentionMenu(); return; }
  const before = input.value.slice(0, caret);
  const match = before.match(/(?:^|\s)@([^\s@]{0,24})$/u);
  if (!match) { closeChatMentionMenu(); return; }
  const query = (match[1] || "").toLocaleLowerCase("ko");
  const specials = CHAT_MENTION_SPECIALS.filter((s) => !query || s.displayName.startsWith(query) || s.label.includes(query));
  const members = activeChatMentionMembers()
    .filter((member) => {
      const name = String(member.displayName || "").toLocaleLowerCase("ko");
      const code = String(member.code || "").toLocaleLowerCase("ko");
      return !query || name.includes(query) || code.startsWith(query.replace(/^#/, ""));
    });
  const items = [...specials, ...members].slice(0, 8);
  if (!items.length) { closeChatMentionMenu(); return; }
  chatMentionState.items = items;
  chatMentionState.index = Math.min(chatMentionState.index, items.length - 1);
  chatMentionState.start = caret - match[1].length - 1;
  chatMentionState.end = caret;
  renderChatMentionMenu();
}

function renderChatMentionMenu() {
  const menu = dom.chatMentionMenu;
  if (!menu || !chatMentionState.items.length) { closeChatMentionMenu(); return; }
  menu.innerHTML = "";
  chatMentionState.items.forEach((member, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chat-mention-option" + (index === chatMentionState.index ? " active" : "");
    button.dataset.mentionIndex = String(index);
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(index === chatMentionState.index));
    const avatar = document.createElement("span");
    avatar.className = "account-avatar small";
    if (member.special) { avatar.classList.add("special"); avatar.textContent = member.icon; }
    else setAvatar(avatar, member);
    const label = document.createElement("span");
    label.className = "chat-mention-option-label";
    const name = document.createElement("b");
    name.textContent = member.special ? `@${member.label}` : (member.displayName || "이름없음");
    const code = document.createElement("em");
    code.textContent = member.special ? member.hint : `#${member.code || "----"}`;
    label.append(name, code);
    button.append(avatar, label);
    menu.append(button);
  });
  menu.hidden = false;
}

function insertChatMention(index = chatMentionState.index) {
  const input = dom.chatInput;
  const member = chatMentionState.items[index];
  if (!input || !member || chatMentionState.start < 0) return;
  const mention = `@${member.displayName} `;
  const start = chatMentionState.start;
  const end = chatMentionState.end;
  input.setRangeText(mention, start, end, "end");
  input.focus();
  closeChatMentionMenu();
  onChatInput();
}

function handleChatMentionKeydown(event) {
  if (!chatMentionState.items.length || dom.chatMentionMenu?.hidden) return false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    chatMentionState.index = (chatMentionState.index + step + chatMentionState.items.length) % chatMentionState.items.length;
    renderChatMentionMenu();
    return true;
  }
  if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
    event.preventDefault();
    insertChatMention();
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    closeChatMentionMenu();
    return true;
  }
  return false;
}

// :name: 토큰을 커스텀 이모지 이미지로 치환(코드/링크 자리표시자는 건드리지 않음).
function replaceCustomEmoji(html, map) {
  if (!map) return html;
  // 태그 바깥 글자만 바꾼다 — 링크 주소(href) 안의 :name: 을 바꾸면 속성이 끊겨 target·rel 이 빠진다.
  return html.split(/(<[^>]*>)/).map((part, i) => (i % 2 ? part : part.replace(/:([a-zA-Z0-9_+-]{1,32}):/g, (whole, name) => {
    const url = map[name];
    if (!url) return whole;
    return `<img class="chat-emoji" src="${escapeHtmlText(url)}" alt=":${escapeHtmlText(name)}:" title=":${escapeHtmlText(name)}:" draggable="false" />`;
  }))).join("");
}

// 이모지만 있는 메시지인지(디스코드식 "점보 이모지" 판정). 텍스트가 섞이면 false.
// 커스텀 이모지(:name:)와 유니코드 이모지를 모두 세고, 너무 많으면(27개 초과) 크게 키우지 않는다.
const UNICODE_EMOJI_RE = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|︎|‍|⃣|\p{Emoji_Modifier}|\p{Extended_Pictographic}|\p{Regional_Indicator})*/gu;
function chatEmojiOnly(src, emojiMap) {
  const str = String(src || "");
  if (!str.trim() || str.includes("```")) return false;
  const map = emojiMap || activeChatEmojiMap();
  let count = 0;
  let rest = str.replace(/:([a-zA-Z0-9_+-]{1,32}):/g, (whole, name) => {
    if (!map[name]) return whole;
    count += 1;
    return "";
  });
  rest = rest.replace(UNICODE_EMOJI_RE, () => { count += 1; return ""; });
  if (!count || count > 27) return false;
  return rest.trim() === "";
}

// 현재 보고 있는 채팅방이 속한 채널의 커스텀 이모지 맵 { name: url }.
function activeChatEmojiMap() {
  const ch = state.channels.find((c) => c.id === state.activeChat?.channelId);
  return emojiMapOf(ch);
}
function emojiMapOf(channel) {
  const map = Object.create(null); // :constructor: 같은 상속 속성 이름이 이모지로 잡히지 않게
  for (const e of (channel?.emojis || [])) if (e && e.name && e.url) map[e.name] = e.url;
  return map;
}

function renderChatFile(file) {
  const url = String(file.url || "");
  const isImage = file.kind === "image" || /^image\//.test(file.mime || "");
  if (isImage) {
    const box = document.createElement("div");
    box.className = "chat-image-wrap";
    const img = document.createElement("img");
    img.className = "chat-image";
    img.loading = "lazy";
    img.alt = file.name || "이미지";
    img.src = url;
    // 클릭 → 라이트박스로 크게 보기
    img.addEventListener("click", (e) => { e.preventDefault(); openImageViewer({ src: url, title: file.name || "이미지" }); });
    box.append(img);
    // ⋯ 버튼(우클릭이 막힌 환경/터치에서도 저장·복사 가능)
    const more = document.createElement("button");
    more.type = "button";
    more.className = "chat-image-more";
    more.textContent = "⋯";
    more.title = "더보기";
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = more.getBoundingClientRect();
      openChatImageMenu(url, file, { x: r.right - 4, y: r.bottom + 4 });
    });
    box.append(more);
    // 우클릭 → ⋯ 와 동일한 이미지 메뉴(메시지 우클릭보다 우선하도록 stopPropagation)
    box.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openChatImageMenu(url, file, { x: e.clientX, y: e.clientY });
    });
    return box;
  }
  const a = document.createElement("a");
  a.className = "chat-file";
  a.href = url;
  a.download = file.name || "file";
  a.target = "_blank";
  a.rel = "noopener";
  const icon = document.createElement("span");
  icon.className = "chat-file-icon";
  icon.textContent = "📄";
  const info = document.createElement("span");
  info.className = "chat-file-info";
  const name = document.createElement("b");
  name.textContent = file.name || "파일";
  const size = document.createElement("em");
  size.textContent = formatBytes(file.size || 0);
  info.append(name, size);
  a.append(icon, info);
  return a;
}

function formatChatTime(at) {
  if (!at) return "";
  const d = new Date(at);
  const now = new Date();
  const time = d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === now.toDateString()) return `오늘 ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `어제 ${time}`;
  return `${d.toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" })} ${time}`;
}

function formatBytes(n) {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = n;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value.toFixed(i === 0 || value >= 10 ? 0 : 1)} ${units[i]}`;
}

function isChatNearBottom() {
  const el = dom.chatScroll;
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function scrollChatToBottom() {
  const el = dom.chatScroll;
  if (el) el.scrollTop = el.scrollHeight;
}

// 이미지는 비동기로 늦게 로드돼 scrollChatToBottom 시점엔 아직 스크롤 높이에 안 잡혀 아래에 못 붙는다.
// 로드 완료 후 한 번 더 붙인다.
function scrollChatToBottomSettled() {
  scrollChatToBottom();
  dom.chatMessages?.querySelectorAll(".chat-image").forEach((img) => {
    if (!img.complete) img.addEventListener("load", scrollChatToBottom, { once: true });
  });
  if (state.pendingChatScrollMsgId) {
    const id = state.pendingChatScrollMsgId;
    state.pendingChatScrollMsgId = "";
    scrollToChatMessage(id);
  }
}

// 검색 결과 클릭 등으로 특정 메시지로 이동한다. 지금 열려 있는 방이면 바로 스크롤,
// 다른 방이면 openChatRoom 뒤 chat:history 수신 시(scrollChatToBottomSettled)까지 대기시킨다.
function jumpToChatMessage(roomId, msgId) {
  closeChatSearchModal();
  if (state.activeChat?.roomId === roomId) {
    scrollToChatMessage(msgId);
    return;
  }
  state.pendingChatScrollMsgId = msgId;
  openChatRoom(roomId);
}

function scrollToChatMessage(msgId) {
  const el = dom.chatMessages?.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center" });
  el.classList.add("chat-msg-flash");
  setTimeout(() => el.classList.remove("chat-msg-flash"), 1600);
}

// ── 입력 중 표시 ──
function handleChatTyping(message) {
  if (!state.activeChat || message.roomId !== state.activeChat.roomId) return;
  if (message.userId === state.auth.user?.id) return;
  const existing = state.chatTypers.get(message.userId);
  if (existing?.timer) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    state.chatTypers.delete(message.userId);
    renderChatTyping();
  }, CHAT_TYPING_TTL);
  state.chatTypers.set(message.userId, { name: message.name, timer });
  renderChatTyping();
}

function removeChatTyper(userId) {
  const entry = state.chatTypers.get(userId);
  if (entry?.timer) clearTimeout(entry.timer);
  if (state.chatTypers.delete(userId)) renderChatTyping();
}

function clearChatTypers() {
  for (const entry of state.chatTypers.values()) if (entry.timer) clearTimeout(entry.timer);
  state.chatTypers.clear();
  renderChatTyping();
}

function renderChatTyping() {
  if (!dom.chatTyping) return;
  const names = [...state.chatTypers.values()].map((e) => e.name).filter(Boolean);
  if (!names.length) {
    dom.chatTyping.textContent = "";
    dom.chatTyping.classList.remove("active");
    return;
  }
  let text;
  if (names.length === 1) text = `${names[0]}님이 입력 중…`;
  else if (names.length === 2) text = `${names[0]}, ${names[1]}님이 입력 중…`;
  else text = `${names.length}명이 입력 중…`;
  dom.chatTyping.textContent = text;
  dom.chatTyping.classList.add("active");
}

// ── 전송 ──
function sendChatMessage() {
  if (!state.activeChat) return;
  if (state.chatPendingFiles.some((f) => f.uploading)) {
    setChatHint("파일 업로드가 끝난 뒤 보낼 수 있습니다.");
    return;
  }
  const text = (dom.chatInput?.value || "").replace(/\s+$/, "");
  const files = state.chatPendingFiles
    .filter((f) => f.url)
    .map((f) => ({ url: f.url, name: f.name, size: f.size, mime: f.mime, kind: f.kind }));
  if (!text && !files.length) return;
  sendSocket({ type: "chat:send", roomId: state.activeChat.roomId, text, files, mentions: collectChatMentionIds(text) });
  if (dom.chatInput) { dom.chatInput.value = ""; autoResizeChatInput(); }
  closeChatMentionMenu();
  clearChatInputPreview();
  for (const f of state.chatPendingFiles) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
  state.chatPendingFiles = [];
  renderChatAttachments();
  setChatHint("");
  state.chatTypingSentAt = 0;
  dom.chatInput?.focus();
}

function onChatInput() {
  autoResizeChatInput();
  updateChatMentionMenu();
  updateChatInputPreview();
  const now = Date.now();
  if (state.activeChat && now - state.chatTypingSentAt > 2500) {
    state.chatTypingSentAt = now;
    sendSocket({ type: "chat:typing", roomId: state.activeChat.roomId });
  }
}

// 입력창 아래에 마크다운/이모지가 어떻게 보일지 실시간 미리보기.
// 서식 문법이나 커스텀 이모지가 들어있을 때만 표시(평범한 한 줄은 방해되지 않게 숨김).
const CHAT_MD_HINT = /(\*\*|__|~~|`|^#{1,6}\s|^>\s|^\s*[-*+]\s|^\s*\d+\.\s|\[[^\]]+\]\(https?:|:[a-zA-Z0-9_+-]{1,32}:)/m;
function updateChatInputPreview() {
  const box = dom.chatInputPreview;
  if (!box) return;
  const raw = dom.chatInput?.value || "";
  const map = activeChatEmojiMap();
  const hasEmoji = /:([a-zA-Z0-9_+-]{1,32}):/.test(raw) && Object.keys(map).length > 0;
  const mentions = collectChatMentionIds(raw);
  if (!raw.trim() || (!CHAT_MD_HINT.test(raw) && !hasEmoji && !mentions.length)) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.innerHTML = renderChatText(raw, map, mentions);
  hydrateLinkImagePreviews(box);
  box.classList.toggle("jumbo", chatEmojiOnly(raw, map));
  box.hidden = false;
}

function clearChatInputPreview() {
  if (dom.chatInputPreview) { dom.chatInputPreview.hidden = true; dom.chatInputPreview.innerHTML = ""; }
}

function autoResizeChatInput() {
  const el = dom.chatInput;
  if (!el) return;
  el.style.height = "auto";
  // 채팅 칸이 아직 숨겨져 있으면(메모 옆 채팅을 여는 순간 등) scrollHeight 가 0 이라 높이가 0 으로 박혀 글씨가 잘린다.
  if (!el.scrollHeight) { el.style.height = ""; return; }
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}

function setChatHint(text) {
  if (dom.chatComposerHint) dom.chatComposerHint.textContent = text || "";
}

// ── 파일 첨부/업로드 ──
async function handleChatFiles(fileList) {
  if (!state.activeChat) return;
  const ch = activeChatChannel();
  if (!canAttachCh(ch)) { setChatHint("파일을 첨부할 권한이 없어요."); return; }
  for (const file of [...fileList]) {
    if (state.chatPendingFiles.length >= CHAT_MAX_FILES) {
      setChatHint(`한 번에 최대 ${CHAT_MAX_FILES}개까지 첨부할 수 있습니다.`);
      break;
    }
    if (file.size > CHAT_UPLOAD_MAX) {
      setChatHint(`${file.name}: 50MB를 넘어 첨부할 수 없습니다.`);
      continue;
    }
    const isImage = (file.type || "").startsWith("image/");
    const entry = {
      name: file.name,
      size: file.size,
      mime: file.type || "application/octet-stream",
      kind: isImage ? "image" : "file",
      uploading: true,
      progress: 0,
      url: "",
      // 업로드 완료 전에도 로컬 미리보기를 보여주기 위한 objectURL
      previewUrl: isImage ? URL.createObjectURL(file) : "",
    };
    state.chatPendingFiles.push(entry);
    renderChatAttachments();
    setChatHint("");
    try {
      const result = await uploadChatFile(file, (p) => { entry.progress = p; renderChatAttachments(); });
      entry.url = result.url;
      entry.size = Number.isFinite(result.size) ? result.size : entry.size;
      entry.mime = result.mime || entry.mime;
      entry.uploading = false;
      renderChatAttachments();
    } catch (error) {
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
      state.chatPendingFiles = state.chatPendingFiles.filter((f) => f !== entry);
      renderChatAttachments();
      setChatHint(error.message || "업로드에 실패했습니다.");
    }
  }
}

function uploadChatFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const token = state.auth.token;
    if (!token) { reject(new Error("로그인이 필요합니다.")); return; }
    const xhr = new XMLHttpRequest();
    // 토큰은 URL(프록시 접속 로그에 남음) 대신 헤더로 보낸다.
    xhr.open("POST", `${serverUrl}/upload`);
    xhr.setRequestHeader("x-auth-token", token);
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.url) resolve(data);
      else reject(new Error(data.error || `업로드 실패 (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("업로드 중 네트워크 오류가 발생했습니다."));
    xhr.send(file);
  });
}

function renderChatAttachments() {
  const box = dom.chatAttachments;
  if (!box) return;
  box.innerHTML = "";
  if (!state.chatPendingFiles.length) { box.hidden = true; return; }
  box.hidden = false;
  for (const f of state.chatPendingFiles) {
    const chip = document.createElement("div");
    chip.className = "chat-attach-chip" + (f.uploading ? " uploading" : "");
    // 이미지는 썸네일 미리보기를 함께 표시
    if (f.kind === "image" && (f.previewUrl || f.url)) {
      chip.classList.add("has-thumb");
      const thumb = document.createElement("img");
      thumb.className = "chat-attach-thumb";
      thumb.src = f.previewUrl || f.url;
      thumb.alt = f.name || "이미지";
      thumb.title = "클릭하면 크게 보고 자를 수 있어요";
      // 클릭 → 크게 보기 + 크롭. 크롭 시 대기 파일을 잘린 이미지로 교체.
      thumb.addEventListener("click", () => openAttachmentCropper(f));
      chip.append(thumb);
    }
    const label = document.createElement("span");
    label.className = "chat-attach-name";
    label.textContent = f.uploading
      ? `${f.name} · ${Math.round((f.progress || 0) * 100)}%`
      : `${f.name} · ${formatBytes(f.size)}`;
    chip.append(label);
    if (!f.uploading) {
      const remove = document.createElement("button");
      remove.className = "chat-attach-remove";
      remove.type = "button";
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
        state.chatPendingFiles = state.chatPendingFiles.filter((x) => x !== f);
        renderChatAttachments();
      });
      chip.append(remove);
    }
    box.append(chip);
  }
}

// 첨부 미리보기 이미지 → 크게 보기 + 크롭. 업로드 중이면 크롭 없이 크게 보기만.
function openAttachmentCropper(entry) {
  const src = entry.previewUrl || entry.url;
  if (!src) return;
  if (entry.uploading) {
    openImageViewer({ src, title: entry.name || "이미지" });
    return;
  }
  const png = (entry.mime || "").includes("png");
  openImageViewer({
    src,
    title: entry.name || "이미지",
    crop: true,
    maxOut: 2560, // 너무 큰 원본은 적당히 축소
    applyLabel: "자르기 적용",
    outputType: png ? "image/png" : "image/jpeg",
    quality: 0.92,
    onApply: (blob) => applyCroppedAttachment(entry, blob),
  });
}

// 크롭 결과 blob 으로 대기 파일을 교체하고 다시 업로드한다.
async function applyCroppedAttachment(entry, blob) {
  if (!state.chatPendingFiles.includes(entry)) return;
  const base = (entry.name || "image").replace(/\.[^./\\]+$/, "");
  const ext = blob.type === "image/png" ? "png" : "jpg";
  const file = new File([blob], `${base}.${ext}`, { type: blob.type });
  if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
  entry.previewUrl = URL.createObjectURL(blob);
  entry.name = file.name;
  entry.mime = blob.type;
  entry.size = blob.size;
  entry.uploading = true;
  entry.progress = 0;
  entry.url = "";
  renderChatAttachments();
  try {
    const result = await uploadChatFile(file, (p) => { entry.progress = p; renderChatAttachments(); });
    entry.url = result.url;
    entry.size = Number.isFinite(result.size) ? result.size : entry.size;
    entry.mime = result.mime || entry.mime;
    entry.uploading = false;
    renderChatAttachments();
  } catch (error) {
    entry.uploading = false;
    renderChatAttachments();
    setChatHint(error.message || "자른 이미지 업로드에 실패했습니다.");
  }
}

// ===== 커스텀 이모지 피커 =====
const UNICODE_EMOJIS = [
  "😀", "😂", "🙂", "😍", "😎", "🤔", "😭", "😡", "👍", "👎",
  "🙏", "👏", "🔥", "🎉", "💯", "❤️", "💜", "✅", "❌", "⭐",
  "😅", "😉", "😊", "🥰", "😴", "🤯", "🥳", "😱", "💀", "👀",
  "🚀", "☕", "🍺", "🍕", "🎮", "🎧", "💡", "📌", "⚡", "✨",
];

let emojiPickerEl = null;

function activeChatChannel() {
  return state.channels.find((c) => c.id === state.activeChat?.channelId) || null;
}

function closeEmojiPicker() {
  if (emojiPickerEl) { emojiPickerEl.remove(); emojiPickerEl = null; }
  document.removeEventListener("click", onEmojiPickerOutside, true);
}
function onEmojiPickerOutside(e) {
  if (!emojiPickerEl) return;
  if (emojiPickerEl.contains(e.target)) return;
  if (dom.chatEmojiButton && (e.target === dom.chatEmojiButton || dom.chatEmojiButton.contains(e.target))) return;
  closeEmojiPicker();
}
function toggleEmojiPicker() {
  if (emojiPickerEl) { closeEmojiPicker(); return; }
  if (!state.activeChat) return;
  const composer = dom.chatEmojiButton?.closest(".chat-composer");
  if (!composer) return;
  emojiPickerEl = buildEmojiPicker();
  composer.append(emojiPickerEl);
  setTimeout(() => document.addEventListener("click", onEmojiPickerOutside, true), 0);
}
function refreshEmojiPickerIfOpen() {
  if (!emojiPickerEl) return;
  const composer = dom.chatEmojiButton?.closest(".chat-composer");
  if (!composer) { closeEmojiPicker(); return; }
  const next = buildEmojiPicker();
  emojiPickerEl.replaceWith(next);
  emojiPickerEl = next;
}

function buildEmojiPicker() {
  const channel = activeChatChannel();
  const list = channel?.emojis || [];
  const canAdd = canAddEmoji(channel);
  const canRemove = canRemoveEmoji(channel);
  const canUse = canUseEmojiCh(channel);
  const panel = document.createElement("div");
  panel.className = "emoji-picker";
  panel.id = "emojiPicker";

  const head = document.createElement("div");
  head.className = "emoji-picker-head";
  head.append(el("span", "", "이모지"));
  const close = document.createElement("button");
  close.type = "button";
  close.className = "emoji-picker-close";
  close.textContent = "✕";
  close.addEventListener("click", closeEmojiPicker);
  head.append(close);
  panel.append(head);

  const body = document.createElement("div");
  body.className = "emoji-picker-body";

  body.append(el("p", "emoji-section-title", "커스텀 이모지"));
  if (list.length) {
    const grid = document.createElement("div");
    grid.className = "emoji-grid";
    for (const e of list) {
      const cell = document.createElement("div");
      cell.className = "emoji-cell";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "emoji-btn";
      b.title = `:${e.name}:`;
      const im = document.createElement("img");
      im.src = e.url;
      im.alt = `:${e.name}:`;
      im.className = "emoji-btn-img";
      im.loading = "lazy";
      b.append(im);
      if (canUse) b.addEventListener("click", () => insertAtChatCursor(`:${e.name}: `));
      else { b.disabled = true; b.title = "커스텀 이모지 사용 권한이 없어요"; }
      cell.append(b);
      if (canRemove) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "emoji-del";
        del.textContent = "×";
        del.title = "삭제";
        del.addEventListener("click", (ev) => { ev.stopPropagation(); deleteEmoji(channel.id, e); });
        cell.append(del);
      }
      grid.append(cell);
    }
    body.append(grid);
    if (!canUse) body.append(el("p", "emoji-empty", "이 채널은 커스텀 이모지 사용이 역할로 제한돼 있어요."));
  } else {
    body.append(el("p", "emoji-empty", canAdd ? "아직 없어요. 아래 버튼으로 추가하세요." : "아직 커스텀 이모지가 없습니다."));
  }

  body.append(el("p", "emoji-section-title", "기본 이모지"));
  const ugrid = document.createElement("div");
  ugrid.className = "emoji-grid unicode";
  for (const ch of UNICODE_EMOJIS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "emoji-btn uni";
    b.textContent = ch;
    b.addEventListener("click", () => insertAtChatCursor(ch));
    ugrid.append(b);
  }
  body.append(ugrid);
  panel.append(body);

  if (canAdd) {
    const foot = document.createElement("div");
    foot.className = "emoji-picker-foot";
    const add = document.createElement("button");
    add.type = "button";
    add.className = "primary small";
    add.textContent = "＋ 커스텀 이모지 추가";
    add.addEventListener("click", startAddEmoji);
    foot.append(add);
    panel.append(foot);
  }
  return panel;
}

// 입력창 커서 위치에 텍스트 삽입.
function insertAtChatCursor(text) {
  const elx = dom.chatInput;
  if (!elx) return;
  if (elx.disabled) return;
  const start = elx.selectionStart ?? elx.value.length;
  const end = elx.selectionEnd ?? elx.value.length;
  elx.value = elx.value.slice(0, start) + text + elx.value.slice(end);
  const caret = start + text.length;
  elx.selectionStart = elx.selectionEnd = caret;
  // 안드로이드: 이모지를 누를 때마다 포커스하면 키보드가 다시 올라와 피커 윗부분이 잘린다.
  if (!isAndroidApp() || document.activeElement === elx) elx.focus();
  autoResizeChatInput();
  updateChatInputPreview();
}

// 커스텀 이모지 추가: 이미지 선택 → 정사각 크롭(자동 128px 축소) → 이름 지정 → 업로드.
function startAddEmoji() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) beginEmojiCrop(file);
  });
  input.click();
}
function beginEmojiCrop(file) {
  const src = URL.createObjectURL(file);
  openImageViewer({
    src,
    title: "이모지 자르기 (정사각형)",
    crop: true,
    aspect: 1,
    maxOut: 128, // 큰 이미지는 자동으로 128px 이하로 축소
    applyLabel: "다음",
    outputType: "image/png",
    onApply: (blob) => { URL.revokeObjectURL(src); promptEmojiNameAndUpload(blob, file.name); },
  });
}
function promptEmojiNameAndUpload(blob, originalName) {
  const suggested = (originalName || "emoji").replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);
  // window.prompt 는 일렉트론에서 지원되지 않아(null 반환) 크롭 후 멈춰버린다 → 인앱 모달로 이름을 받는다.
  openEmojiNameModal(suggested, (name) => uploadEmojiBlob(blob, name));
}

const sanitizeEmojiName = (raw) =>
  String(raw || "").trim().replace(/^:+|:+$/g, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32);

let emojiNameModalEl = null;
function closeEmojiNameModal() {
  if (emojiNameModalEl) { emojiNameModalEl.remove(); emojiNameModalEl = null; }
  document.removeEventListener("keydown", onEmojiNameModalKey, true);
}
function onEmojiNameModalKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeEmojiNameModal(); } }
function openEmojiNameModal(suggested, onConfirm) {
  closeEmojiNameModal();
  const backdrop = document.createElement("div");
  backdrop.className = "img-viewer-backdrop emoji-name-backdrop";
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeEmojiNameModal(); });
  const panel = document.createElement("div");
  panel.className = "emoji-name-modal";
  panel.innerHTML = `
    <h3>이모지 이름</h3>
    <p class="modal-hint">영문·숫자·밑줄 2~32자. 채팅에서 <b>:이름:</b> 으로 넣어요.</p>
    <div class="emoji-name-row"><span>:</span><input type="text" class="emoji-name-input" maxlength="32" placeholder="이름" /><span>:</span></div>
    <p class="emoji-name-err" hidden></p>
    <div class="emoji-name-actions">
      <button type="button" class="ghost small" data-act="cancel">취소</button>
      <button type="button" class="primary small" data-act="ok">추가</button>
    </div>`;
  backdrop.append(panel);
  const input = panel.querySelector(".emoji-name-input");
  const err = panel.querySelector(".emoji-name-err");
  input.value = suggested || "";
  input.addEventListener("input", () => { input.value = sanitizeEmojiName(input.value); if (err.hidden === false) err.hidden = true; });
  const submit = () => {
    const name = sanitizeEmojiName(input.value);
    if (name.length < 2) { err.textContent = "이름은 영문·숫자·밑줄 2자 이상이어야 해요."; err.hidden = false; input.focus(); return; }
    closeEmojiNameModal();
    onConfirm(name);
  };
  panel.querySelector('[data-act="ok"]').addEventListener("click", submit);
  panel.querySelector('[data-act="cancel"]').addEventListener("click", closeEmojiNameModal);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
  document.body.append(backdrop);
  emojiNameModalEl = backdrop;
  document.addEventListener("keydown", onEmojiNameModalKey, true);
  setTimeout(() => { input.focus(); input.select(); }, 0);
}
async function uploadEmojiBlob(blob, name) {
  const channel = activeChatChannel();
  if (!channel) return;
  const file = new File([blob], `${name}.png`, { type: "image/png" });
  setChatHint("이모지 업로드 중…");
  try {
    const result = await uploadChatFile(file);
    sendSocket({ type: "channel:add-emoji", channelId: channel.id, name, url: result.url });
    setChatHint("");
  } catch (error) {
    setChatHint(error.message || "이모지 업로드에 실패했습니다.");
  }
}
function deleteEmoji(channelId, emoji) {
  if (!window.confirm(`이모지 :${emoji.name}: 를 삭제할까요?`)) return;
  sendSocket({ type: "channel:remove-emoji", channelId, emojiId: emoji.id });
}

function bindChatEvents() {
  dom.chatSendButton?.addEventListener("click", sendChatMessage);
  dom.chatEmojiButton?.addEventListener("click", (e) => { e.stopPropagation(); toggleEmojiPicker(); });
  dom.chatMessages?.addEventListener("click", (event) => {
    const target = event.target?.closest?.("[data-profile-user]");
    if (!target) return;
    const msgEl = target.closest(".chat-group");
    const name = msgEl?.querySelector(".chat-msg-name")?.textContent || "";
    openProfileCard(target.dataset.profileUser, target, { id: target.dataset.profileUser, displayName: name, code: "----" });
  });
  dom.chatInput?.addEventListener("input", onChatInput);
  dom.chatInput?.addEventListener("keydown", (event) => {
    if (handleChatMentionKeydown(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !isAndroidApp()) {
      event.preventDefault();
      sendChatMessage();
    }
  });
  for (const eventName of ["click", "keyup"]) {
    dom.chatInput?.addEventListener(eventName, (event) => {
      if (eventName === "keyup" && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) return;
      updateChatMentionMenu();
    });
  }
  dom.chatMentionMenu?.addEventListener("pointerdown", (event) => event.preventDefault());
  dom.chatMentionMenu?.addEventListener("click", (event) => {
    const option = event.target?.closest?.("[data-mention-index]");
    if (option) insertChatMention(Number(option.dataset.mentionIndex));
  });
  dom.chatInput?.addEventListener("paste", (event) => {
    const items = event.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) {
      event.preventDefault();
      handleChatFiles(files);
    }
  });
  dom.chatAttachButton?.addEventListener("click", () => dom.chatFileInput?.click());
  dom.chatFileInput?.addEventListener("change", () => {
    if (dom.chatFileInput.files?.length) handleChatFiles(dom.chatFileInput.files);
    dom.chatFileInput.value = "";
  });
  // Shift를 누르면 메시지 hover 시 즉시삭제(🗑) 아이콘이 뜨도록 body 클래스 토글(디스코드식)
  document.addEventListener("keydown", (e) => { if (e.key === "Shift") document.body.classList.add("chat-shift"); });
  document.addEventListener("keyup", (e) => { if (e.key === "Shift") document.body.classList.remove("chat-shift"); });
  window.addEventListener("blur", () => document.body.classList.remove("chat-shift"));
  bindChatDragDrop();
}

function bindDmEvents() {
  dom.dmNewButton?.addEventListener("click", () => {
    if (!dom.dmNewRow) return;
    dom.dmNewRow.hidden = !dom.dmNewRow.hidden;
    setDmFindMsg("");
    if (!dom.dmNewRow.hidden) dom.dmCodeInput?.focus();
  });
  dom.dmFindButton?.addEventListener("click", dmFindByCode);
  dom.dmCodeInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); dmFindByCode(); }
  });
  dom.dmThreadList?.addEventListener("click", (event) => {
    const item = event.target?.closest?.("[data-dm-user]");
    if (item) openDmConversation(item.dataset.dmUser);
  });
  dom.dmBackButton?.addEventListener("click", () => {
    dom.dmPanel?.classList.remove("mobile-conv-open");
  });
  dom.dmMessages?.addEventListener("click", (event) => {
    const del = event.target?.closest?.("[data-dm-delete]");
    if (del) {
      if (!confirm("이 메시지를 삭제할까요?")) return;
      sendSocket({ type: "dm:delete", userId: state.dm.activeUserId, msgId: del.dataset.dmDelete });
      return;
    }
    const profile = event.target?.closest?.("[data-profile-user]");
    if (profile) openProfileCard(profile.dataset.profileUser, profile);
  });
  // DM 대화 헤더(아바타 · 이름)를 누르면 상대 프로필 카드가 뜬다.
  dom.dmConvHead?.addEventListener("click", () => {
    const partner = state.dm.partner;
    if (partner?.id) openProfileCard(partner.id, dom.dmConvHead, partner);
  });
  dom.dmSendButton?.addEventListener("click", sendDmText);
  dom.dmInput?.addEventListener("input", autoResizeDmInput);
  dom.dmInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !isAndroidApp()) {
      event.preventDefault();
      sendDmText();
    }
  });
}

function dmFindByCode() {
  const raw = (dom.dmCodeInput?.value || "").trim().replace(/^#/, "");
  if (!raw) { setDmFindMsg("코드를 입력하세요."); return; }
  setDmFindMsg("찾는 중…");
  sendSocket({ type: "dm:find", code: raw });
}

function bindChatDragDrop() {
  const panel = dom.chatPanel;
  const overlay = dom.chatDropOverlay;
  if (!panel) return;
  let depth = 0;
  const dragHasFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");
  panel.addEventListener("dragenter", (event) => {
    if (!state.activeChat || !dragHasFiles(event)) return;
    event.preventDefault();
    depth++;
    if (overlay) overlay.hidden = false;
  });
  panel.addEventListener("dragover", (event) => {
    if (state.activeChat && dragHasFiles(event)) event.preventDefault();
  });
  panel.addEventListener("dragleave", (event) => {
    if (!dragHasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0 && overlay) overlay.hidden = true;
  });
  panel.addEventListener("drop", (event) => {
    if (!state.activeChat) return;
    event.preventDefault();
    depth = 0;
    if (overlay) overlay.hidden = true;
    if (event.dataTransfer?.files?.length) handleChatFiles(event.dataTransfer.files);
  });
}

// ===== 공동 메모장 (OT 실시간 협업 + 커서 공유) =====
const MEMO_CURSOR_COLORS = ["#f0b232", "#23a559", "#eb459e", "#00a8fc", "#f23f43", "#e67e22", "#1abc9c", "#a855f7"];
const MEMO_CURSOR_THROTTLE = 120;
const MEMO_FONT_MIN = 10;
const MEMO_FONT_MAX = 32;
const MEMO_FONT_DEFAULT = 13;
let memoFontSize = clampMemoFont(Number(localStorage.getItem("accordMemoFontSize")) || MEMO_FONT_DEFAULT);
const MEMO_VIEWS = ["split", "edit", "preview", "live"];
const savedMemoView = localStorage.getItem("accordMemoView");
let memoViewPref = MEMO_VIEWS.includes(savedMemoView) ? savedMemoView : "split";

// 메모방 글꼴(글자 크기와 달리 모든 참가자에게 공유되는 문서 속성).
// key만 서버로 주고받고, 실제 폰트 스택은 각 클라이언트가 매핑한다(안전 + 플랫폼별 대체).
const MEMO_FONTS = {
  default: { label: "기본", stack: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace' },
  sans: { label: "고딕", stack: '"Pretendard", "Apple SD Gothic Neo", "맑은 고딕", "Malgun Gothic", sans-serif' },
  serif: { label: "명조", stack: '"Nanum Myeongjo", "Apple Myungjo", "바탕", Batang, serif' },
  round: { label: "둥근고딕", stack: '"Nanum Gothic", "Apple SD Gothic Neo", "맑은 고딕", sans-serif' },
  hand: { label: "손글씨", stack: '"Nanum Pen Script", "Gaegu", "Apple SD Gothic Neo", cursive' },
};
const MEMO_FONT_DEFAULT_KEY = "default";

// 업로드 글꼴 이름에서 굵기·기울임 단어를 떼어내 (family, weight, italic)을 얻는다.
// 예: "Pretendard Bold" → { family: "Pretendard", weight: 700, italic: false }
// 같은 family 로 묶인 파일이 2개 이상이면 하나의 폰트 패밀리처럼 굵기별로 등록한다.
// 굵기 드롭다운에서 각 파일을 구분해 고를 수 있어야 하므로 표준 CSS font-weight 9단계로 인식한다.
const MEMO_FONT_WEIGHT_WORDS = [
  [/\b(thin|hairline)\b/i, 100],
  [/\b(extra ?light|ultra ?light)\b/i, 200],
  [/\b(demi ?light|semi ?light)\b/i, 350],
  [/\blight\b/i, 300],
  [/\b(regular|normal|book)\b/i, 400],
  [/\bmedium\b/i, 500],
  [/\b(semi ?bold|demi ?bold)\b/i, 600],
  [/\bbold\b/i, 700],
  [/\b(extra ?bold|ultra ?bold)\b/i, 800],
  [/\b(black|heavy)\b/i, 900],
];
const MEMO_FONT_WEIGHT_LABELS = {
  100: "씬", 200: "엑스트라 라이트", 300: "라이트", 350: "데미 라이트", 400: "레귤러", 500: "미디엄",
  600: "세미 볼드", 700: "볼드", 800: "엑스트라 볼드", 900: "블랙",
};
// 글꼴 관리창에서 사용자가 직접 적은 굵기 문자열을 CSS 굵기 숫자로 바꾼다.
// 파일 이름 자동인식(MEMO_FONT_WEIGHT_WORDS, 영어 전용)과 달리 여기선 한글·약자·숫자를 폭넓게 받는다.
// 숫자로서의 값은 FontFace 식별자일 뿐이라 정확한 표준값이 아니어도 되고, 표시는 사용자가 적은 원문을 그대로 쓴다.
const MEMO_WEIGHT_TEXT_CODES = { t: 100, el: 200, ul: 200, l: 300, dl: 350, r: 400, m: 500, sb: 600, db: 600, b: 700, eb: 800, ub: 800, h: 800, bl: 900 };
const MEMO_WEIGHT_TEXT_WORDS = [
  [/thin|hairline|씬/, 100],
  [/extra ?light|ultra ?light|엑스트라 ?라이트|울트라 ?라이트/, 200],
  [/demi ?light|semi ?light|데미 ?라이트|세미 ?라이트/, 350],
  [/light|라이트|가는|가늘|얇/, 300],
  [/regular|normal|book|레귤러|보통|기본|일반/, 400],
  [/medium|미디엄|중간/, 500],
  [/semi ?bold|demi ?bold|세미 ?볼드|데미 ?볼드/, 600],
  [/extra ?bold|ultra ?bold|엑스트라 ?볼드|울트라 ?볼드|heavy|헤비/, 800],
  [/black|블랙|매우 ?굵/, 900],
  [/bold|볼드|굵|두꺼/, 700],
];
function resolveWeightText(text) {
  const s = String(text || "").trim().toLowerCase();
  if (!s) return 400;
  const num = Number(s);
  if (Number.isFinite(num) && num >= 1 && num <= 1000) return Math.round(num);
  if (Object.prototype.hasOwnProperty.call(MEMO_WEIGHT_TEXT_CODES, s)) return MEMO_WEIGHT_TEXT_CODES[s];
  for (const [re, w] of MEMO_WEIGHT_TEXT_WORDS) if (re.test(s)) return w;
  return 400;
}
// 파일 이름 자동인식 위에, 사용자가 관리창에서 직접 지정한 family·굵기(있으면)를 덮어쓴다.
function resolveFontMeta(font) {
  const parsed = parseMemoFontName(font?.name);
  const famText = String(font?.family || "").trim();
  const wText = String(font?.weightText || "").trim();
  const weight = wText ? resolveWeightText(wText) : parsed.weight;
  return {
    family: famText || parsed.family,
    weight,
    italic: parsed.italic,
    label: wText || MEMO_FONT_WEIGHT_LABELS[weight] || String(weight),
  };
}
// "custom-family:<slug>" 뒤에 "@<weight>" 를 붙여 굵기 선택을 함께 저장한다(예: custom-family:pretendard@600).
function parseMemoFontKey(key) {
  const s = String(key || "");
  const m = s.match(/^(.*)@([0-9]{3})$/);
  return m ? { base: m[1], weight: Number(m[2]) } : { base: s, weight: 0 };
}
function parseMemoFontName(rawName) {
  const name = String(rawName || "").trim();
  let family = name.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  let weight = 400;
  let italic = false;
  const italicRe = /\b(italic|oblique)\b/i;
  if (italicRe.test(family)) {
    const stripped = family.replace(italicRe, " ").replace(/\s+/g, " ").trim();
    if (stripped) { italic = true; family = stripped; }
  }
  for (const [re, w] of MEMO_FONT_WEIGHT_WORDS) {
    if (!re.test(family)) continue;
    const stripped = family.replace(re, " ").replace(/\s+/g, " ").trim();
    if (stripped) { weight = w; family = stripped; }
    break;
  }
  return { family: family || name, weight, italic };
}
function memoFontFamilySlug(family) {
  return String(family).toLowerCase().replace(/[^a-z0-9가-힣]+/g, "-").replace(/^-+|-+$/g, "") || "font";
}
// 업로드 글꼴들을 family(직접 지정 우선, 없으면 이름에서 뽑은 것) 기준으로 묶는다.
function groupMemoFonts(fonts) {
  const groups = new Map(); // slug -> { family, slug, items: [{ font, weight, italic, label }] }
  for (const font of fonts) {
    if (!font?.id) continue;
    const { family, weight, italic, label } = resolveFontMeta(font);
    const slug = memoFontFamilySlug(family);
    if (!groups.has(slug)) groups.set(slug, { family, slug, items: [] });
    groups.get(slug).items.push({ font, weight, italic, label });
  }
  // 한 family 안에서 굵기 숫자가 겹치면(같은 FontFace 식별자) 렌더 때 한 파일만 남으므로,
  // 겹치는 값을 비어 있는 표준 굵기로 밀어 서로 다르게 만든다(배열 순서 기준이라 결정적).
  // 라벨(표시 문자열)은 그대로 두므로 사용자가 적은 이름은 유지된다.
  for (const group of groups.values()) {
    if (group.items.length < 2) continue;
    const used = new Set();
    for (const item of group.items) {
      let w = item.weight;
      if (used.has(w)) w = [100, 200, 300, 400, 500, 600, 700, 800, 900].find((c) => !used.has(c)) ?? Math.max(...used) + 1;
      used.add(w);
      item.weight = w;
    }
  }
  return groups;
}
// 그룹(굵기 변형 2개+)은 하나의 family 명으로, 혼자면 예전처럼 폰트별 family 명으로 등록/조회한다.
function memoFontFamilyName(group) {
  return group.items.length > 1 ? `af-fam-${group.slug}` : `af-${group.items[0].font.id}`;
}

function memoFontStack(key) {
  // 업로드 글꼴은 등록된 FontFace 패밀리 + 기본 대체 스택을 쓴다.
  // custom-family:<slug> 는 굵기 변형이 2개 이상 모인 그룹, custom:<id> 는 혼자인 글꼴.
  const { base } = parseMemoFontKey(key);
  if (typeof base === "string" && base.startsWith("custom-family:")) {
    return `"af-fam-${base.slice(14)}", ${MEMO_FONTS[MEMO_FONT_DEFAULT_KEY].stack}`;
  }
  if (typeof base === "string" && base.startsWith("custom:")) {
    return `"af-${base.slice(7)}", ${MEMO_FONTS[MEMO_FONT_DEFAULT_KEY].stack}`;
  }
  return (MEMO_FONTS[base] || MEMO_FONTS[MEMO_FONT_DEFAULT_KEY]).stack;
}

// 현재 메모방이 속한 채널의 업로드 글꼴 목록.
function memoChannelFonts() {
  const chId = (state.memo || memoSessions()[0])?.channelId;
  const ch = state.channels.find((c) => c.id === chId);
  return Array.isArray(ch?.fonts) ? ch.fonts : [];
}
function memoFontExists(key) {
  const { base } = parseMemoFontKey(key);
  if (MEMO_FONTS[base]) return true;
  if (typeof base === "string" && base.startsWith("custom-family:")) {
    return groupMemoFonts(memoChannelFonts()).has(base.slice(14));
  }
  if (typeof base === "string" && base.startsWith("custom:")) {
    return memoChannelFonts().some((f) => `custom:${f.id}` === base);
  }
  return false;
}
// 서버가 넘겨준 글꼴 키를 받아들인다. 내장 글꼴이거나 업로드 글꼴(custom:<id>/custom-family:<slug>[@weight]) 형식이면 그대로 쓴다.
// (지워졌거나 아직 FontFace 로드 전인 업로드 글꼴은 memoFontStack 이 기본 스택으로 자연 대체한다.)
// ※ 예전엔 MEMO_FONTS[key] 로만 검사해 업로드 글꼴이 전부 기본으로 되돌아가는 버그가 있었다.
function acceptMemoFont(key) {
  const { base } = parseMemoFontKey(key);
  if (typeof base === "string" && (MEMO_FONTS[base] || base.startsWith("custom:") || base.startsWith("custom-family:"))) return String(key);
  return MEMO_FONT_DEFAULT_KEY;
}

// 업로드 글꼴을 브라우저에 등록(FontFace). 굵기 변형이 2개 이상이면 하나의 family(af-fam-<slug>)로,
// 혼자면 개별 family(af-<id>)로 등록한다. font.id 별로 (family·굵기·기울임) 조합을 기억해,
// 관리창에서 family 나 굵기를 바꾸면 옛 FontFace 를 지우고 새 설정으로 다시 등록한다.
const registeredFontFaces = new Map(); // font.id -> { key, face }
function registerCustomFonts(channel) {
  if (!channel || !Array.isArray(channel.fonts) || typeof FontFace === "undefined" || !document.fonts) return;
  for (const group of groupMemoFonts(channel.fonts).values()) {
    const grouped = group.items.length > 1;
    const familyName = memoFontFamilyName(group);
    for (const { font, weight, italic } of group.items) {
      const key = `${familyName}::${weight}::${italic}`;
      const prev = registeredFontFaces.get(font.id);
      if (prev && prev.key === key) continue; // 이미 같은 설정으로 등록됨
      if (prev?.face) { try { document.fonts.delete(prev.face); } catch { /* 아직 add 안 됐으면 무시 */ } }
      try {
        // 혼자 올라온 파일(그룹 없음)은 굵기를 고정하지 않고 넓은 범위로 등록한다 — 파일 하나에
        // 여러 굵기가 들어있는 가변 글꼴(예: Pretendard 가변 폰트)이면 마크다운 **굵게** 등에서
        // 실제 굵은 글립을 쓸 수 있게 되고, 고정폭 글꼴이면 범위 선언이 있어도 동작은 그대로다.
        const descriptors = grouped ? { weight: String(weight), style: italic ? "italic" : "normal" } : { weight: "1 1000" };
        const face = new FontFace(familyName, `url("${serverUrl}${font.url}")`, descriptors);
        registeredFontFaces.set(font.id, { key, face });
        face.load().then((loaded) => {
          document.fonts.add(loaded);
          // 지금 이 글꼴을 쓰는 메모가 열려 있으면 로드 완료 후 다시 렌더.
          const activeKey = grouped ? `custom-family:${group.slug}` : `custom:${font.id}`;
          for (const m of memoSessions()) if (m.font === activeKey) applyMemoFont(m.font, m);
        }).catch(() => {});
      } catch { /* 잘못된 폰트 URL 무시 */ }
    }
  }
}
function registerAllCustomFonts() {
  for (const ch of state.channels || []) registerCustomFonts(ch);
}

// 글꼴 <select> 옵션을 채운다(내장 글꼴 + 현재 채널 업로드 글꼴). 채널 글꼴이 바뀌면 다시 호출된다.
function populateMemoFonts() {
  const sel = dom.memoFontSelect;
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = "";
  for (const [key, f] of Object.entries(MEMO_FONTS)) {
    sel.append(new Option(f.label, key));
  }
  const fonts = memoChannelFonts();
  if (fonts.length) {
    const grp = document.createElement("optgroup");
    grp.label = "업로드 글꼴";
    for (const group of groupMemoFonts(fonts).values()) {
      if (group.items.length > 1) {
        grp.append(new Option(group.family, `custom-family:${group.slug}`));
      } else {
        const font = group.items[0].font;
        grp.append(new Option(font.name, `custom:${font.id}`));
      }
    }
    sel.append(grp);
  }
  if (keep && memoFontExists(keep)) sel.value = keep;
}

function clampMemoFont(px) {
  return Math.min(MEMO_FONT_MAX, Math.max(MEMO_FONT_MIN, Math.round(px)));
}

// 편집기·미리보기의 공유 글꼴을 바꾼다(공유 속성이므로 로컬 저장은 하지 않음).
function applyMemoFont(key, m = state.memo) {
  const stack = memoFontStack(key);
  const { base, weight } = parseMemoFontKey(key);
  if (m) {
    m.pane.preview.style.fontFamily = stack;
    m.pane.preview.style.fontWeight = weight || "";
    m.pane.controller?.setTypography({ fontFamily: stack, fontWeight: weight || "400", fontSize: memoFontSize });
  }
  if (m !== state.memo) return; // 툴바는 입력 중인 창의 글꼴만 보여준다
  if (dom.memoFontSelect && dom.memoFontSelect.value !== base) {
    dom.memoFontSelect.value = memoFontExists(base) ? base : MEMO_FONT_DEFAULT_KEY;
  }
  populateMemoFontWeight(key);
}

// 굵기 변형이 2개 이상인 업로드 패밀리일 때만 굵기 드롭다운을 보여준다.
function populateMemoFontWeight(key) {
  const sel = dom.memoFontWeightSelect;
  if (!sel) return;
  const { base, weight } = parseMemoFontKey(key);
  const slug = typeof base === "string" && base.startsWith("custom-family:") ? base.slice(14) : "";
  const group = slug ? groupMemoFonts(memoChannelFonts()).get(slug) : null;
  const items = (group?.items || []).slice().sort((a, b) => a.weight - b.weight);
  if (items.length < 2) {
    sel.hidden = true;
    sel.innerHTML = "";
    return;
  }
  sel.innerHTML = "";
  sel.append(new Option("기본 굵기", ""));
  for (const it of items) sel.append(new Option(it.label || MEMO_FONT_WEIGHT_LABELS[it.weight] || String(it.weight), String(it.weight)));
  sel.value = weight ? String(weight) : "";
  sel.hidden = false;
}

// 편집기에서 선택한 텍스트(없으면 자리표시자)를 색 마크업 {색:#hex}…{/색} 으로 감싼다.
// 마크업은 문서 텍스트에 그대로 들어가 OT 로 동기화되고, 미리보기에서 색으로 렌더된다.
function applyMemoColor(color) {
  const m = state.memo;
  if (!m || !m.writable || !m.pane.controller) return;
  const hex = /^#[0-9a-fA-F]{3,8}$/.test(String(color || "")) ? color : "#f0b232";
  m.pane.controller.wrapSelection(`{색:${hex}}`, "{/색}", "색 글자");
}

// 캡슐 자리만큼 메모 본문 위·아래 여백(CSS)이 바뀌면 CM6 가 다시 재지 않아 줄번호가 어긋난다 → 같은 크기로 다시 적용해 재게 한다.
function remeasureMemoEditors() {
  if (memoSessions().length) applyMemoFontSize(memoFontSize);
}

// 편집기·미리보기 글자 크기를 함께 조절한다(Ctrl/Cmd+휠).
function applyMemoFontSize(px) {
  memoFontSize = clampMemoFont(px);
  localStorage.setItem("accordMemoFontSize", String(memoFontSize));
  for (const pane of memoPanes) {
    pane.preview.style.fontSize = `${memoFontSize}px`;
    const key = pane.session?.font || MEMO_FONT_DEFAULT_KEY;
    const { weight } = parseMemoFontKey(key);
    pane.controller?.setTypography({ fontFamily: memoFontStack(key), fontWeight: weight || "400", fontSize: memoFontSize });
  }
}

// 설정 > 메모장 탭의 색 선택값을 편집기(CSS 변수)에 반영.
function applyMemoLiveColors() {
  for (const pane of memoPanes) pane.controller?.setPalette(memoLiveColors);
  if (dom.memoColorEm) dom.memoColorEm.value = memoLiveColors.em;
  if (dom.memoColorStrong) dom.memoColorStrong.value = memoLiveColors.strong;
  if (dom.memoColorStrongEm) dom.memoColorStrongEm.value = memoLiveColors.strongem;
  if (dom.memoColorMarker) dom.memoColorMarker.value = memoLiveColors.marker;
}

function bindMemoColorSettings() {
  const inputs = [
    [dom.memoColorEm, "em"],
    [dom.memoColorStrong, "strong"],
    [dom.memoColorStrongEm, "strongem"],
    [dom.memoColorMarker, "marker"],
  ];
  for (const [input, key] of inputs) {
    input?.addEventListener("input", () => {
      memoLiveColors = { ...memoLiveColors, [key]: input.value };
      localStorage.setItem("accordMemoLiveColors", JSON.stringify(memoLiveColors));
      for (const pane of memoPanes) pane.controller?.setPalette(memoLiveColors);
    });
  }
  dom.resetMemoColorsButton?.addEventListener("click", () => {
    memoLiveColors = { ...MEMO_LIVE_COLOR_DEFAULTS };
    localStorage.removeItem("accordMemoLiveColors");
    applyMemoLiveColors();
  });
}

// 메모방을 다시 열면 마지막으로 있던 커서 자리와 스크롤(휠) 위치를 그대로 되살린다(방별로 localStorage 보관).
function saveMemoPos(m) {
  const controller = m?.pane.controller;
  if (!controller) return;
  localStorage.setItem(`accordMemoPos:${m.roomId}`, JSON.stringify({
    anchor: controller.getSelection().anchor,
    scroll: controller.getScrollTop(),
  }));
}

function restoreMemoPos(m) {
  const controller = m.pane.controller;
  if (!controller) return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(`accordMemoPos:${m.roomId}`) || "null"); } catch {}
  if (!saved) return;
  controller.setSelection(Number(saved.anchor) || 0); // 문서 길이는 setSelection 이 알아서 자름
  controller.setScrollTop(Number(saved.scroll) || 0);
}

function memoPaneOf(roomId) {
  return memoPanes.find((pane) => pane.session?.roomId === roomId) || null;
}
function memoSessions() {
  return memoPanes.map((pane) => pane.session).filter(Boolean);
}

// 창에 떠 있던 메모를 내린다(서버에 보기 중단을 알리고 커서 자리를 저장).
function releaseMemoSession(pane) {
  const m = pane.session;
  if (!m) return;
  saveMemoPos(m);
  if (m.cursorTimer) clearTimeout(m.cursorTimer);
  sendSocket({ type: "memo:close", roomId: m.roomId });
  pane.session = null;
  if (state.memo === m) state.memo = null;
}

// 입력·툴바가 향할 창을 바꾸고, 머리글(제목·글꼴·보기 방식·상태)을 그 창 기준으로 맞춘다.
function setActiveMemoPane(pane) {
  activeMemoPane = pane;
  state.memo = pane.session;
  renderMemoPaneChrome();
  renderTopCrumb();
  scheduleMemoSide();
  const m = state.memo;
  if (!m) {
    setMemoStatus("왼쪽 방 목록이나 탭에서 메모를 고르세요", "muted");
    return;
  }
  populateMemoFonts();
  applyMemoFont(m.font);
  updateMemoFontManageButton();
  applyMemoView(m.view);
  setMemoStatus(m.statusText, m.statusTone);
}

function renderMemoPaneChrome() {
  const m = state.memo;
  if (dom.memoRoomName) dom.memoRoomName.textContent = m?.name || "메모장";
  markRoomNameClickable(dom.memoRoomName, m ? state.channels.find((c) => c.id === m.channelId) : null);
  const split = !memoPanes[1]?.root.hidden;
  dom.memoPanes?.classList.toggle("split", split);
  dom.memoSplitButton?.classList.toggle("active", split);
  dom.memoSplitButton?.setAttribute("aria-pressed", String(split));
  for (const pane of memoPanes) {
    pane.root.classList.toggle("active", split && pane === activeMemoPane);
    pane.name.textContent = pane.session?.name || "메모 선택";
    pane.body.hidden = !pane.session;
    pane.empty.hidden = Boolean(pane.session);
  }
  updateMemoToolsEnabled();
}

function openMemoSplit() {
  const right = memoPanes[1];
  if (!right) return;
  right.root.hidden = false;
  ensureMemoEditor(right);
  setActiveMemoPane(right);
}

function closeMemoSplit() {
  const [left, right] = memoPanes;
  releaseMemoSession(right);
  right.root.hidden = true;
  setActiveMemoPane(left);
}

function openMemoRoom(roomId, { background = false } = {}) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  rememberRecentMemo(roomId);
  if (!state.memoTabs.includes(roomId)) state.memoTabs.push(roomId);
  // 휠클릭으로 배경 탭만 열 때: 지금 보고 있는 메모가 있으면 전환하지 않고 탭 목록에만 추가.
  if (background && state.memo && state.memo.roomId !== roomId) {
    renderMemoTabs();
    return;
  }
  // 같은 메모를 두 창에 띄우지 않는다: 이미 떠 있으면 그 창으로 옮겨 간다.
  const shown = memoPaneOf(roomId);
  if (shown) {
    document.body.classList.add("memo-open");
    setActiveMemoPane(shown);
    if (!isMobileWeb()) shown.controller?.focus(); // 폰·태블릿은 보려고 누른 것뿐인데 키보드가 올라오지 않게
    renderMemoTabs();
    return;
  }
  const pane = activeMemoPane;
  // 폰 좁은 화면은 저장된 보기가 없으면 '라이브'로(나란히는 키보드가 올라오면 편집 칸이 너무 작다).
  const view = pane.session?.view || (!localStorage.getItem("accordMemoView") && isMobileWeb() && isNarrowLayout() ? "live" : memoViewPref);
  releaseMemoSession(pane);
  const m = {
    roomId,
    pane,
    channelId: found.channel.id,
    name: found.room.name,
    view,
    doc: "",
    font: MEMO_FONT_DEFAULT_KEY, // 공유 글꼴(memo:state 로 갱신됨)
    serverRev: 0,
    inflight: null, // 서버에 보내고 ack 대기 중인 op
    buffer: [], // inflight 이후 로컬 편집 op들
    cursors: new Map(), // clientId -> { userId, name, pos, sel, color }
    cursorSentAt: 0,
    cursorTimer: null,
    lastCursor: "",
    folds: new Set(), // 미리보기에서 접어둔 목록 항목(문서 순서 기준 인덱스)
    writable: canWriteRoom(found.channel, found.room),
  };
  pane.session = m;
  state.memo = m;
  document.body.classList.add("memo-open");
  pane.controller?.reset("");
  pane.controller?.setReadOnly(true);
  pane.preview.innerHTML = "";
  applyMemoFontSize(memoFontSize); // 저장된 글자 크기 반영
  clearMemoCursors(m);
  setActiveMemoPane(pane);
  setMemoStatus("불러오는 중…", "muted");
  sendSocket({ type: "memo:open", roomId });
  renderMemoTabs();
  renderRooms();
}

function closeMemoView() {
  state.homeStaleAt = Date.now(); // 방금까지 고친 메모라 홈 미리보기를 다시 받아야 한다
  if (!memoPanes.some((pane) => pane.session)) return;
  for (const m of memoSessions()) {
    clearMemoCursors(m);
    releaseMemoSession(m.pane);
  }
  state.memoTabs = [];
  memoPanes[1].root.hidden = true;
  activeMemoPane = memoPanes[0];
  renderMemoPaneChrome();
  closeFontManager();
  document.body.classList.remove("memo-open", "chat-side");
  exitFocusMode();
  renderMemoTabs();
  renderRooms();
  renderMemoSide();
}

// 탭 하나만 닫는다. 창에 떠 있던 탭이면 그 창은 옆 탭으로 넘어가고, 넘어갈 탭이 없으면 창을 줄이거나 패널을 닫는다.
function closeMemoTab(roomId) {
  const idx = state.memoTabs.indexOf(roomId);
  if (idx === -1) return;
  state.memoTabs.splice(idx, 1);
  const pane = memoPaneOf(roomId);
  if (!pane) { renderMemoTabs(); return; }
  const next = [state.memoTabs[idx], state.memoTabs[idx - 1], ...state.memoTabs].find((id) => id && !memoPaneOf(id));
  const other = memoPanes.find((p) => p !== pane && p.session);
  setActiveMemoPane(pane);
  if (next) openMemoRoom(next);
  else if (pane.index === 1) closeMemoSplit();
  else if (other) {
    // 왼쪽 창이 비면 오른쪽 메모를 왼쪽으로 옮겨 분할을 푼다.
    const moved = other.session.roomId;
    closeMemoSplit();
    openMemoRoom(moved);
  } else closeMemoView();
  renderMemoTabs();
  renderRooms();
}

function cycleMemoTab(direction) {
  if (!state.memo || state.memoTabs.length < 2) return;
  const idx = state.memoTabs.indexOf(state.memo.roomId);
  if (idx === -1) return;
  const next = (idx + direction + state.memoTabs.length) % state.memoTabs.length;
  openMemoRoom(state.memoTabs[next]);
}

function renderMemoTabs() {
  const bar = dom.memoTabs;
  if (!bar) return;
  bar.innerHTML = "";
  bar.hidden = state.memoTabs.length < 2;
  for (const roomId of state.memoTabs) {
    const found = findRoomInChannels(roomId);
    const tab = document.createElement("div");
    tab.className = `memo-tab${memoPaneOf(roomId) ? " active" : ""}`;
    tab.dataset.memoTabRoom = roomId;
    tab.setAttribute("role", "tab");
    tab.append(el("span", "memo-tab-name", found?.room.name || "(삭제된 방)"));
    const close = document.createElement("button");
    close.type = "button";
    close.className = "memo-tab-close";
    close.title = "탭 닫기";
    close.setAttribute("aria-label", "탭 닫기");
    close.textContent = "×";
    close.dataset.memoTabClose = roomId;
    tab.append(close);
    bar.append(tab);
  }
}

// 채널 목록 갱신 후, 보고 있던 메모방이 사라졌거나 이름이 바뀌었는지 확인.
function verifyActiveMemo() {
  const isMemoRoom = (roomId) => findRoomInChannels(roomId)?.room.type === "memo";
  for (const m of memoSessions()) {
    if (!isMemoRoom(m.roomId)) closeMemoTab(m.roomId);
  }
  if (!memoSessions().length) return;
  // 다른 탭으로 열어둔 방이 그 사이 삭제됐으면 탭 목록에서도 뗀다.
  const before = state.memoTabs.length;
  state.memoTabs = state.memoTabs.filter(isMemoRoom);
  if (state.memoTabs.length !== before) renderMemoTabs();
  for (const m of memoSessions()) {
    const found = findRoomInChannels(m.roomId);
    m.name = found.room.name;
    m.channelId = found.channel.id;
    m.writable = canWriteRoom(found.channel, found.room);
    m.pane.controller?.setReadOnly(!m.writable);
  }
  renderMemoPaneChrome();
}

function handleMemoState(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  m.doc = message.text || "";
  m.serverRev = message.rev || 0;
  m.inflight = null;
  m.buffer = [];
  m.font = acceptMemoFont(message.font);
  m.pane.controller?.reset(m.doc);
  restoreMemoPos(m);
  m.pane.controller?.setReadOnly(!m.writable);
  applyMemoFont(m.font, m);
  updateMemoToolsEnabled();
  renderMemoPreview(m);
  m.cursors.clear();
  for (const cur of message.cursors || []) setMemoCursor(m, cur);
  renderMemoCursors(m);
  if (!m.writable) setMemoStatus("읽기 전용 — 대표자만 편집", "muted", m);
  else setMemoStatus(m.doc ? "실시간 편집 중" : "빈 메모 — 함께 편집됩니다", "muted", m);
}

// 다른 참가자가 글꼴을 바꾸면 반영한다.
function handleMemoFont(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  m.font = acceptMemoFont(message.font);
  applyMemoFont(m.font, m);
}

// 글꼴/색 도구는 편집 권한이 있을 때만 활성화(읽기 전용이면 잠금).
function updateMemoToolsEnabled() {
  const on = Boolean(state.memo?.writable);
  if (dom.memoFontSelect) dom.memoFontSelect.disabled = !on;
  if (dom.memoFontWeightSelect) dom.memoFontWeightSelect.disabled = !on;
  document.querySelectorAll("#memoPanel [data-memo-color], #memoColorPick").forEach((el) => { el.disabled = !on; });
  const tools = document.querySelector(".memo-tools");
  if (tools) tools.classList.toggle("disabled", !on);
}

// ===== 메모장 공유 글꼴 관리 =====
// 채널 데이터가 갱신될 때마다 글꼴 선택/관리버튼/열려있는 관리창을 최신 채널 글꼴로 맞춘다.
function syncMemoFontUi() {
  if (!memoSessions().length) return;
  populateMemoFonts();
  for (const m of memoSessions()) applyMemoFont(m.font, m);
  updateMemoFontManageButton();
  if (fontManagerEl) renderFontManagerList();
}
function memoChannel() {
  const channelId = (state.memo || memoSessions()[0])?.channelId;
  return state.channels.find((c) => c.id === channelId) || null;
}
function updateMemoFontManageButton() {
  const btn = dom.memoFontManageButton;
  if (!btn) return;
  const ch = memoChannel();
  btn.hidden = !(ch && canManageFont(ch));
}

let fontManagerEl = null;
function closeFontManager() {
  if (fontManagerEl) { fontManagerEl.remove(); fontManagerEl = null; }
  document.removeEventListener("keydown", onFontManagerKey, true);
}
function onFontManagerKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeFontManager(); } }
function openFontManager() {
  const ch = memoChannel();
  if (!ch || !canManageFont(ch)) return;
  closeFontManager();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop font-manager-backdrop";
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeFontManager(); });
  const panel = document.createElement("div");
  panel.className = "modal font-manager";
  panel.innerHTML = `
    <header class="modal-head">
      <h2>공유 글꼴 관리</h2>
      <button class="ghost small" data-font-close="1" type="button">닫기</button>
    </header>
    <div class="modal-body">
      <p class="modal-hint">파일을 올린 뒤 <b>같은 글꼴끼리 이름을 똑같이</b> 맞추면 한 글꼴로 묶이고, 파일마다 <b>굵기</b>를 직접 적어(가늘게·중간·굵게 등) 구분해요. 자동 인식이 안 되는 글꼴도 이렇게 손수 세팅할 수 있어요. 파일 행을 <b>다른 카드로 끌어다 놓으면</b> 그 글꼴로 옮겨 붙어요. 창으로 파일을 끌어다 놓아도 올라가요. (ttf·otf·woff·woff2)</p>
      <div class="font-list" data-font-list></div>
      <div class="font-manager-foot">
        <button class="primary small" data-font-upload="1" type="button">＋ 글꼴 올리기</button>
      </div>
      <p class="font-manager-msg" data-font-msg aria-live="polite"></p>
      <div class="font-drop-hint" data-font-drop-hint>글꼴 파일을 놓으세요</div>
    </div>`;
  backdrop.append(panel);
  document.body.append(backdrop);
  fontManagerEl = backdrop;
  panel.querySelector("[data-font-close]").addEventListener("click", closeFontManager);
  panel.querySelector("[data-font-upload]").addEventListener("click", startFontUpload);
  panel.querySelector("[data-font-list]").addEventListener("click", (e) => {
    const del = e.target?.closest?.("[data-font-del]");
    if (del) deleteFont(del.dataset.fontDel);
  });
  bindFontDropZone(panel);
  document.addEventListener("keydown", onFontManagerKey, true);
  renderFontManagerList();
}

// 글꼴 파일을 창으로 끌어다 놓으면 바로 업로드한다(파일 선택 버튼과 동일 경로).
function bindFontDropZone(panel) {
  let depth = 0;
  const setActive = (on) => panel.classList.toggle("font-dragging", on);
  panel.addEventListener("dragenter", (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    depth++;
    setActive(true);
  });
  panel.addEventListener("dragover", (e) => {
    if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  panel.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) setActive(false);
  });
  panel.addEventListener("drop", async (e) => {
    e.preventDefault();
    depth = 0;
    setActive(false);
    const files = [...(e.dataTransfer?.files || [])];
    const fonts = files.filter((f) => /\.(ttf|otf|woff|woff2)$/i.test(f.name));
    if (!fonts.length) {
      setFontManagerMsg("ttf·otf·woff·woff2 글꼴 파일만 올릴 수 있습니다.");
      return;
    }
    for (const file of fonts) await uploadFont(file); // 여러 개면 순서대로 올린다.
  });
}
function setFontManagerMsg(text, ok = false) {
  const el = fontManagerEl?.querySelector("[data-font-msg]");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("ok", Boolean(ok));
}
// 글꼴을 family(글꼴 이름) 카드로 묶어 보여준다. 카드 제목(글꼴 이름)을 고치면 그 카드의 파일 전부가
// 같은 글꼴로 묶이고, 파일마다 오른쪽 굵기칸에 "가늘게/중간/굵게" 처럼 직접 적어 구분한다.
function renderFontManagerList() {
  const list = fontManagerEl?.querySelector("[data-font-list]");
  if (!list) return;
  // 서버 반영(브로드캐스트)으로 재렌더될 때 내가 지금 다른 칸을 입력 중이면 그 칸이 날아가지 않게 미룬다.
  // (편집 확정=blur 시점엔 focus 가 빠져 있어 정상 재렌더된다)
  if (fontManagerEl.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  const ch = memoChannel();
  const fonts = Array.isArray(ch?.fonts) ? ch.fonts : [];
  list.innerHTML = "";
  if (!fonts.length) {
    list.append(el("p", "font-empty", "아직 올린 글꼴이 없어요. 파일을 올린 뒤, 같은 글꼴끼리 이름을 맞추고 굵기를 적어 주세요."));
    return;
  }
  for (const group of groupMemoFonts(fonts).values()) {
    const grouped = group.items.length > 1;
    const familyName = memoFontFamilyName(group);
    const cssFamily = `"${familyName}", ${MEMO_FONTS.default.stack}`;

    const card = document.createElement("div");
    card.className = "font-group";
    card.dataset.fontFamily = group.family;

    const head = document.createElement("div");
    head.className = "font-group-head";
    const famInput = document.createElement("input");
    famInput.type = "text";
    famInput.className = "font-group-name";
    famInput.value = group.family;
    famInput.maxLength = 40;
    famInput.placeholder = "글꼴 이름";
    famInput.title = "이 이름이 같은 파일끼리 한 글꼴로 묶여요 (예: SB어그로)";
    bindFontFamilyInput(famInput, group);
    head.append(famInput, el("span", "font-group-count", `${group.items.length}개`));
    card.append(head);

    for (const item of group.items) {
      const font = item.font;
      const row = document.createElement("div");
      row.className = "font-row";
      row.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.target.closest("input, button")) return;
        if (e.pointerType === "touch" && !e.target.closest(".font-row-sample")) return; // 손가락은 견본 글자를 잡고 끈다(나머지는 목록 스크롤)
        startFontRowDrag(e, font.id);
      });

      const info = document.createElement("div");
      info.className = "font-row-info";
      info.append(el("span", "font-row-file", font.name));
      const wInput = document.createElement("input");
      wInput.type = "text";
      wInput.className = "font-row-weight";
      wInput.value = String(font.weightText || "").trim();
      wInput.placeholder = item.label; // 자동 인식된 굵기를 흐리게 미리 보여줌
      wInput.maxLength = 20;
      wInput.title = "굵기 이름 (예: 가늘게·중간·굵게·Bold·700). 비우면 파일 이름에서 자동 인식해요";
      bindFontWeightInput(wInput, font);
      info.append(el("span", "font-row-weight-label", "굵기"), wInput);

      const sample = el("span", "font-row-sample", "가나다 AaBb 굵게");
      sample.style.fontFamily = cssFamily;
      if (grouped) sample.style.fontWeight = String(item.weight);

      const del = document.createElement("button");
      del.type = "button";
      del.className = "font-row-del";
      del.textContent = "삭제";
      del.dataset.fontDel = font.id;

      row.append(info, sample, del);
      card.append(row);
    }
    list.append(card);
  }
}
// 파일 행을 다른 카드로 끌어다 놓으면 그 카드의 family로 옮겨 붙여(흩어진 굵기 파일들을 한 글꼴로 합침).
// 네이티브 HTML5 드래그(dragstart)는 이 프로젝트에서 방목록 드래그 때 문제가 있어 포인터 이벤트로 바꾼 전례가 있어(room-tree),
// 여기도 같은 방식(pointerdown/pointermove/pointerup)으로 맞춘다.
let fontRowDrag = null;
function startFontRowDrag(startEvent, fontId) {
  startEvent.preventDefault();
  fontRowDrag = { fontId };
  document.body.classList.add("font-row-dragging");
  window.addEventListener("pointermove", onFontRowDragMove);
  window.addEventListener("pointerup", onFontRowDragEnd, { once: true });
  window.addEventListener("pointercancel", cancelFontRowDrag, { once: true });
}
// 터치 스크롤 등으로 취소되면 옮기지 않고 정리만 한다(남아 있으면 다음 탭이 엉뚱한 카드로 옮겨 버린다).
function cancelFontRowDrag() {
  fontRowDrag = null;
  onFontRowDragEnd();
}
function fontGroupCardAt(e) {
  return document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".font-group") || null;
}
function clearFontDropTargets() {
  fontManagerEl?.querySelectorAll(".font-group.font-group-drop-target")
    .forEach((c) => c.classList.remove("font-group-drop-target"));
}
function onFontRowDragMove(e) {
  if (!fontRowDrag) return;
  clearFontDropTargets();
  fontGroupCardAt(e)?.classList.add("font-group-drop-target");
}
function onFontRowDragEnd(e) {
  window.removeEventListener("pointermove", onFontRowDragMove);
  window.removeEventListener("pointerup", onFontRowDragEnd);
  window.removeEventListener("pointercancel", cancelFontRowDrag);
  document.body.classList.remove("font-row-dragging");
  clearFontDropTargets();
  const drag = fontRowDrag;
  fontRowDrag = null;
  if (!drag) return;
  const card = fontGroupCardAt(e);
  const ch = memoChannel();
  if (!card || !ch) return;
  const targetFamily = card.dataset.fontFamily || "";
  const font = ch.fonts?.find((f) => f.id === drag.fontId);
  if (!font || resolveFontMeta(font).family === targetFamily) return; // 이미 이 카드에 있음
  sendSocket({ type: "channel:set-font-meta", channelId: ch.id, fontId: drag.fontId, family: targetFamily });
}
// 카드 제목(글꼴 이름) 편집: 확정하면 카드 안 모든 파일의 family 를 그 이름으로 설정해 하나로 묶는다.
function bindFontFamilyInput(input, group) {
  const commit = () => {
    const ch = memoChannel();
    const v = input.value.trim().slice(0, 40);
    if (!ch || v === group.family) return;
    if (!v) { input.value = group.family; return; }
    for (const { font } of group.items) {
      sendSocket({ type: "channel:set-font-meta", channelId: ch.id, fontId: font.id, family: v });
    }
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    else if (e.key === "Escape") { e.preventDefault(); input.value = group.family; input.blur(); }
  });
}
// 파일별 굵기 편집: 확정하면 그 파일의 굵기 문자열을 저장한다(비우면 자동 인식으로 되돌림).
function bindFontWeightInput(input, font) {
  const orig = String(font.weightText || "").trim();
  const commit = () => {
    const ch = memoChannel();
    const v = input.value.trim().slice(0, 20);
    if (!ch || v === orig) return;
    sendSocket({ type: "channel:set-font-meta", channelId: ch.id, fontId: font.id, weightText: v });
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    else if (e.key === "Escape") { e.preventDefault(); input.value = orig; input.blur(); }
  });
}
function startFontUpload() {
  const input = document.createElement("input");
  input.type = "file";
  // 안드로이드 앱 파일 선택기는 확장자를 MIME 으로 못 알아들어 글꼴이 회색으로 막힌다 → 전체 허용(uploadFont 가 확장자 검사)
  input.accept = isAndroidApp() ? "" : ".ttf,.otf,.woff,.woff2,font/*";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) uploadFont(file);
  });
  input.click();
}
async function uploadFont(file) {
  const ch = memoChannel();
  if (!ch) return;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!["ttf", "otf", "woff", "woff2"].includes(ext)) {
    setFontManagerMsg("ttf·otf·woff·woff2 파일만 올릴 수 있습니다.");
    return;
  }
  const name = file.name.replace(/\.[^.]+$/, "").replace(/\s+/g, " ").trim().slice(0, 40) || "글꼴";
  setFontManagerMsg("글꼴 올리는 중…", true);
  try {
    const result = await uploadChatFile(file);
    sendSocket({ type: "channel:add-font", channelId: ch.id, name, url: result.url });
    setFontManagerMsg("올렸습니다. 목록에 곧 표시됩니다.", true);
  } catch (error) {
    setFontManagerMsg(error.message || "글꼴 업로드에 실패했습니다.");
  }
}
function deleteFont(fontId) {
  const ch = memoChannel();
  if (!ch) return;
  if (!window.confirm("이 글꼴을 삭제할까요? 이 글꼴을 쓰던 메모는 기본 글꼴로 바뀝니다.")) return;
  sendSocket({ type: "channel:remove-font", channelId: ch.id, fontId });
}

// CodeMirror 로컬 변경을 기존 OT op으로 바꿔 서버에 보낸다.
function pushMemoDoc(m, newDoc, changes) {
  const OT = window.OTText;
  let op = OT.fromChanges(changes);
  // 안전장치: 문서 좌표가 어긋나 있으면 글자를 잃지 않도록 전체 비교로 되돌아간다.
  if (OT.apply(m.doc, op) !== newDoc) op = OT.fromDiff(m.doc, newDoc);
  if (!op.length) return;
  m.doc = newDoc;
  // 내 편집으로 문서가 밀린 만큼 원격 커서도 함께 이동시켜 제자리에 고정한다.
  // (안 하면 내가 앞에 글자를 넣어도 상대 커서가 옛 위치에 묶여 뒤로 밀려 보임)
  for (const cur of m.cursors.values()) {
    cur.pos = OT.transformCursor(cur.pos, op, "left");
    cur.sel = OT.transformCursor(cur.sel, op, "left");
  }
  if (m.inflight === null) {
    m.inflight = op;
    sendSocket({ type: "memo:op", roomId: m.roomId, rev: m.serverRev, ops: op });
  } else {
    m.buffer.push(op);
  }
}

function onMemoInput(m, newDoc, changes) {
  pushMemoDoc(m, newDoc, changes);
  renderMemoPreview(m);
  sendMemoCursor(m);
}

function handleMemoOp(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  const OT = window.OTText;
  const controller = m.pane.controller;
  m.serverRev = message.rev;
  if (message.by === state.clientId) {
    // 내 op의 ack → 버퍼에 쌓인 다음 op를 보낸다.
    if (m.buffer.length) {
      m.inflight = m.buffer.shift();
      sendSocket({ type: "memo:op", roomId: m.roomId, rev: m.serverRev, ops: m.inflight });
    } else {
      m.inflight = null;
      sendMemoCursor(m); // 글자가 다 도착했으니 미뤄 둔 커서를 보낸다
    }
    return;
  }
  // 원격 op → 내 미확정 op들을 지나 문서에 적용.
  let r = message.ops;
  if (m.inflight) {
    const ni = OT.transform(m.inflight, r, "right");
    r = OT.transform(r, m.inflight, "left");
    m.inflight = ni;
  }
  const nb = [];
  for (const b of m.buffer) {
    const b2 = OT.transform(b, r, "right");
    r = OT.transform(r, b, "left");
    nb.push(b2);
  }
  m.buffer = nb;

  // 다른 사람이 내 커서 자리에 쓴 글자는 내 커서를 밀지 않는다("left"). 그래서 상대가 같은 자리에서
  // 엔터를 쳐도 내 커서는 제자리에 남는다.
  const selection = controller?.getSelection() || { anchor: 0, head: 0 };
  const nextSelection = {
    anchor: OT.transformCursor(selection.anchor, r, "left"),
    head: OT.transformCursor(selection.head, r, "left"),
  };
  m.doc = OT.apply(m.doc, r);
  controller?.applyOperations(r, nextSelection);
  // 원격 커서들도 이번 op만큼 이동.
  // 작성자 본인 커서는 삽입 위치에서 함께 앞으로 밀려야 하므로 side "right"
  // (side "left"면 삽입 텍스트만 앞으로 나가고 커서가 제자리에 묶여 뒤로 밀리는 것처럼 보임).
  for (const cur of m.cursors.values()) {
    const side = cur.clientId === message.by ? "right" : "left";
    cur.pos = OT.transformCursor(cur.pos, r, side);
    cur.sel = OT.transformCursor(cur.sel, r, side);
  }
  renderMemoPreview(m);
  renderMemoCursors(m);
}

function handleMemoCursor(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  setMemoCursor(m, message);
  renderMemoCursors(m);
}

function handleMemoCursorLeave(message) {
  const m = memoPaneOf(message.roomId)?.session;
  if (!m) return;
  m.cursors.delete(message.clientId);
  renderMemoCursors(m);
}

// 서버가 보내 준 커서는 서버 문서 기준이라, 서버가 아직 못 받은 내 미확정 op(inflight+buffer)만큼
// 앞으로 당겨 내 로컬 문서 좌표계로 옮긴다. 안 하면 내가 편집 중일 때 상대 커서가 옛 위치로 튄다.
function memoLocalizeCursorPos(m, pos) {
  const OT = window.OTText;
  let p = pos | 0;
  if (m.inflight) p = OT.transformCursor(p, m.inflight, "left");
  for (const b of m.buffer) p = OT.transformCursor(p, b, "left");
  return p;
}

function setMemoCursor(m, cur) {
  if (!cur.clientId) return;
  const existing = m.cursors.get(cur.clientId);
  const color = existing?.color || MEMO_CURSOR_COLORS[m.cursors.size % MEMO_CURSOR_COLORS.length];
  m.cursors.set(cur.clientId, {
    clientId: cur.clientId,
    userId: cur.userId,
    name: cur.name || "익명",
    pos: memoLocalizeCursorPos(m, cur.pos),
    sel: memoLocalizeCursorPos(m, cur.sel ?? cur.pos),
    color,
  });
}

function clearMemoCursors(m) {
  m.cursors.clear();
  m.pane.controller?.setRemoteCursors([]);
}

function sendMemoCursor(m) {
  const controller = m.pane.controller;
  // 서버에 아직 안 간 내 글자가 있으면 미룬다. 커서가 글자보다 먼저 도착하면 상대가 그 글자만큼 두 번
  // 밀어 실제 입력 위치와 다른 곳에 내 커서를 보게 된다. 마지막 ack 때 handleMemoOp 이 다시 부른다.
  if (m.pane.session !== m || !controller || m.inflight !== null || m.buffer.length) return;
  const selection = controller.getSelection();
  const now = Date.now();
  const key = `${selection.anchor}:${selection.head}`;
  if (key === m.lastCursor) return;
  const elapsed = now - m.cursorSentAt;
  if (elapsed < MEMO_CURSOR_THROTTLE) {
    if (m.cursorTimer) clearTimeout(m.cursorTimer);
    m.cursorTimer = setTimeout(() => {
      m.cursorTimer = null;
      sendMemoCursor(m);
    }, MEMO_CURSOR_THROTTLE - elapsed);
    return;
  }
  if (m.cursorTimer) { clearTimeout(m.cursorTimer); m.cursorTimer = null; }
  m.cursorSentAt = now;
  m.lastCursor = key;
  sendSocket({ type: "memo:cursor", roomId: m.roomId, rev: m.serverRev, pos: selection.anchor, sel: selection.head });
}

function renderMemoCursors(m) {
  m.pane.controller?.setRemoteCursors([...m.cursors.values()]);
}

function renderMemoPreview(m = state.memo) {
  if (!m) return;
  if (m === state.memo) scheduleMemoSide();
  m.pane.preview.innerHTML = renderMarkdown(m.pane.controller?.getText() || "", m.folds);
  hydrateLinkImagePreviews(m.pane.preview);
}

// 미리보기의 체크박스를 눌렀을 때 원문에서 해당 항목을 찾아 [ ]↔[x] 로 토글한다.
// index 는 문서 순서상 몇 번째 체크박스인지(코드펜스 안쪽은 세지 않음).
function toggleMemoCheckbox(index) {
  const m = state.memo;
  const controller = m?.pane.controller;
  if (!m || !m.writable || !controller) return;
  const lines = controller.getText().split("\n");
  let fenced = false;
  let count = -1;
  let offset = 0;
  let markAt = -1;
  let nextMark = " ";
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) { fenced = !fenced; offset += lines[i].length + 1; continue; }
    if (fenced) { offset += lines[i].length + 1; continue; }
    const cb = lines[i].match(/^([ \t]*)([-*+])([ \t]+)\[([ xX])\]((?:[ \t][\s\S]*)?)$/);
    if (!cb) { offset += lines[i].length + 1; continue; }
    count++;
    if (count !== index) { offset += lines[i].length + 1; continue; }
    markAt = offset + cb[1].length + cb[2].length + cb[3].length + 1;
    nextMark = cb[4].toLowerCase() === "x" ? " " : "x";
    break;
  }
  if (markAt < 0) return;
  const previewScroll = m.pane.preview.scrollTop;
  controller.replaceRange(markAt, markAt + 1, nextMark);
  m.pane.preview.scrollTop = previewScroll;
}

// 접기/펼치기: 문서 변경이 아니라 미리보기 표시 상태만 바꾼다(m.folds 에 인덱스 저장).
function toggleMemoFold(id) {
  const m = state.memo;
  if (!m) return;
  if (!m.folds) m.folds = new Set();
  if (m.folds.has(id)) m.folds.delete(id);
  else m.folds.add(id);
  const scroll = m.pane.preview.scrollTop;
  renderMemoPreview();
  m.pane.preview.scrollTop = scroll;
}

// 창마다 상태 문구를 기억해 두고, 머리글에는 입력 중인 창의 문구만 보여준다.
function setMemoStatus(text, tone, m = state.memo) {
  if (m) { m.statusText = text; m.statusTone = tone; }
  if (m !== state.memo || !dom.memoStatus) return;
  dom.memoStatus.textContent = text || "";
  dom.memoStatus.className = "memo-status" + (tone ? ` ${tone}` : "");
}

function applyMemoView(view) {
  const v = MEMO_VIEWS.includes(view) ? view : "split";
  const m = state.memo;
  if (m) m.view = v;
  if (memoViewPref !== v) { memoViewPref = v; localStorage.setItem("accordMemoView", v); }
  dom.memoViewSplit?.classList.toggle("active", v === "split");
  dom.memoViewEdit?.classList.toggle("active", v === "edit");
  dom.memoViewPreview?.classList.toggle("active", v === "preview");
  dom.memoViewLive?.classList.toggle("active", v === "live");
  updateMemoToolsEnabled();
  if (!m) return;
  m.pane.body.className = `memo-body view-${v}`;
  m.pane.controller?.setMode(v === "live" ? "live" : "source");
  if (v !== "edit") renderMemoPreview(m);
  renderMemoCursors(m);
}

function ensureMemoEditor(pane) {
  if (pane.controller || !window.AccordMemoEditor) return;
  pane.controller = window.AccordMemoEditor.create({
    parent: pane.editorHost,
    onChange: (newDoc, changes) => { if (pane.session) onMemoInput(pane.session, newDoc, changes); },
    onSelectionChange: () => { if (pane.session) sendMemoCursor(pane.session); },
    onOpenLink: (href) => window.open(href, "_blank", "noopener"),
  });
  pane.controller.setPalette(memoLiveColors);
  applyMemoAutocompletePref();
}

// 메모장 탭 자동완성 켬/꺼짐(설정 > 메모). 기본은 켬.
function applyMemoAutocompletePref() {
  const enabled = localStorage.getItem("accordMemoAutocomplete") !== "0";
  window.AccordMemoEditor?.setAutocomplete?.(enabled);
  if (dom.memoAutocompleteToggle) dom.memoAutocompleteToggle.checked = enabled;
}

function bindMemoEvents() {
  memoPanes = [...document.querySelectorAll(".memo-pane")].map((root, index) => ({
    index,
    root,
    name: root.querySelector(".memo-pane-name"),
    body: root.querySelector(".memo-body"),
    editorHost: root.querySelector(".memo-editor"),
    preview: root.querySelector(".memo-preview"),
    empty: root.querySelector(".memo-pane-empty"),
    controller: null,
    session: null,
  }));
  activeMemoPane = memoPanes[0];
  ensureMemoEditor(memoPanes[0]);
  bindMemoColorSettings();
  applyMemoLiveColors();
  dom.memoAutocompleteToggle?.addEventListener("change", () => {
    localStorage.setItem("accordMemoAutocomplete", dom.memoAutocompleteToggle.checked ? "1" : "0");
    applyMemoAutocompletePref();
  });
  dom.memoViewSplit?.addEventListener("click", () => applyMemoView("split"));
  dom.memoViewEdit?.addEventListener("click", () => applyMemoView("edit"));
  dom.memoViewPreview?.addEventListener("click", () => applyMemoView("preview"));
  dom.memoViewLive?.addEventListener("click", () => applyMemoView("live"));
  // 글꼴 드롭다운 변경 시 모두에게 공유. (옵션 채우기는 openMemoRoom 에서 지연 — MEMO_FONTS TDZ 회피)
  dom.memoFontSelect?.addEventListener("change", () => {
    const m = state.memo;
    if (!m || !m.writable) return;
    // 패밀리를 바꾸면 굵기 선택은 초기화(기본 굵기)한다.
    const key = memoFontExists(dom.memoFontSelect.value) ? dom.memoFontSelect.value : MEMO_FONT_DEFAULT_KEY;
    m.font = key;
    applyMemoFont(key);
    sendSocket({ type: "memo:font", roomId: m.roomId, font: key });
  });
  dom.memoFontWeightSelect?.addEventListener("change", () => {
    const m = state.memo;
    if (!m || !m.writable) return;
    const base = dom.memoFontSelect.value;
    const w = dom.memoFontWeightSelect.value;
    const key = memoFontExists(base) ? (w ? `${base}@${w}` : base) : MEMO_FONT_DEFAULT_KEY;
    m.font = key;
    applyMemoFont(key);
    sendSocket({ type: "memo:font", roomId: m.roomId, font: key });
  });
  dom.memoFontManageButton?.addEventListener("click", openFontManager);
  // 색 버튼: 선택한 텍스트를 {색:#hex}…{/색} 로 감싼다.
  dom.memoPanel?.querySelectorAll("[data-memo-color]").forEach((btn) => {
    btn.addEventListener("click", () => applyMemoColor(btn.dataset.memoColor));
  });
  dom.memoColorPick?.addEventListener("change", () => applyMemoColor(dom.memoColorPick.value));
  // 터치 전용 실행취소·글자 크기 버튼(Ctrl+Z·Ctrl+휠을 못 쓰는 폰·태블릿). pointerdown 을 막아 편집기 포커스(키보드)를 유지한다.
  const memoTouchActions = {
    memoUndo: () => state.memo?.pane.controller?.undo(),
    memoRedo: () => state.memo?.pane.controller?.redo(),
    memoFontDown: () => applyMemoFontSize(memoFontSize - 1),
    memoFontUp: () => applyMemoFontSize(memoFontSize + 1),
  };
  for (const [id, run] of Object.entries(memoTouchActions)) {
    const btn = document.querySelector(`#${id}`);
    btn?.addEventListener("pointerdown", (e) => e.preventDefault());
    btn?.addEventListener("click", run);
  }
  // 미리보기 체크박스·접기 버튼 클릭 처리.
  const handleMemoRenderedClick = (event) => {
    const check = event.target?.closest?.("input.md-check");
    if (check) {
      event.preventDefault(); // 실제 체크 상태는 문서 재렌더로만 반영(원문이 곧 진실)
      const idx = Number(check.dataset.cb);
      if (Number.isInteger(idx)) toggleMemoCheckbox(idx);
      return true;
    }
    const fold = event.target?.closest?.(".md-fold");
    if (fold) {
      const id = Number(fold.dataset.fold);
      if (Number.isInteger(id)) toggleMemoFold(id);
      return true;
    }
    return false;
  };
  const handleMemoRenderedFoldKey = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const fold = event.target?.closest?.(".md-fold");
    if (!fold) return;
    event.preventDefault();
    const id = Number(fold.dataset.fold);
    if (Number.isInteger(id)) toggleMemoFold(id);
  };
  for (const pane of memoPanes) {
    // 눌린 창을 먼저 활성화해야 체크박스·색 도구가 그 창의 메모에 적용된다.
    const activate = () => { if (activeMemoPane !== pane) setActiveMemoPane(pane); };
    pane.root.addEventListener("pointerdown", activate, true);
    pane.root.addEventListener("focusin", activate);
    pane.preview.addEventListener("click", handleMemoRenderedClick);
    pane.preview.addEventListener("keydown", handleMemoRenderedFoldKey);
    // Ctrl(⌘)+휠 로 글자 크기 조절 — 편집기/미리보기 어느 쪽 위에서든 동작.
    pane.body.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      applyMemoFontSize(memoFontSize + (event.deltaY < 0 ? 1 : -1));
    }, { passive: false });
  }
  const toggleMemoSplit = () => {
    if (memoPanes[1].root.hidden) openMemoSplit();
    else closeMemoSplit();
    renderMemoTabs();
    renderRooms();
  };
  dom.memoSplitButton?.addEventListener("click", toggleMemoSplit);
  dom.memoSplitClose?.addEventListener("click", toggleMemoSplit);
  // 탭 클릭 = 전환, × = 닫기, 휠클릭 = 닫기(브라우저 탭과 동일한 관례).
  dom.memoTabs?.addEventListener("click", (event) => {
    const close = event.target?.closest?.("[data-memo-tab-close]");
    if (close) { event.stopPropagation(); closeMemoTab(close.dataset.memoTabClose); return; }
    const tab = event.target?.closest?.("[data-memo-tab-room]");
    if (tab) openMemoRoom(tab.dataset.memoTabRoom);
  });
  dom.memoTabs?.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const tab = event.target?.closest?.("[data-memo-tab-room]");
    if (tab) { event.preventDefault(); closeMemoTab(tab.dataset.memoTabRoom); }
  });
  // Ctrl(+Shift)+Tab: 메모 패널이 열려 있을 때만, CM6 키맵보다 먼저 가로챈다(capture).
  document.addEventListener("keydown", (event) => {
    if (!event.ctrlKey || event.key !== "Tab") return;
    if (!document.body.classList.contains("memo-open") || state.memoTabs.length < 2) return;
    event.preventDefault();
    cycleMemoTab(event.shiftKey ? -1 : 1);
  }, true);
  window.addEventListener("pagehide", () => memoSessions().forEach(saveMemoPos)); // 메모방을 연 채로 앱을 닫아도 위치가 남게
  // 안드로이드 앱은 최근 앱에서 밀어 끄면 pagehide 가 안 오는 일이 많아 숨겨질 때도 저장한다.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") memoSessions().forEach(saveMemoPos); });
}

// ===== 공동 그림판 (draw) =====
// 방별 캔버스를 레이어 단위 offscreen 캔버스로 구성하고, 획(stroke)을 실시간 브로드캐스트한다.
// 서버는 append-only(획 추가) 모델이라 늦게 들어와도 전체 문서를 받아 리플레이하면 동일 화면이 된다.
const DRAW_MIN_POINT_DIST = 1.5; // 이 거리보다 덜 움직이면 점을 추가하지 않음(용량 절약)

function openDrawRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.draw?.roomId === roomId) {
    document.body.classList.add("draw-open");
    return;
  }
  state.draw = {
    roomId,
    channelId: found.channel.id,
    name: found.room.name,
    width: 900,
    height: 600,
    layers: [], // { id, name, visible, strokes:[], canvas, ctx }
    activeLayerId: "",
    selectedLayerIds: new Set(), // Shift+클릭 다중선택(병합/일괄삭제용)
    tool: "pen",
    color: dom.drawColor?.value || "#1a1a1a",
    size: Number(dom.drawSize?.value) || 4,
    zoom: 1,
    strokeCounter: 0,
    drawing: null,
    myStrokes: [], // 내가 그린 획 스택(실행취소용) { layerId, strokeId }
    myRedo: [], // 실행취소한 획 스택(다시실행용) { layerId, stroke }
    imageCache: new Map(),
    loaded: false,
    writable: canWriteRoom(found.channel, found.room),
    spaceDown: false, // 스페이스로 화면 이동(팬) 준비 상태
    panning: null, // { startX, startY, scrollLeft, scrollTop }
    touches: new Map(), // 터치 손가락 pointerId -> { x, y } (두 손가락 확대·이동용)
    pinch: null, // { dist, zoom, mx, my } 두 손가락 확대·이동 중
    penSeen: false, // S Pen 을 한 번이라도 쓰면 손가락은 그리지 않고 화면 이동만 한다(손바닥 오인 방지)
    transform: null, // 이동·크기 변형 세션
    cursors: new Map(), // clientId -> { name, x, y, tool, color, size, drawing, trail:[], ts }
    hoverPt: null, // 브러시 미리보기용 최근 캔버스 좌표
    cursorSeq: 0,
  };
  setDrawTool("pen");
  document.body.classList.add("draw-open");
  if (dom.drawRoomName) dom.drawRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.drawRoomName, found.channel);
  if (dom.drawResizePop) dom.drawResizePop.hidden = true;
  setDrawStatus("불러오는 중…");
  if (dom.drawLayerList) dom.drawLayerList.innerHTML = "";
  sendSocket({ type: "draw:open", roomId });
  renderRooms();
}

function closeDrawView() {
  if (!state.draw) return;
  sendSocket({ type: "draw:close" });
  state.draw = null;
  document.body.classList.remove("draw-open");
  dom.drawCanvasStage?.classList.remove("space", "panning");
  dom.drawCanvasScroll?.classList.remove("space", "panning");
  if (dom.drawResizePop) dom.drawResizePop.hidden = true;
  exitFocusMode();
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 그림판이 사라졌거나 이름이 바뀌었는지 확인.
function verifyActiveDraw() {
  if (!state.draw) return;
  const found = findRoomInChannels(state.draw.roomId);
  if (!found || found.room.type !== "draw") { closeDrawView(); return; }
  state.draw.name = found.room.name;
  state.draw.channelId = found.channel.id;
  state.draw.writable = canWriteRoom(found.channel, found.room);
  if (dom.drawRoomName) dom.drawRoomName.textContent = found.room.name;
  markRoomNameClickable(dom.drawRoomName, found.channel);
}

// ===== 화이트보드 방 (내부 타입은 예전 이름 "table") =====
// 무한 캔버스에 파일 카드·메모지·화살표를 올려 같이 보는 공유 작업대. 위치·크기·내용이 모두에게 동기화된다.
// 좌표는 원점(0,0)이 처음 화면 가운데인 월드 좌표이고, 화면에는 translate(pan)·scale(zoom) 으로 옮겨 그린다.
const TABLE_ZOOM_MIN = 0.1;
const TABLE_ZOOM_MAX = 4;
const TABLE_SEND_THROTTLE = 60;
const TABLE_CARD_WIDTH = 480;
const TABLE_CARD_MIN = 80;
const TABLE_HEAD_HEIGHT = 32;
const TABLE_GRID = 28;
const TABLE_ARROW_GAP = 6; // 카드 테두리와 화살표 끝 사이 여백
const TABLE_ANCHORS = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]]; // 화살표 연결점: 왼위부터 시계 방향, 꼭짓점·변 가운데
const TABLE_SNAP = 20; // 화면 px — 카드 둘레 이만큼 안이면 가장 가까운 연결점에 붙는다
// 파일 카드 미리보기 종류(올린 파일 주소의 확장자로 고른다). 영상·소리는 서버 INLINE_SAFE_UPLOAD_EXT 와 맞춘다.
const TABLE_VIDEO_RE = /\.(mp4|webm|mov)$/i;
const TABLE_AUDIO_RE = /\.(mp3|wav|ogg|m4a)$/i;
const TABLE_TEXT_RE = /\.(txt|md|markdown|csv|tsv|json|jsonl|ya?ml|xml|html?|css|jsx?|tsx?|py|java|c|cc|cpp|h|hpp|go|rs|rb|php|sh|sql|log|ini|toml|cfg|conf)$/i;
const TABLE_TEXT_PREVIEW = 200000; // 글 파일은 앞부분(바이트)만 받아 보여 준다
const TABLE_PDF_RENDER_DELAY = 120;
const TABLE_PDF_MAX_SCALE = 4;
const TABLE_NOTE_COLORS = ["노랑", "분홍", "초록", "하늘", "보라"]; // 실제 색은 CSS(.table-note[data-color]) — 라이트/다크 따로
const TABLE_NOTE_SIZES = [12, 14, 16, 20, 24, 32, 48, 64];
const TABLE_THEME_KEY = "accordWhiteboardDark";
let tablePdfLibPromise = null;

function setTableStatus(text, tone) {
  if (!dom.tableStatus) return;
  dom.tableStatus.textContent = text || "";
  dom.tableStatus.className = "memo-status" + (tone ? ` ${tone}` : "");
}

// 화면 px(clientX) 대비 보드 안쪽 CSS px 비율. 화면 설정의 UI 배율(.app 의 CSS zoom)을 실측으로 반영한다.
function tableViewRatio() {
  return dom.tableScroll.getBoundingClientRect().width / dom.tableScroll.offsetWidth || 1;
}

// 마우스 이동량(화면 px) → 월드 이동량 비율. PDF 선명도 계산에도 쓴다.
function tableScreenScale(t) {
  return t.zoom * tableViewRatio();
}

// 화면 좌표 → 보드 안쪽 CSS px. 좌표 변환은 전부 이 함수와 tableWorldPoint 를 거친다.
function tableLocalPoint(clientX, clientY) {
  const r = dom.tableScroll.getBoundingClientRect();
  const k = tableViewRatio();
  return { x: (clientX - r.left) / k, y: (clientY - r.top) / k };
}

function tableWorldPoint(t, clientX, clientY) {
  const p = tableLocalPoint(clientX, clientY);
  return { x: (p.x - t.panX) / t.zoom, y: (p.y - t.panY) / t.zoom };
}

function tableViewCenter(t) {
  return {
    x: (dom.tableScroll.offsetWidth / 2 - t.panX) / t.zoom,
    y: (dom.tableScroll.offsetHeight / 2 - t.panY) / t.zoom,
  };
}

function applyTableView(t) {
  dom.tableStage.style.transform = `translate(${t.panX}px, ${t.panY}px) scale(${t.zoom})`;
  dom.tableStage.style.setProperty("--table-zoom", t.zoom); // 다른 사람 마우스는 확대해도 같은 크기로
  const grid = TABLE_GRID * t.zoom;
  dom.tableScroll.style.backgroundSize = `${grid}px ${grid}px`;
  dom.tableScroll.style.backgroundPosition = `${t.panX}px ${t.panY}px`;
  dom.tableZoomLabel.textContent = `${Math.round(t.zoom * 100)}%`;
}

function rerenderTablePdfs(t) {
  for (const card of t.cards.values()) if (card.item.kind === "pdf") scheduleTablePdfRender(card);
}

// (lx, ly)(보드 안쪽 CSS px, 기본은 화면 가운데) 아래의 월드 점이 제자리에 있도록 확대한다.
function zoomTable(t, zoom, lx = dom.tableScroll.offsetWidth / 2, ly = dom.tableScroll.offsetHeight / 2) {
  const next = Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, zoom));
  t.panX = lx - (lx - t.panX) * (next / t.zoom);
  t.panY = ly - (ly - t.panY) * (next / t.zoom);
  t.zoom = next;
  applyTableView(t);
  rerenderTablePdfs(t);
}

// 올려 둔 것 전체가 화면 가운데에 오게 맞춘다(100% 이하로만). 비어 있으면 원점이 가운데.
function centerTableView(t) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { item } of t.cards.values()) {
    if (item.kind === "arrow") continue;
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + item.w);
    maxY = Math.max(maxY, item.y + item.h);
  }
  const vw = dom.tableScroll.offsetWidth;
  const vh = dom.tableScroll.offsetHeight;
  const empty = !Number.isFinite(minX);
  const fit = empty ? 1 : Math.min(1, (vw - 80) / (maxX - minX), (vh - 80) / (maxY - minY));
  t.zoom = Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, fit));
  t.panX = vw / 2 - (empty ? 0 : (minX + maxX) / 2) * t.zoom;
  t.panY = vh / 2 - (empty ? 0 : (minY + maxY) / 2) * t.zoom;
  applyTableView(t);
  rerenderTablePdfs(t);
}

// 보드 배경은 기본 흰색. 다크 모드는 내 화면에만 적용된다(동기화 안 함).
function applyTableTheme() {
  const dark = localStorage.getItem(TABLE_THEME_KEY) === "1";
  dom.tablePanel?.classList.toggle("wb-dark", dark);
  if (!dom.tableThemeButton) return;
  dom.tableThemeButton.textContent = dark ? "☀️" : "🌙";
  dom.tableThemeButton.title = dark ? "라이트 모드" : "다크 모드";
  dom.tableThemeButton.setAttribute("aria-label", dom.tableThemeButton.title);
}

function setTableTool(t, tool) {
  t.tool = tool;
  if (tool !== "arrow") showTableSnap(t, null);
  dom.tableArrowButton.classList.toggle("active", tool === "arrow");
  dom.tableScroll.classList.toggle("arrow-tool", tool === "arrow");
}

function selectTableItem(t, itemId) {
  if (t.selected === itemId) return;
  t.cards.get(t.selected)?.el.classList.remove("selected");
  t.selected = itemId;
  t.cards.get(itemId)?.el.classList.add("selected");
  updateTableDeleteButton(t);
}

// 터치 기기는 화이트보드에서 화살표를 지울 방법이 없다(× 버튼이 없고 Delete 키뿐) — 고른 화살표용 지우기 버튼.
function isTableTouch() {
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}

function updateTableDeleteButton(t) {
  const button = document.getElementById("tableDeleteButton");
  if (button) button.hidden = !t.writable || t.cards.get(t.selected)?.item.kind !== "arrow" || !isTableTouch();
}

function openTableRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.table?.roomId === roomId) {
    document.body.classList.add("table-open");
    return;
  }
  closeTableView();
  state.table = {
    roomId,
    channelId: found.channel.id,
    name: found.room.name,
    writable: canWriteRoom(found.channel, found.room),
    zoom: 1,
    panX: 0,
    panY: 0,
    tool: "select",
    selected: "",
    noteOffset: 0,
    cards: new Map(), // itemId -> { el, item, ... } (파일 카드·메모지·화살표 공통)
    pdfs: new Map(), // url -> Promise<PDFDocumentProxy>
    drag: null,
    pan: null,
    arrowDraft: null,
    cursors: new Map(), // clientId -> 다른 사람 마우스 요소
    cursorSentAt: 0,
  };
  document.body.classList.add("table-open");
  dom.tableScroll.focus({ preventScroll: true });
  dom.tableStage.replaceChildren();
  applyTableTheme();
  centerTableView(state.table);
  setTableTool(state.table, "select");
  updateTableHeader(found.channel);
  setTableStatus("불러오는 중…", "muted");
  sendSocket({ type: "table:open", roomId });
  renderRooms();
}

function updateTableHeader(channel) {
  const t = state.table;
  dom.tableRoomName.textContent = t.name;
  markRoomNameClickable(dom.tableRoomName, channel);
  dom.tableAddButton.hidden = !t.writable || !canAttachCh(channel);
  dom.tableNoteButton.hidden = !t.writable;
  dom.tableArrowButton.hidden = !t.writable;
  if (!t.writable) setTableTool(t, "select");
  updateTableDeleteButton(t);
}

function closeTableView() {
  const t = state.table;
  if (!t) return;
  sendSocket({ type: "table:close" });
  state.table = null;
  exitFocusMode();
  for (const card of t.cards.values()) {
    clearTimeout(card.renderTimer);
  }
  for (const pdf of t.pdfs.values()) pdf.then((doc) => doc.destroy()).catch(() => {});
  dom.tableStage.replaceChildren();
  dom.tableScroll.classList.remove("arrow-tool");
  document.body.classList.remove("table-open");
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 화이트보드가 사라졌거나 이름·권한이 바뀌었는지 확인.
function verifyActiveTable() {
  const t = state.table;
  if (!t) return;
  const found = findRoomInChannels(t.roomId);
  if (!found || found.room.type !== "table") { closeTableView(); return; }
  t.name = found.room.name;
  t.channelId = found.channel.id;
  t.writable = canWriteRoom(found.channel, found.room);
  updateTableHeader(found.channel);
  for (const card of t.cards.values()) renderTableCardControls(card);
}

function handleTableSocketMessage(message) {
  const t = state.table;
  if (!t || t.roomId !== message.roomId) return;
  if (message.type === "table:state") {
    // 처음 열 때, 또는 서버가 내 메모지 op 를 받지 못해 되돌릴 때 온다 — 카드를 전부 새로 만든다.
    for (const card of t.cards.values()) clearTimeout(card.renderTimer);
    t.cards.clear();
    t.selected = "";
    updateTableDeleteButton(t);
    t.drag = null;
    t.cursors.clear();
    dom.tableStage.replaceChildren();
    for (const item of message.items || []) upsertTableCard(item);
    placeTableArrows(t); // 화살표가 붙은 카드보다 먼저 왔을 수 있다
    if (!t.loaded) centerTableView(t);
    t.loaded = true;
    setTableStatus(t.cards.size ? "" : isTableTouch() ? "메모지·파일 올리기 버튼으로 추가하세요" : "빈 곳을 더블클릭해 메모지를 붙이거나, 파일을 끌어다 놓거나 붙여넣으세요", "muted");
  } else if (message.type === "table:item") {
    const fresh = !t.cards.has(message.item.id);
    const mineEcho = message.by === state.clientId && t.cards.get(message.item.id);
    if (mineEcho?.unacked) mineEcho.unacked -= 1;
    upsertTableCard(message.item);
    setTableStatus("");
    // 내가 방금 붙인 메모지는 바로 쓴다. 채팅 등 다른 입력칸에서 쓰는 중이면 포커스를 뺏지 않는다.
    const card = t.cards.get(message.item.id);
    if (fresh && card.text && message.by === state.clientId && !document.activeElement?.closest("input, textarea, select, [contenteditable]")) {
      selectTableItem(t, card.item.id);
      editTableNote(card);
    }
  } else if (message.type === "table:cursor") {
    showTableCursor(t, message);
  } else if (message.type === "table:text") {
    const card = t.cards.get(message.itemId);
    if (card?.text) applyTableNoteText(card, message);
  } else if (message.type === "table:remove") {
    const card = t.cards.get(message.itemId);
    if (!card) return;
    clearTimeout(card.renderTimer);
    card.el.remove();
    t.cards.delete(message.itemId);
    if (t.selected === message.itemId) t.selected = "";
    updateTableDeleteButton(t);
  }
}

function upsertTableCard(item) {
  const t = state.table;
  let card = t.cards.get(item.id);
  const previous = card?.item;
  if (!card) {
    card = buildTableCard(item);
    t.cards.set(item.id, card);
    dom.tableStage.append(card.el);
  }
  // 끌고 있는 카드·화살표는 서버 메아리보다 내 손이 최신이다. 손을 뗀 뒤에도 끌면서 보낸 위치의 메아리가 늦게 오므로
  // 그게 다 돌아올 때까지 내 위치를 둔다 — 안 그러면 놓은 자리에서 잠깐 뒤로 튀었다 돌아온다.
  // 메아리가 안 오는 경우(서버가 버림)에 갇히지 않게 2초가 지나면 서버 값을 받는다. 메모지 글은 table:text(OT)로만 바뀐다.
  const mine = t.drag?.card === card || (card.unacked > 0 && Date.now() - card.sentAt < 2000);
  const held = !mine ? null : item.kind === "arrow" ? { from: previous.from, to: previous.to, bend: previous.bend } : { x: previous.x, y: previous.y, w: previous.w, h: previous.h };
  card.item = { ...item, ...held, ...(previous && card.text ? { text: card.text.value } : null) };
  placeTableCard(card);
  // 누가 원문을 고쳐 새 파일로 바뀜 — 다시 받아 그린다. 내가 저장한 판이거나 내가 고치는 중이면 그대로 둔다.
  if (previous && card.open && previous.url !== item.url) {
    card.open.href = `${serverUrl}${item.url}`;
    const editing = card.rawEl && card.rawEl.value !== card.docText;
    if (card.savedUrl !== item.url && !editing) loadTableDoc(card);
  }
  if (item.kind === "pdf" && (!previous || previous.page !== item.page || previous.w !== item.w)) scheduleTablePdfRender(card);
}

function placeTableCard(card) {
  if (card.item.kind === "arrow") {
    placeTableArrow(card);
    return;
  }
  const { x, y, w, h, z } = card.item;
  card.el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${z || 0}`;
  if (card.text) renderTableNote(card);
  if (state.table) placeTableArrows(state.table, card.item.id);
}

// itemId 를 주면 그 카드에 붙은 화살표만 다시 그린다.
function placeTableArrows(t, itemId) {
  for (const card of t.cards.values()) {
    const { kind, from, to } = card.item;
    if (kind === "arrow" && (!itemId || from?.id === itemId || to?.id === itemId)) placeTableArrow(card);
  }
}

// 카드의 연결점 a(TABLE_ANCHORS 번호)를 월드 좌표로. gap 만큼 카드 바깥으로 띄운다.
function tableAnchorPoint(item, a, gap = 0) {
  const [fx, fy] = TABLE_ANCHORS[a];
  return { x: item.x + item.w * fx + Math.sign(fx - 0.5) * gap, y: item.y + item.h * fy + Math.sign(fy - 0.5) * gap };
}

// 끝점 둘을 월드 좌표로. 연결점에 붙은 쪽은 그 점, 연결점 없이 카드에 붙은 쪽(예전 화살표)은
// 카드 가운데에서 상대 쪽으로 그은 선이 테두리와 만나는 점.
function tableArrowPoints(t, arrow) {
  const resolve = (end) => {
    if (!end) return null;
    if (!end.id) return { x: end.x, y: end.y, rect: null };
    const target = t.cards.get(end.id)?.item;
    if (!target || target.kind === "arrow") return null;
    if (Number.isInteger(end.a)) return { ...tableAnchorPoint(target, end.a, TABLE_ARROW_GAP), rect: null };
    return { x: target.x + target.w / 2, y: target.y + target.h / 2, rect: target };
  };
  const a = resolve(arrow.from);
  const b = resolve(arrow.to);
  if (!a || !b) return null;
  const clip = (p, toward) => {
    if (!p.rect) return p;
    const dx = toward.x - p.x;
    const dy = toward.y - p.y;
    const s = Math.min((p.rect.w / 2 + TABLE_ARROW_GAP) / Math.abs(dx), (p.rect.h / 2 + TABLE_ARROW_GAP) / Math.abs(dy));
    return s < 1 ? { x: p.x + dx * s, y: p.y + dy * s } : p;
  };
  return [clip(a, b), clip(b, a)];
}

function placeTableArrow(card) {
  const points = state.table && tableArrowPoints(state.table, card.item);
  if (!points) {
    card.el.style.display = "none";
    return;
  }
  const [p, q] = points;
  // 휜 화살표는 2차 곡선 — 조절점 c 를 가운데에서 bend 의 두 배만큼 옮기면 곡선 가운데가 정확히 bend 만큼 비켜 지나간다.
  const { bend } = card.item;
  const c = { x: (p.x + q.x) / 2 + 2 * (bend?.x || 0), y: (p.y + q.y) / 2 + 2 * (bend?.y || 0) };
  const pad = 16;
  const left = Math.min(p.x, q.x, c.x) - pad;
  const top = Math.min(p.y, q.y, c.y) - pad;
  card.el.style.cssText = `left:${left}px;top:${top}px;width:${Math.max(p.x, q.x, c.x) - left + pad}px;height:${Math.max(p.y, q.y, c.y) - top + pad}px;z-index:${card.item.z || 0}`;
  const x1 = p.x - left, y1 = p.y - top, x2 = q.x - left, y2 = q.y - top, cx = c.x - left, cy = c.y - top;
  const angle = Math.atan2(y2 - cy, x2 - cx); // 화살촉은 끝에서의 곡선 방향
  const wing = (a) => `${x2 - 13 * Math.cos(angle + a)} ${y2 - 13 * Math.sin(angle + a)}`;
  const line = bend ? `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}` : `M${x1} ${y1}L${x2} ${y2}`;
  card.hit.setAttribute("d", line);
  card.line.setAttribute("d", `${line}M${wing(0.5)}L${x2} ${y2}L${wing(-0.5)}`);
  card.ends.from.setAttribute("cx", x1);
  card.ends.from.setAttribute("cy", y1);
  card.ends.to.setAttribute("cx", x2);
  card.ends.to.setAttribute("cy", y2);
}

function buildTableArrow(item) {
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.classList.add("table-arrow");
  svg.dataset.tableItem = item.id;
  const hit = document.createElementNS(svgNs, "path");
  hit.classList.add("table-arrow-hit");
  const line = document.createElementNS(svgNs, "path");
  line.classList.add("table-arrow-line");
  // 고른 화살표의 두 끝 손잡이 — 끌어서 다른 곳에 다시 붙인다.
  const ends = {};
  for (const end of ["from", "to"]) {
    ends[end] = document.createElementNS(svgNs, "circle");
    ends[end].classList.add("table-arrow-end");
    ends[end].dataset.arrowEnd = end;
    ends[end].setAttribute("r", "6");
  }
  svg.append(hit, line, ends.from, ends.to);
  return { el: svg, item, hit, line, ends };
}

function buildTableNote(item) {
  const cardEl = el("div", "table-card table-note");
  cardEl.dataset.tableItem = item.id;
  const tools = el("div", "table-note-tools");
  TABLE_NOTE_COLORS.forEach((label, index) => {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "table-note-swatch";
    swatch.dataset.noteColor = String(index);
    swatch.title = label;
    swatch.setAttribute("aria-label", `${label}색`);
    tools.append(swatch);
  });
  const size = document.createElement("select");
  size.className = "table-note-size";
  size.title = "글자 크기";
  size.setAttribute("aria-label", "글자 크기");
  for (const n of TABLE_NOTE_SIZES) size.append(new Option(String(n), String(n)));
  const remove = document.createElement("button");
  remove.type = "button";
  remove.dataset.tableRemove = item.id;
  remove.title = "메모지 지우기";
  remove.setAttribute("aria-label", "메모지 지우기");
  remove.textContent = "×";
  tools.append(el("span", "table-note-sep"), size, remove);
  const text = document.createElement("textarea");
  text.className = "table-note-text";
  text.readOnly = true;
  text.spellcheck = false;
  text.maxLength = 4000; // 서버 TABLE_NOTE_TEXT_MAX 와 같게
  text.value = item.text || "";
  // 쓰지 않을 때 보이는 마크다운 화면(쓰는 동안은 textarea 원문). 링크가 앱 창을 옮기지 않게 눌리지 않는다.
  const view = el("div", "table-note-view markdown-body");
  // base = 서버가 확인한 글, rev = 그 글의 OT 번호, inflight = 보내고 확인을 기다리는 op(한 번에 하나)
  const card = { el: cardEl, item, tools, text, view, size, remove, resize: el("div", "table-card-resize"), renderTimer: 0, base: text.value, rev: item.rev || 0, inflight: null, composing: false, queue: [] };
  cardEl.append(tools, text, view, card.resize);
  renderTableCardControls(card);
  renderTableNoteView(card);
  return card;
}

function renderTableNoteView(card) {
  card.view.innerHTML = card.text.value ? renderMarkdown(card.text.value) : ""; // 이스케이프 후 변환하는 안전한 렌더러
}

function renderTableNote(card) {
  const { item, text, size } = card;
  card.el.dataset.color = String(item.color || 0);
  text.style.fontSize = `${item.size || 16}px`;
  card.view.style.fontSize = text.style.fontSize;
  size.value = String(item.size || 16);
  fitTableNoteText(card);
}

function editTableNote(card) {
  if (!state.table?.writable || !card.text.readOnly) return;
  card.text.readOnly = false;
  fitTableNoteText(card);
  card.text.focus({ preventScroll: true }); // 보드(overflow:hidden)가 저절로 스크롤되지 않게
  card.text.setSelectionRange(card.text.value.length, card.text.value.length);
  if (isTableTouch()) revealTableNoteAfterKeyboard(card);
}

// 터치: 화면 키보드가 올라오면 보드가 줄어 아래쪽 메모지가 가려진다(보드는 overflow:hidden 이라 따라가지 않는다).
// 키보드가 다 올라온 뒤 한 번, 쓰는 칸 아래 끝(커서 자리)이 보이게 보드를 옮긴다. 이미 열려 있으면 resize 가 없어 시간으로.
function revealTableNoteAfterKeyboard(card) {
  const t = state.table;
  const reveal = () => {
    if (state.table !== t || document.activeElement !== card.text) return;
    const box = dom.tableScroll.getBoundingClientRect();
    const r = card.text.getBoundingClientRect();
    let dy = 0;
    if (r.bottom > box.bottom - 12) dy = box.bottom - 12 - r.bottom;
    else if (r.top < box.top + 12) dy = box.top + 12 - r.top;
    if (!dy) return;
    t.panY += dy / tableViewRatio();
    applyTableView(t);
  };
  let timer = setTimeout(reveal, 400);
  window.visualViewport?.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(reveal, 100); }, { once: true });
}

// 쓰는 칸을 글 높이만큼만 — 그 아래 빈 곳은 눌러서 바로 끌 수 있게 남긴다(메모지보다 길면 칸 안에서 스크롤).
function fitTableNoteText(card) {
  if (card.text.readOnly) return;
  card.text.style.height = "auto";
  card.text.style.height = `${card.text.scrollHeight}px`;
}

// 메모지 동시 입력 — 메모장과 같은 OT. 확인을 기다리는 동안 더 친 글은 따로 쌓지 않고,
// 확인(ack)이 오면 textarea 값과 base 를 비교해 한 번에 보낸다(ot-text.js 에 compose 가 없어서).
function flushTableNoteText(card) {
  const t = state.table;
  card.item.text = card.text.value;
  if (card.inflight || !t?.writable) return;
  const op = window.OTText.fromDiff(card.base, card.text.value);
  if (!op.length) return;
  card.inflight = op;
  sendSocket({ type: "table:text", roomId: t.roomId, itemId: card.item.id, rev: card.rev, ops: op });
}

// 남의 op r 을 내 미확정 op(inflight)와 아직 안 보낸 글 뒤로 옮긴다. 옆 쪽 규칙은 메모장 handleMemoOp 과 같다.
// 돌려주는 op 는 지금 textarea 값(value)에 적용할 것.
function rebaseTableNoteText(OT, base, inflight, value, r) {
  const pending = OT.fromDiff(inflight ? OT.apply(base, inflight) : base, value);
  const next = { base: OT.apply(base, r), inflight };
  if (inflight) {
    next.inflight = OT.transform(inflight, r, "right");
    r = OT.transform(r, inflight, "left");
  }
  next.op = OT.transform(r, pending, "left");
  next.value = OT.apply(value, next.op);
  return next;
}

function applyTableNoteText(card, message) {
  // 한글 조합 중에 값을 바꾸면 조합이 깨지므로 끝날 때까지 미뤄 둔다(compositionend 에서 처리).
  if (card.composing) {
    card.queue.push(message);
    return;
  }
  const OT = window.OTText;
  card.rev = message.rev;
  if (message.by === state.clientId) {
    card.base = OT.apply(card.base, message.ops);
    card.inflight = null;
    flushTableNoteText(card); // 기다리는 동안 더 친 글
    return;
  }
  const { text } = card;
  const { selectionStart, selectionEnd } = text;
  const next = rebaseTableNoteText(OT, card.base, card.inflight, text.value, message.ops);
  card.base = next.base;
  card.inflight = next.inflight;
  // ponytail: 값을 통째로 바꿔서 남이 쓴 뒤에는 내 실행 취소(Ctrl+Z) 기록이 끊긴다.
  text.value = next.value;
  card.item.text = next.value;
  renderTableNoteView(card);
  fitTableNoteText(card);
  if (document.activeElement === text) {
    text.setSelectionRange(OT.transformCursor(selectionStart, next.op, "left"), OT.transformCursor(selectionEnd, next.op, "left"));
  }
}

// 다른 사람 마우스 — 보드 좌표에 두어 화면을 옮기거나 확대해도 제자리에 있다. 색은 접속(clientId)마다 고정.
function showTableCursor(t, message) {
  let cur = t.cursors.get(message.clientId);
  if (message.leave) {
    cur?.remove();
    t.cursors.delete(message.clientId);
    return;
  }
  if (!cur) {
    cur = el("div", "table-cursor");
    let hash = 0;
    for (const ch of message.clientId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    cur.style.setProperty("--cursor-color", `hsl(${hash % 360} 75% 50%)`);
    cur.append(el("span", "table-cursor-name"));
    t.cursors.set(message.clientId, cur);
    dom.tableStage.append(cur);
  }
  cur.lastChild.textContent = message.name || "게스트";
  cur.style.left = `${message.x}px`;
  cur.style.top = `${message.y}px`;
}

function addTableNote(t, at, fields) {
  sendSocket({ ...fields, type: "table:add", roomId: t.roomId, kind: "note", x: Math.round(at.x - 100), y: Math.round(at.y - 100) });
}

function buildTableCard(item) {
  if (item.kind === "arrow") return buildTableArrow(item);
  if (item.kind === "note") return buildTableNote(item);
  const cardEl = el("div", "table-card");
  cardEl.dataset.tableItem = item.id;
  const head = el("div", "table-card-head");
  head.append(el("span", "table-card-name", item.name));
  const card = { el: cardEl, item, pageLabel: null, pageCount: 0, renderTimer: 0, renderId: 0, task: null };
  if (item.kind === "pdf") {
    const pager = el("div", "table-card-pager");
    const button = (text, label, step) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.setAttribute("aria-label", label);
      b.dataset.tablePage = String(step);
      return b;
    };
    card.pageLabel = el("span", "", "");
    pager.append(button("‹", "이전 쪽", -1), card.pageLabel, button("›", "다음 쪽", 1));
    head.append(pager);
  }
  const open = document.createElement("a");
  open.href = `${serverUrl}${item.url}`;
  open.target = "_blank";
  open.rel = "noopener";
  open.download = item.name;
  open.title = "내려받기";
  open.textContent = "↓";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.dataset.tableRemove = item.id;
  remove.title = "화이트보드에서 내리기";
  remove.setAttribute("aria-label", "화이트보드에서 내리기");
  remove.textContent = "×";
  // md·html 은 보기 ↔ 원문(고치기)을 오간다. md 원문에서는 바로 메모방으로 만들 수 있다.
  const headButton = (text, title, key) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "table-card-text-button";
    b.textContent = text;
    b.title = title;
    b.dataset[key] = item.id;
    return b;
  };
  if (item.kind === "file" && /\.(md|markdown|html?)$/i.test(item.url)) {
    if (/\.(md|markdown)$/i.test(item.url)) card.memoButton = headButton("메모방으로", "이 내용으로 메모방 만들기", "tableMemo");
    card.rawButton = headButton("원문", "원문 ↔ 보기", "tableRaw");
  }
  head.append(...[card.memoButton, card.rawButton].filter(Boolean), open, remove);
  card.open = open;
  // 일반 파일도 영상·소리는 바로 재생하고, 글 파일은 내용을 보여 준다. 나머지는 이름만.
  const media = item.kind === "file" && (TABLE_VIDEO_RE.test(item.url) ? "video" : TABLE_AUDIO_RE.test(item.url) ? "audio" : "");
  const doc = item.kind === "file" && !media && TABLE_TEXT_RE.test(item.url);
  const plain = item.kind === "file" && !media && !doc;
  const body = el("div", `table-card-body${plain ? " file" : ""}${media ? ` ${media}` : ""}`, item.kind === "image" || media ? "" : item.kind === "pdf" || doc ? "불러오는 중…" : item.name);
  if (item.kind === "image" || media) {
    const view = document.createElement(media || "img");
    view.src = `${serverUrl}${item.url}`;
    if (media) {
      view.controls = true;
      view.preload = "metadata";
    } else {
      view.alt = item.name;
      view.draggable = false;
    }
    body.append(view);
  }
  card.body = body;
  if (doc) loadTableDoc(card);
  card.remove = remove;
  card.resize = el("div", "table-card-resize");
  cardEl.append(head, body, card.resize);
  renderTableCardControls(card);
  return card;
}

// 글 파일 미리보기 — 앞부분만 받아 md 는 메모장과 같은 렌더러로, 나머지는 글 그대로 보여 준다.
// 앞부분만 받았으면(docCut) 원문을 고치거나 메모방으로 옮기지 못하게 한다 — 저장하면 뒤가 잘려 나간다.
async function loadTableDoc(card) {
  const { url } = card.item;
  try {
    const res = await fetch(`${serverUrl}${url}`, { headers: { range: `bytes=0-${TABLE_TEXT_PREVIEW - 1}` } });
    if (!res.ok) throw new Error(String(res.status));
    const text = await res.text();
    if (card.item.url !== url) return; // 그사이 새 판으로 바뀜
    // 전체 크기를 못 읽으면(NaN) 잘린 것으로 본다 — 고쳐 저장하면 뒤가 날아가므로 모르면 읽기만.
    card.docCut = res.status === 206 ? !(Number(res.headers.get("content-range")?.split("/")[1]) <= TABLE_TEXT_PREVIEW) : text.length > TABLE_TEXT_PREVIEW;
    card.docText = text.slice(0, TABLE_TEXT_PREVIEW);
    renderTableDoc(card);
  } catch {
    card.body.textContent = "미리보기를 불러오지 못했습니다.";
  }
}

// 원문을 고칠 수 있나: 쓰기 + 파일 올리기 권한(고친 글은 새 파일로 올라간다) + 파일 전체를 받았을 때.
function tableDocEditable(card) {
  return Boolean(state.table?.writable) && !dom.tableAddButton.hidden && !card.docCut;
}

function renderTableDoc(card) {
  const { body, item } = card;
  const text = card.docText;
  card.rawEl = null;
  if (card.rawButton) card.rawButton.textContent = card.raw ? "보기" : "원문";
  if (card.memoButton) {
    const channel = state.channels.find((c) => c.id === state.table?.channelId);
    card.memoButton.hidden = !card.raw || !canManageRooms(channel);
    card.memoButton.disabled = Boolean(card.docCut);
    card.memoButton.title = card.docCut ? "파일이 너무 커서 메모방으로 만들 수 없습니다" : "이 내용으로 메모방 만들기";
  }
  if (card.raw) {
    // 원문 — 고치고 칸을 벗어나면(change) 새 파일로 저장한다.
    const area = document.createElement("textarea");
    area.className = "table-doc-raw";
    area.spellcheck = false;
    area.value = text;
    area.readOnly = !tableDocEditable(card);
    if (card.docCut) area.title = "파일이 커서 앞부분만 보여 줍니다(고칠 수 없음)";
    body.className = "table-card-body doc raw";
    body.replaceChildren(area);
    card.rawEl = area;
  } else if (/\.html?$/i.test(item.url)) {
    // 올린 HTML 은 격리된 iframe 에 그린다. sandbox 는 srcdoc·append 전에 걸어야 적용된다.
    // 스크립트·폼·팝업이 다 막히고 출처도 분리된다 — allow-same-origin 은 절대 넣지 않는다(로그인 토큰 노출).
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "");
    frame.title = item.name;
    frame.srcdoc = text;
    body.className = "table-card-body html";
    body.replaceChildren(frame);
  } else if (/\.(md|markdown)$/i.test(item.url)) {
    body.className = "table-card-body doc markdown-body";
    body.innerHTML = renderMarkdown(text); // 이스케이프 후 변환하는 안전한 렌더러
  } else {
    body.className = "table-card-body doc";
    body.replaceChildren(el("pre", "", text));
  }
}

// 고친 원문을 같은 이름의 새 파일로 올리고 카드가 그 파일을 가리키게 한다(table:file).
async function saveTableDoc(card) {
  const t = state.table;
  const { item } = card;
  try {
    setTableStatus(`${item.name} 저장 중…`, "muted");
    const file = new File([card.docText], item.name, { type: /\.html?$/i.test(item.url) ? "text/html" : "text/markdown" });
    const result = await uploadChatFile(file);
    card.savedUrl = result.url; // 내 저장의 메아리로 다시 받아 오지 않게
    sendSocket({ type: "table:file", roomId: t.roomId, itemId: item.id, url: result.url });
    if (state.table === t) setTableStatus(`${item.name} 저장했습니다.`, "ok");
  } catch (error) {
    if (state.table === t) setTableStatus(error.message || "저장하지 못했습니다.", "bad");
  }
}

function tableDocToMemo(t, card) {
  const channel = state.channels.find((c) => c.id === t.channelId);
  const room = channel?.rooms.find((r) => r.id === t.roomId);
  const name = card.item.name.replace(/\.[^.]+$/, "") || "메모";
  sendSocket({ type: "channel:add-room", channelId: t.channelId, name, roomType: "memo", parentGroupId: room?.groupId || "", text: card.docText });
  setTableStatus(`'${name}' 메모방을 만들었습니다. 방 목록에서 열 수 있습니다.`, "ok");
}

// 읽기 전용이면 보기만 한다(페이지는 쓸 수 있는 사람을 따라간다).
function renderTableCardControls(card) {
  if (card.item.kind === "arrow") return;
  const { writable } = state.table;
  card.remove.hidden = !writable;
  card.resize.hidden = !writable;
  if (card.text) {
    card.tools.hidden = !writable;
    card.text.placeholder = writable ? "눌러서 쓰기 (마크다운)" : "";
    card.view.dataset.placeholder = writable ? "눌러서 쓰기" : "";
    if (!writable) card.text.readOnly = true;
  }
  card.el.querySelectorAll("[data-table-page]").forEach((button) => { button.disabled = !writable; });
  if (card.rawEl) card.rawEl.readOnly = !tableDocEditable(card);
}

// patch 에 담은 값만 보낸다 — 남이 동시에 바꾼 다른 값(위치·글 등)을 내 옛 값으로 덮지 않게.
// 보낸 수(unacked)를 세어 두고, 내 메아리가 다 돌아올 때까지는 내 화면의 위치·크기를 그대로 둔다(upsertTableCard).
function sendTableUpdate(itemId, patch) {
  const card = state.table.cards.get(itemId);
  if (card) {
    card.unacked = (card.unacked || 0) + 1;
    card.sentAt = Date.now();
  }
  sendSocket({ ...patch, type: "table:update", roomId: state.table.roomId, itemId });
}

function removeTableItem(t, itemId) {
  const card = t.cards.get(itemId);
  if (!card) return;
  if (card.item.url && !window.confirm("이 파일을 화이트보드에서 내릴까요?")) return;
  sendSocket({ type: "table:remove", roomId: t.roomId, itemId });
}

// 화살표 끝점: 포인터가 카드(둘레 TABLE_SNAP 화면 px 포함) 위면 맨 위 카드의 가장 가까운 연결점에, 아니면 허공 좌표.
// except = 반대쪽 끝이 붙은 카드(같은 카드 양끝에 붙지 않게).
function tableArrowEndAt(t, event, except) {
  const p = tableWorldPoint(t, event.clientX, event.clientY);
  const reach = TABLE_SNAP / tableScreenScale(t) + TABLE_ARROW_GAP * 2; // 카드 밖에 찍히는 연결점까지 닿게
  let top = null;
  for (const { item } of t.cards.values()) {
    if (item.kind === "arrow" || item.id === except) continue;
    const near = p.x >= item.x - reach && p.x <= item.x + item.w + reach && p.y >= item.y - reach && p.y <= item.y + item.h + reach;
    if (near && (!top || item.z > top.z)) top = item;
  }
  if (!top) return { x: Math.round(p.x), y: Math.round(p.y) };
  const dist = (a) => { const q = tableAnchorPoint(top, a); return Math.hypot(q.x - p.x, q.y - p.y); };
  let a = 0;
  for (let i = 1; i < TABLE_ANCHORS.length; i++) if (dist(i) < dist(a)) a = i;
  return { id: top.id, a };
}

// 포인터 밑의 화살표 끝. 안 고른 화살표는 끝 손잡이가 숨어 있고, 카드에 붙은 끝은 연결점 점에 덮여서
// 손잡이만으로는 바로 끌 수 없다 — 그래서 위치로 찾는다.
function tableArrowEndNear(t, event) {
  const p = tableWorldPoint(t, event.clientX, event.clientY);
  const reach = (event.pointerType === "touch" ? 22 : 10) / tableScreenScale(t); // 손가락은 넓게(펜·마우스는 그대로)
  for (const card of t.cards.values()) {
    if (card.item.kind !== "arrow") continue;
    const i = tableArrowPoints(t, card.item)?.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) <= reach) ?? -1;
    if (i >= 0) return { card, end: i ? "to" : "from" };
  }
  return null;
}

// 카드의 연결점(화살표 끝이 닿는 자리)을 보여 준다. 붙을 점(end.a)은 채워서. end 가 허공이면 숨긴다.
// hover = 마우스만 올린 상태 — 점을 눌러 끌면 그 점에서 화살표를 그린다.
function showTableSnap(t, end, hover = false) {
  const target = end?.id && t.cards.get(end.id)?.item;
  t.snapEl ||= el("div", "table-snap");
  if (!target) {
    t.snapEl.remove();
    return;
  }
  const key = [target.id, target.x, target.y, target.w, target.h, end.a, hover].join();
  if (t.snapEl.isConnected && t.snapEl.dataset.key === key) return; // 마우스 움직일 때마다 다시 만들지 않게
  t.snapEl.dataset.key = key;
  t.snapEl.dataset.target = target.id;
  t.snapEl.classList.toggle("hover", hover);
  // 고르기 도구(hover)에서는 변 가운데 점에서만 화살표를 시작한다 — 꼭짓점은 크기 조절 손잡이·카드 모서리와 겹친다.
  // 꼭짓점에서 시작하려면 화살표 도구를 고른다. 끝을 붙일 때는 꼭짓점도 된다(hover 가 아닐 때).
  t.snapEl.replaceChildren(...TABLE_ANCHORS.flatMap((_, a) => {
    if (hover && a % 2 === 0) return [];
    const p = tableAnchorPoint(target, a, TABLE_ARROW_GAP);
    const dot = el("i", a === end.a ? "on" : "");
    dot.dataset.anchor = String(a);
    dot.style.cssText = `left:${p.x}px;top:${p.y}px`;
    return [dot];
  }));
  dom.tableStage.append(t.snapEl);
}

function finishTableArrow(t, cancelled) {
  const draft = t.arrowDraft;
  t.arrowDraft = null;
  draft.el.remove();
  setTableTool(t, "select");
  if (cancelled) return;
  const { from, to } = draft.item;
  if (from.id && from.id === to.id) return;
  if (!from.id && !to.id && Math.hypot(from.x - to.x, from.y - to.y) < 10) return;
  sendSocket({ type: "table:add", roomId: t.roomId, kind: "arrow", from, to });
}

// pdf.js 는 수 MB 라서 화이트보드에서 PDF를 볼 때만 불러온다.
function loadTablePdfLib() {
  tablePdfLibPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "table-pdf.bundle.js";
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${serverUrl}/table-pdf.worker.js`;
      resolve(window.pdfjsLib);
    };
    script.onerror = () => { tablePdfLibPromise = null; reject(new Error("PDF 뷰어를 불러오지 못했습니다.")); };
    document.head.append(script);
  });
  return tablePdfLibPromise;
}

function loadTablePdf(t, url) {
  if (!t.pdfs.has(url)) {
    // ponytail: cMap·표준 글꼴 데이터를 싣지 않아 글꼴을 포함하지 않은 옛 한글 PDF는 글자가 빠질 수 있다.
    //           실제로 나오면 pdfjs-dist/cmaps 를 public 에 복사하고 cMapUrl 을 넘길 것.
    const loading = loadTablePdfLib().then((lib) => lib.getDocument({
      url: `${serverUrl}${url}`,
      isEvalSupported: false, // CSP(script-src 'self') 가 eval 을 막는다
      disableRange: true,
      disableStream: true,
    }).promise);
    loading.catch(() => t.pdfs.delete(url));
    t.pdfs.set(url, loading);
  }
  return t.pdfs.get(url);
}

function scheduleTablePdfRender(card) {
  clearTimeout(card.renderTimer);
  card.renderTimer = setTimeout(() => renderTablePdf(card), TABLE_PDF_RENDER_DELAY);
}

async function renderTablePdf(card) {
  const t = state.table;
  if (!t) return;
  const renderId = ++card.renderId;
  const stale = () => state.table !== t || renderId !== card.renderId;
  try {
    const doc = await loadTablePdf(t, card.item.url);
    if (stale()) return;
    card.pageCount = doc.numPages;
    const pageNumber = Math.min(card.item.page, doc.numPages);
    card.pageLabel.textContent = `${pageNumber} / ${doc.numPages}`;
    const page = await doc.getPage(pageNumber);
    if (stale()) return;
    const width = page.getViewport({ scale: 1 }).width;
    const sharp = card.item.w * tableScreenScale(t) * (window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: Math.min(TABLE_PDF_MAX_SCALE, sharp / width) });
    // 그리는 동안 옛 쪽을 지우지 않도록 새 캔버스에 그린 뒤 바꿔 끼운다.
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    card.task?.cancel();
    card.task = page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport });
    await card.task.promise;
    if (!stale()) card.body.replaceChildren(canvas);
  } catch (error) {
    if (error?.name === "RenderingCancelledException" || stale()) return;
    card.body.textContent = "PDF를 열지 못했습니다.";
  }
}

// 이미지·영상은 원본 비율대로 카드를 잡는다. 글·소리는 정해 둔 크기, PDF·그 밖의 파일은 서버 기본 크기.
async function tableCardSize(file) {
  if (/\.html?$/i.test(file.name)) return { w: 640, h: 480 };
  if (TABLE_TEXT_RE.test(file.name)) return { w: 420, h: 360 };
  if (TABLE_AUDIO_RE.test(file.name)) return { w: 360, h: 100 };
  const video = TABLE_VIDEO_RE.test(file.name);
  if (!video && !file.type.startsWith("image/")) return {};
  const fallback = video ? { w: TABLE_CARD_WIDTH, h: 300 } : {}; // 브라우저가 못 읽는 형식이면 기본 크기
  try {
    let width = 0;
    let height = 0;
    if (video) {
      const probe = document.createElement("video");
      probe.preload = "metadata";
      probe.src = URL.createObjectURL(file);
      await new Promise((resolve, reject) => {
        probe.onloadedmetadata = resolve;
        probe.onerror = reject;
      }).finally(() => URL.revokeObjectURL(probe.src));
      ({ videoWidth: width, videoHeight: height } = probe);
    } else {
      const bitmap = await createImageBitmap(file);
      ({ width, height } = bitmap);
      bitmap.close();
    }
    if (!width || !height) return fallback;
    const ratio = Math.min(1, TABLE_CARD_WIDTH / width);
    return { w: Math.round(width * ratio), h: Math.round(height * ratio) + TABLE_HEAD_HEIGHT };
  } catch {
    return fallback;
  }
}

// at(월드 좌표, 기본은 화면 가운데)에 카드 가운데가 오도록 올린다. 여러 개면 조금씩 비껴 쌓는다.
async function addTableFiles(files, at) {
  const t = state.table;
  if (!t?.writable || !files.length) return;
  if (dom.tableAddButton.hidden) {
    setTableStatus("파일을 올릴 권한이 없습니다.", "bad");
    return;
  }
  let { x, y } = at || tableViewCenter(t);
  for (const file of files) {
    if (file.size > CHAT_UPLOAD_MAX) {
      setTableStatus(`${file.name}: 50MB 이하만 올릴 수 있습니다.`, "bad");
      continue;
    }
    try {
      setTableStatus(`${file.name} 올리는 중…`, "muted");
      const size = await tableCardSize(file);
      const result = await uploadChatFile(file, (done) => setTableStatus(`${file.name} ${Math.round(done * 100)}%`, "muted"));
      if (state.table !== t) return;
      sendSocket({ type: "table:add", roomId: t.roomId, url: result.url, name: file.name, x: Math.round(x - (size.w || 420) / 2), y: Math.round(y - (size.h || 200) / 2), ...size });
      x += 30;
      y += 30;
    } catch (error) {
      setTableStatus(error.message || "업로드에 실패했습니다.", "bad");
    }
  }
}

function bindTableEvents() {
  const scroll = dom.tableScroll;
  if (!scroll) return;
  const current = () => (document.body.classList.contains("table-open") ? state.table : null);
  const editable = (target) => target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable]"));
  // 모달 등 보드 밖에 포커스가 있으면 붙여넣기·지우기 단축키를 가로채지 않는다.
  const outside = (target) => target !== document.body && !dom.tablePanel.contains(target);
  // 여기서 TABLE_* 상수를 바로 쓰면 안 된다 — init() 이 파일 위쪽에서 먼저 돌아 아직 초기화 전(TDZ)이다. 테마는 openTableRoom 에서 적용한다.
  dom.tableThemeButton?.addEventListener("click", () => {
    localStorage.setItem(TABLE_THEME_KEY, localStorage.getItem(TABLE_THEME_KEY) === "1" ? "0" : "1");
    applyTableTheme();
  });
  dom.tableZoomIn?.addEventListener("click", () => state.table && zoomTable(state.table, state.table.zoom * 1.25));
  dom.tableZoomOut?.addEventListener("click", () => state.table && zoomTable(state.table, state.table.zoom / 1.25));
  dom.tableZoomLabel?.addEventListener("click", () => state.table && centerTableView(state.table));
  dom.tableAddButton?.addEventListener("click", () => dom.tableFileInput.click());
  dom.tableFileInput?.addEventListener("change", () => {
    addTableFiles([...dom.tableFileInput.files]);
    dom.tableFileInput.value = "";
  });
  dom.tableNoteButton?.addEventListener("click", () => {
    const t = state.table;
    if (!t?.writable) return;
    const center = tableViewCenter(t);
    t.noteOffset = (t.noteOffset + 24) % 144; // 연달아 누르면 조금씩 비껴 붙인다
    addTableNote(t, { x: center.x + t.noteOffset, y: center.y + t.noteOffset });
  });
  dom.tableArrowButton?.addEventListener("click", () => {
    const t = state.table;
    if (t?.writable) setTableTool(t, t.tool === "arrow" ? "select" : "arrow");
  });
  document.getElementById("tableDeleteButton")?.addEventListener("click", () => {
    const t = state.table;
    if (t?.writable && t.selected) removeTableItem(t, t.selected);
  });
  dom.tableRoomName?.addEventListener("click", () => {
    const t = state.table;
    const channel = t && state.channels.find((c) => c.id === t.channelId);
    if (canRenameRoomChannel(channel)) openRoomRenameModal(t.roomId);
  });
  scroll.addEventListener("dragover", (event) => {
    if (state.table?.writable) event.preventDefault();
  });
  scroll.addEventListener("drop", (event) => {
    event.preventDefault();
    const t = state.table;
    if (t) addTableFiles([...event.dataTransfer.files], tableWorldPoint(t, event.clientX, event.clientY));
  });
  // 휠 = 마우스 위치 기준 확대·축소. 트랙패드 핀치는 ctrl+wheel 로 작은 값이 연달아 와서 더 민감하게 받는다.
  scroll.addEventListener("wheel", (event) => {
    const t = state.table;
    if (!t) return;
    const doc = event.target.closest?.(".table-doc-raw, .table-card-body.doc");
    if (doc && !event.ctrlKey && doc.scrollHeight > doc.clientHeight) return; // 글 미리보기는 휠로 스크롤
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    const p = tableLocalPoint(event.clientX, event.clientY);
    zoomTable(t, t.zoom * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
  }, { passive: false });
  // 이미지 붙여넣기 → 카드, 글자 붙여넣기 → 메모지. 입력칸(메모지 쓰는 중 포함)에서는 원래대로 붙여넣는다.
  document.addEventListener("paste", (event) => {
    const t = current();
    if (!t?.writable || editable(event.target) || outside(event.target)) return;
    const files = [...(event.clipboardData?.files || [])];
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!files.length && !text.trim()) return;
    event.preventDefault();
    if (files.length) addTableFiles(files);
    else addTableNote(t, tableViewCenter(t), { text: text.slice(0, 4000) });
  });
  document.addEventListener("keydown", (event) => {
    const t = current();
    if (!t) return;
    if (event.key === "Escape" && event.target.classList?.contains("table-note-text")) {
      event.target.blur();
      return;
    }
    if (editable(event.target) || outside(event.target)) return;
    if (event.key === "Escape") {
      if (t.arrowDraft) finishTableArrow(t, true);
      setTableTool(t, "select");
      selectTableItem(t, "");
    } else if ((event.key === "Delete" || event.key === "Backspace") && t.selected && t.writable) {
      event.preventDefault();
      removeTableItem(t, t.selected);
    }
  });
  scroll.addEventListener("click", (event) => {
    const t = state.table;
    if (!t) return;
    const pageButton = event.target.closest("[data-table-page]");
    if (pageButton) {
      const card = t.cards.get(pageButton.closest(".table-card").dataset.tableItem);
      const page = Math.max(1, Math.min(card.pageCount || 1, card.item.page + Number(pageButton.dataset.tablePage)));
      if (page !== card.item.page) sendTableUpdate(card.item.id, { page });
      return;
    }
    const swatch = event.target.closest("[data-note-color]");
    if (swatch) {
      sendTableUpdate(swatch.closest(".table-card").dataset.tableItem, { color: Number(swatch.dataset.noteColor) });
      return;
    }
    const raw = event.target.closest("[data-table-raw]");
    const rawCard = raw && t.cards.get(raw.dataset.tableRaw);
    if (rawCard) {
      if (rawCard.docText === undefined) return; // 아직 불러오는 중
      rawCard.raw = !rawCard.raw;
      renderTableDoc(rawCard);
      return;
    }
    const memo = event.target.closest("[data-table-memo]");
    if (memo) {
      const card = t.cards.get(memo.dataset.tableMemo);
      if (card) tableDocToMemo(t, card);
      return;
    }
    const remove = event.target.closest("[data-table-remove]");
    if (remove) removeTableItem(t, remove.dataset.tableRemove);
  });
  scroll.addEventListener("change", (event) => {
    // 원문을 고치고 칸을 벗어나면 저장(보기 버튼을 눌러도 먼저 칸을 벗어나므로 여기로 온다)
    if (state.table && event.target.classList.contains("table-doc-raw")) {
      const card = state.table.cards.get(event.target.closest(".table-card").dataset.tableItem);
      if (card && !event.target.readOnly && event.target.value !== card.docText) {
        card.docText = event.target.value;
        saveTableDoc(card);
      }
      return;
    }
    if (!state.table || !event.target.classList.contains("table-note-size")) return;
    sendTableUpdate(event.target.closest(".table-card").dataset.tableItem, { size: Number(event.target.value) });
  });
  const noteOf = (target) => target.classList?.contains("table-note-text") && state.table?.cards.get(target.closest(".table-card").dataset.tableItem);
  scroll.addEventListener("input", (event) => {
    const card = noteOf(event.target);
    if (!card) return;
    flushTableNoteText(card);
    fitTableNoteText(card);
  });
  scroll.addEventListener("compositionstart", (event) => {
    const card = noteOf(event.target);
    if (card) card.composing = true;
  });
  scroll.addEventListener("compositionend", (event) => {
    const card = noteOf(event.target);
    if (!card) return;
    card.composing = false;
    for (const message of card.queue.splice(0)) applyTableNoteText(card, message);
    flushTableNoteText(card);
  });
  scroll.addEventListener("focusout", (event) => {
    const card = noteOf(event.target);
    if (!card) return;
    card.text.readOnly = true;
    renderTableNoteView(card);
  });
  // 빈 곳 더블클릭 = 새 메모지(메모지는 한 번 누르면 바로 쓴다).
  scroll.addEventListener("dblclick", (event) => {
    const t = state.table;
    // 휜 화살표 더블클릭 = 곧게 펴기
    const arrowId = event.target.closest(".table-arrow")?.dataset.tableItem;
    if (t?.writable && arrowId && t.cards.get(arrowId)?.item.bend) {
      sendTableUpdate(arrowId, { bend: null });
      return;
    }
    if (!t?.writable || t.tool !== "select" || event.target.closest(".table-card, .table-arrow, .table-snap")) return;
    addTableNote(t, tableWorldPoint(t, event.clientX, event.clientY));
  });
  // 두 손가락 = 핀치 확대·화면 이동(터치만 — 마우스·펜은 그대로). pinch 는 시작할 때 배율·손가락 거리·가운데 아래 월드 점.
  const touches = new Map(); // pointerId -> { x, y } (화면 좌표)
  let pinch = null;
  const touchPair = () => {
    const [a, b] = [...touches.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: tableLocalPoint((a.x + b.x) / 2, (a.y + b.y) / 2) };
  };
  const untouch = (event) => {
    if (!touches.delete(event.pointerId) || touches.size >= 2 || !pinch) return;
    pinch = null;
    if (state.table) rerenderTablePdfs(state.table);
  };
  scroll.addEventListener("pointerdown", (event) => {
    const t = state.table;
    if (!t) return;
    if (event.pointerType === "touch") {
      if (event.isPrimary) { touches.clear(); pinch = null; } // 놓친 pointerup 이 남긴 손가락 정리
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size >= 2) {
        if (!pinch && touches.size === 2) {
          finish({ type: "pointercancel" }); // 첫 손가락의 화면 이동·끌기·화살표 그리기는 여기서 끝낸다
          showTableSnap(t, null);
          const { d, mid } = touchPair();
          pinch = { d, zoom: t.zoom, x: (mid.x - t.panX) / t.zoom, y: (mid.y - t.panY) / t.zoom };
        }
        event.preventDefault();
        return;
      }
    }
    // 보드를 누르면 포커스를 보드로 가져온다 — 쓰던 메모지는 끝나고, 붙여넣기·Delete 키가 보드로 온다.
    if (!editable(event.target)) scroll.focus({ preventScroll: true });
    // 화살표 끝을 누르면 (고르지 않았어도) 그 끝을 다시 붙이기 — 같은 자리의 연결점 점보다 먼저
    const near = event.button === 0 && t.writable && t.tool === "select" ? tableArrowEndNear(t, event) : null;
    const onItem = near?.card.el || event.target.closest(".table-card, .table-arrow");
    const dot = !near && event.target.closest(".table-snap.hover i");
    if (event.button === 0 && t.writable && (t.tool === "arrow" || dot)) {
      // 화살표 그리기: 화살표 도구로 아무 데서나, 또는 카드에 마우스를 올리면 나오는 연결점을 눌러 끌어서
      const from = dot ? { id: t.snapEl.dataset.target, a: Number(dot.dataset.anchor) } : tableArrowEndAt(t, event);
      const draft = buildTableArrow({ id: "", kind: "arrow", from, to: from, z: 1e9 });
      draft.el.classList.add("draft");
      dom.tableStage.append(draft.el);
      t.arrowDraft = draft;
      placeTableArrow(draft);
      showTableSnap(t, from);
      scroll.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    showTableSnap(t, null); // 끌거나 화면을 옮기는 동안은 연결점을 숨긴다
    if (event.button === 1 || (event.button === 0 && t.tool === "select" && !onItem)) {
      // 빈 곳(또는 휠 버튼) 끌기 = 화면 이동
      if (event.button === 0) selectTableItem(t, "");
      t.pan = { x: event.clientX, y: event.clientY, panX: t.panX, panY: t.panY, k: tableViewRatio() };
      scroll.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || !onItem) return;
    selectTableItem(t, onItem.dataset.tableItem);
    const card = t.cards.get(onItem.dataset.tableItem);
    if (!card || !t.writable) return;
    if (card.item.kind === "arrow") {
      // 끝 손잡이 = 그 끝을 다른 곳에 다시 붙이기. 선 = 화살표 옮기기(카드에 붙은 끝은 그대로),
      // 양끝이 다 카드에 붙어 있으면 붙은 채로 휘기.
      const { from, to, bend } = card.item;
      t.drag = { card, end: near?.end || event.target.closest("[data-arrow-end]")?.dataset.arrowEnd || "", startX: event.clientX, startY: event.clientY, from, to, bend, moved: false };
      card.el.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.target.closest("button, a, select") || (event.target === card.text && !card.text.readOnly)) return;
    const resize = event.target.closest(".table-card-resize");
    if (card.item.kind !== "note" && !resize && !event.target.closest(".table-card-head")) return;
    const { x, y, w, h } = card.item;
    // 메모지는 글자 부분을 눌렀을 때만 쓰기로 들어간다(보기 화면은 글 높이만큼이라 그 아래 빈 곳은 끌기·고르기만).
    const onText = Boolean(card.text) && card.text.readOnly && event.clientY <= card.view.getBoundingClientRect().bottom;
    t.drag = { card, resize: Boolean(resize), onText, startX: event.clientX, startY: event.clientY, x, y, w, h, sentAt: 0, moved: false };
    card.el.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  scroll.addEventListener("pointermove", (event) => {
    const t = state.table;
    if (!t) return;
    // 내 마우스 위치를 같은 보드를 보는 사람에게(초당 20번까지)
    if (t.loaded && event.timeStamp - t.cursorSentAt > 50) {
      t.cursorSentAt = event.timeStamp;
      const p = tableWorldPoint(t, event.clientX, event.clientY);
      sendSocket({ type: "table:cursor", roomId: t.roomId, x: Math.round(p.x), y: Math.round(p.y) });
    }
    if (touches.has(event.pointerId)) touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch) {
      if (touches.size < 2) return;
      const { d, mid } = touchPair();
      t.zoom = Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, pinch.zoom * d / pinch.d));
      t.panX = mid.x - pinch.x * t.zoom;
      t.panY = mid.y - pinch.y * t.zoom;
      applyTableView(t); // PDF 선명도는 손을 뗄 때 한 번
      return;
    }
    if (t.pan) {
      t.panX = t.pan.panX + (event.clientX - t.pan.x) / t.pan.k;
      t.panY = t.pan.panY + (event.clientY - t.pan.y) / t.pan.k;
      applyTableView(t);
      return;
    }
    if (t.arrowDraft) {
      const { item } = t.arrowDraft;
      item.to = tableArrowEndAt(t, event, item.from.id);
      showTableSnap(t, item.to);
      placeTableArrow(t.arrowDraft);
      return;
    }
    const drag = t.drag;
    if (!drag) {
      // 그리기 전에도 연결점을 보여 준다. 고르기 도구에서는 그 점을 눌러 끌면 바로 화살표가 된다.
      const end = t.writable ? tableArrowEndAt(t, event) : null;
      if (t.tool === "arrow") showTableSnap(t, end);
      else showTableSnap(t, end?.id ? { id: end.id } : null, true);
      return;
    }
    // 누를 때 손이 조금 떨린 건 끌기가 아니다(메모지 누르면 쓰기·화살표 고르기가 그대로 되게).
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    const scale = tableScreenScale(t);
    const dx = (event.clientX - drag.startX) / scale;
    const dy = (event.clientY - drag.startY) / scale;
    const { item } = drag.card;
    if (item.kind === "arrow") {
      if (drag.end) {
        item[drag.end] = tableArrowEndAt(t, event, item[drag.end === "from" ? "to" : "from"].id);
        showTableSnap(t, item[drag.end]);
      } else if (drag.from.id && drag.to.id) {
        item.bend = { x: Math.round((drag.bend?.x || 0) + dx), y: Math.round((drag.bend?.y || 0) + dy) };
      } else {
        const move = (end) => (end.id ? end : { x: Math.round(end.x + dx), y: Math.round(end.y + dy) });
        item.from = move(drag.from);
        item.to = move(drag.to);
      }
      drag.moved = true;
      placeTableArrow(drag.card); // 화살표는 손을 뗄 때 한 번만 보낸다
      return;
    }
    // Shift 를 누르고 있을 때만 배경 격자 점에 맞춘다(크기 조절은 오른쪽·아래 모서리를). 점은 칸 가운데라 반 칸 비켜 있다.
    const half = TABLE_GRID / 2;
    const snap = (v) => (event.shiftKey ? Math.round((v - half) / TABLE_GRID) * TABLE_GRID + half : Math.round(v));
    if (drag.resize) {
      item.w = Math.max(TABLE_CARD_MIN, snap(drag.x + drag.w + dx) - drag.x);
      item.h = Math.max(TABLE_CARD_MIN, snap(drag.y + drag.h + dy) - drag.y);
    } else {
      item.x = snap(drag.x + dx);
      item.y = snap(drag.y + dy);
    }
    drag.moved = true;
    placeTableCard(drag.card);
    const now = Date.now();
    if (now - drag.sentAt < TABLE_SEND_THROTTLE) return;
    drag.sentAt = now;
    sendTableUpdate(item.id, { x: item.x, y: item.y, w: item.w, h: item.h });
  });
  const finish = (event) => {
    const t = state.table;
    if (!t) return;
    t.pan = null;
    if (t.arrowDraft) {
      finishTableArrow(t, event.type === "pointercancel");
      return;
    }
    if (!t.drag) return;
    const { card, moved, resize, onText } = t.drag;
    t.drag = null;
    showTableSnap(t, null);
    const { item } = card;
    if (!moved) {
      if (onText && !resize && event.type === "pointerup") editTableNote(card); // 글자를 누르면 쓰기(끌면 옮기기)
      return;
    }
    // 마지막 위치 확정(서버 메아리로 맨 앞으로 올라온다)
    sendTableUpdate(item.id, item.kind === "arrow" ? { from: item.from, to: item.to, bend: item.bend || null } : { x: item.x, y: item.y, w: item.w, h: item.h });
  };
  scroll.addEventListener("pointerleave", () => {
    const t = state.table;
    if (t?.loaded) sendSocket({ type: "table:cursor", roomId: t.roomId, leave: true });
    if (t && !t.arrowDraft && !t.drag) showTableSnap(t, null);
  });
  scroll.addEventListener("pointerup", finish);
  scroll.addEventListener("pointercancel", finish);
  scroll.addEventListener("pointerup", untouch);
  scroll.addEventListener("pointercancel", untouch);
}

// ===== 전역 로그 =====
// 채널 단위 이벤트 타임라인(읽기 전용). 서버가 통화 입/퇴장·그림판 참여·메모 편집·채널 참여를 기록하고,
// 로그방을 보고 있으면 새 이벤트가 실시간으로 내려온다. 로그는 방이 아니라 채널에 종속된다.
const LOG_MAX_ENTRIES = 500;

function openLogRoom(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found) return;
  if (state.activeLog?.roomId === roomId) {
    document.body.classList.add("log-open");
    return;
  }
  // 이 방에 저장해 둔 검색·정렬·날짜접기 설정이 있으면 복원한다.
  const saved = (state.logPrefs && state.logPrefs[roomId]) || null;
  state.activeLog = {
    roomId,
    channelId: found.channel.id,
    name: found.room.name,
    entries: [],
    filter: normalizeLogFilter(saved && saved.filter),
    sort: saved && saved.sort === "desc" ? "desc" : "asc", // 오래된순(기본)/최신순
    collapsedDays: new Set(Array.isArray(saved && saved.collapsedDays) ? saved.collapsedDays : []),
  };
  applyLogFilterInputs();
  if (dom.logFilterSort) dom.logFilterSort.value = state.activeLog.sort;
  // 저장된 검색 조건이 있으면 검색바를 자동으로 펼쳐 보여준다(포커스는 뺏지 않음).
  if (logHasActiveFilter()) {
    if (dom.logFilters) dom.logFilters.hidden = false;
    dom.logSearchToggle?.classList.add("active");
  }
  document.body.classList.add("log-open");
  if (dom.logRoomName) dom.logRoomName.textContent = found.room.name;
  if (dom.logSubtitle) dom.logSubtitle.textContent = found.channel.name;
  if (dom.logList) dom.logList.innerHTML = '<li class="log-empty">불러오는 중…</li>';
  sendSocket({ type: "log:open", roomId });
  renderRooms();
}

function closeLogView() {
  if (!state.activeLog) return;
  sendSocket({ type: "log:close" });
  state.activeLog = null;
  document.body.classList.remove("log-open");
  renderRooms();
}

// 채널 목록 갱신 후, 보고 있던 로그방이 사라졌거나 이름이 바뀌었는지 확인.
function verifyActiveLog() {
  if (!state.activeLog) return;
  const found = findRoomInChannels(state.activeLog.roomId);
  if (!found || found.room.type !== "log") { closeLogView(); return; }
  state.activeLog.name = found.room.name;
  state.activeLog.channelId = found.channel.id;
  if (dom.logRoomName) dom.logRoomName.textContent = found.room.name;
  if (dom.logSubtitle) dom.logSubtitle.textContent = found.channel.name;
}

function handleLogHistory(message) {
  if (!state.activeLog || state.activeLog.roomId !== message.roomId) return;
  state.activeLog.entries = Array.isArray(message.entries) ? message.entries : [];
  updateLogFilterOptions();
  renderLogEntries();
  scrollLogToNewest();
}

function handleLogEntry(message) {
  if (!state.activeLog || state.activeLog.channelId !== message.channelId) return;
  const entry = message.entry;
  if (!entry || !entry.id) return;
  const list = state.activeLog.entries;
  if (list.some((e) => e.id === entry.id)) return; // 중복 수신 방지
  const stick = logIsNearNewest();
  list.push(entry);
  if (list.length > LOG_MAX_ENTRIES) list.splice(0, list.length - LOG_MAX_ENTRIES);
  updateLogFilterOptions();
  renderLogEntries();
  if (stick && !logHasActiveFilter()) scrollLogToNewest();
}

// 이벤트 종류별 아이콘 + 설명 문구. name/roomName 은 반드시 이스케이프해서 넣는다.
function formatLogEntry(entry) {
  const name = escapeHtmlText(entry.name || "누군가");
  const room = escapeHtmlText(entry.roomName || "");
  const by = escapeHtmlText(entry.byName || "대표자");
  switch (entry.type) {
    case "voice-join":
      return { icon: "🔊", html: `<b>${name}</b>님이 <b>${room}</b> 통화방에 입장했습니다.` };
    case "voice-leave":
      return { icon: "👋", html: `<b>${name}</b>님이 <b>${room}</b> 통화방에서 나갔습니다.` };
    case "draw-join":
      return { icon: "🎨", html: `<b>${name}</b>님이 그림판 <b>${room}</b>에 참여했습니다.` };
    case "memo-edit":
      return { icon: "📝", html: `<b>${name}</b>님이 메모장 <b>${room}</b>을 편집했습니다.` };
    case "member-join":
      return { icon: "➕", html: `<b>${name}</b>님이 채널에 참여했습니다.` };
    case "force-mute":
      return { icon: "🔇", html: `<b>${by}</b>님이 <b>${name}</b>님을 음소거했습니다.` };
    case "voice-kick":
      return { icon: "🚪", html: `<b>${by}</b>님이 <b>${name}</b>님을 <b>${room}</b>에서 내보냈습니다.` };
    default:
      return { icon: "•", html: `<b>${name}</b>님의 활동` };
  }
}

function renderLogEntries() {
  if (!dom.logList) return;
  const log = state.activeLog;
  const allEntries = log?.entries || [];
  if (!allEntries.length) {
    dom.logList.innerHTML = '<li class="log-empty">아직 기록된 활동이 없습니다.</li>';
    updateLogFilterCount(0, 0);
    return;
  }
  const filter = log.filter || (log.filter = { q: "", user: "", room: "", date: "" });
  const collapsed = log.collapsedDays || (log.collapsedDays = new Set());
  const active = logHasActiveFilter();
  const filtered = active ? allEntries.filter((e) => logMatchesFilter(e, filter)) : allEntries;
  updateLogFilterCount(filtered.length, allEntries.length);

  if (!filtered.length) {
    dom.logList.innerHTML = '<li class="log-empty">검색 결과가 없습니다.</li>';
    return;
  }

  // 정렬: 오래된순(asc, 기본) 또는 최신순(desc). 서버는 항상 오래된순으로 내려준다.
  const desc = log.sort === "desc";
  const entries = [...filtered].sort((a, b) =>
    desc ? (Number(b.at) || 0) - (Number(a.at) || 0) : (Number(a.at) || 0) - (Number(b.at) || 0));

  // 같은 날짜끼리 묶는다(날짜 헤더 하나로 접었다 폈다).
  const groups = [];
  let cur = null;
  for (const entry of entries) {
    const key = logDayKey(entry.at);
    if (!cur || cur.key !== key) {
      cur = { key, label: logDayLabel(entry.at), items: [] };
      groups.push(cur);
    }
    cur.items.push(entry);
  }

  const frag = document.createDocumentFragment();
  for (const g of groups) {
    const isCollapsed = collapsed.has(g.key);
    const dayLi = document.createElement("li");
    dayLi.className = "log-day" + (isCollapsed ? " collapsed" : "");
    dayLi.dataset.day = g.key;
    const toggle = document.createElement("button");
    toggle.className = "log-day-toggle";
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    const arrow = document.createElement("span");
    arrow.className = "log-day-arrow";
    arrow.textContent = "▾";
    arrow.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "log-day-label";
    label.textContent = g.label;
    const count = document.createElement("span");
    count.className = "log-day-count";
    count.textContent = String(g.items.length);
    toggle.append(arrow, label, count);
    dayLi.append(toggle);
    frag.append(dayLi);
    if (isCollapsed) continue;
    for (const entry of g.items) {
      const { icon, html } = formatLogEntry(entry);
      const li = document.createElement("li");
      li.className = "log-entry";
      li.dataset.day = g.key;
      const ic = document.createElement("span");
      ic.className = "log-entry-icon";
      ic.textContent = icon;
      const body = document.createElement("span");
      body.className = "log-entry-body";
      body.innerHTML = html;
      const time = document.createElement("span");
      time.className = "log-entry-time";
      time.textContent = logTime(entry.at);
      li.append(ic, body, time);
      frag.append(li);
    }
  }
  dom.logList.innerHTML = "";
  dom.logList.append(frag);
}

// ── 로그 검색·필터 ─────────────────────────
// 서버는 채널의 전체 history 를 한 번에 내려주므로 검색·필터·접기는 모두 클라이언트에서 처리한다.
function logHasActiveFilter() {
  const f = state.activeLog?.filter;
  return !!(f && (f.q.trim() || f.user || f.room || f.date));
}

function logMatchesFilter(entry, f) {
  if (f.date && logDayKey(entry.at) !== f.date) return false;         // 날짜별
  if (f.user && (entry.name || "") !== f.user) return false;          // 유저별
  if (f.room && (entry.roomName || "") !== f.room) return false;      // 방별
  const q = f.q.trim().toLowerCase();                                 // 자유 검색
  if (q && !logSearchHaystack(entry).includes(q)) return false;
  return true;
}

// 이름·방·설명 문구를 한 문자열로 합쳐 검색 대상으로 삼는다(HTML 태그 제거).
function logSearchHaystack(entry) {
  const { html } = formatLogEntry(entry);
  const text = html.replace(/<[^>]*>/g, " ");
  return [entry.name, entry.roomName, entry.byName, text].filter(Boolean).join(" ").toLowerCase();
}

// 타임스탬프 → 로컬 달력 날짜 키(YYYY-MM-DD). date input 값과 동일한 형식이라 그대로 비교 가능.
function logDayKey(ts) {
  const d = new Date(Number(ts) || 0);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// 유저·방 드롭다운을 현재 history 에 등장한 값으로 채운다(선택값은 최대한 유지).
function updateLogFilterOptions() {
  const log = state.activeLog;
  if (!log) return;
  const users = new Set();
  const rooms = new Set();
  for (const e of log.entries || []) {
    if (e.name) users.add(e.name);
    if (e.roomName) rooms.add(e.roomName);
  }
  const byKo = (a, b) => a.localeCompare(b, "ko");
  // 저장된 필터 값(log.filter)을 우선 반영해 셀렉트를 채운다(값이 아직 목록에 없으면 "").
  fillLogSelect(dom.logFilterUser, [...users].sort(byKo), "모든 유저", log.filter?.user || "");
  fillLogSelect(dom.logFilterRoom, [...rooms].sort(byKo), "모든 방", log.filter?.room || "");
  // 선택했던 값이 목록에서 사라졌으면 필터 상태도 셀렉트에 맞춰 정리한다.
  if (log.filter) {
    if (dom.logFilterUser) log.filter.user = dom.logFilterUser.value;
    if (dom.logFilterRoom) log.filter.room = dom.logFilterRoom.value;
  }
}

function fillLogSelect(sel, values, allLabel, desired) {
  if (!sel) return;
  const prev = desired != null ? desired : sel.value;
  sel.innerHTML = "";
  const opt0 = document.createElement("option");
  opt0.value = "";
  opt0.textContent = allLabel;
  sel.append(opt0);
  for (const v of values) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = v;
    sel.append(o);
  }
  sel.value = values.includes(prev) ? prev : "";
}

function updateLogFilterCount(shown, total) {
  if (!dom.logFilterCount) return;
  dom.logFilterCount.textContent = logHasActiveFilter() ? `${total}개 중 ${shown}개 표시` : "";
}

function clearLogFilterInputs() {
  if (dom.logSearchInput) dom.logSearchInput.value = "";
  if (dom.logSearchClear) dom.logSearchClear.hidden = true;
  if (dom.logFilterUser) dom.logFilterUser.value = "";
  if (dom.logFilterRoom) dom.logFilterRoom.value = "";
  if (dom.logFilterDate) dom.logFilterDate.value = "";
  if (dom.logFilterCount) dom.logFilterCount.textContent = "";
}

// 저장된 필터 값을 입력창에 반영(유저/방 셀렉트는 옵션이 채워진 뒤 updateLogFilterOptions 가 마무리).
function applyLogFilterInputs() {
  const f = state.activeLog?.filter || { q: "", user: "", room: "", date: "" };
  if (dom.logSearchInput) dom.logSearchInput.value = f.q || "";
  if (dom.logSearchClear) dom.logSearchClear.hidden = !f.q;
  if (dom.logFilterUser) dom.logFilterUser.value = f.user || "";
  if (dom.logFilterRoom) dom.logFilterRoom.value = f.room || "";
  if (dom.logFilterDate) dom.logFilterDate.value = f.date || "";
  if (dom.logFilterCount) dom.logFilterCount.textContent = "";
}

// 저장된 값이 깨져 있어도 항상 온전한 필터 객체를 돌려준다.
function normalizeLogFilter(f) {
  return {
    q: typeof f?.q === "string" ? f.q : "",
    user: typeof f?.user === "string" ? f.user : "",
    room: typeof f?.room === "string" ? f.room : "",
    date: typeof f?.date === "string" ? f.date : "",
  };
}

// 현재 로그방의 검색·정렬·날짜접기 상태를 방별로 저장(localStorage 영속).
function persistActiveLog() {
  const log = state.activeLog;
  if (!log || !log.roomId) return;
  const all = state.logPrefs || (state.logPrefs = {});
  all[log.roomId] = {
    filter: normalizeLogFilter(log.filter),
    sort: log.sort === "desc" ? "desc" : "asc",
    collapsedDays: [...(log.collapsedDays || [])],
  };
  try { localStorage.setItem("accordLogPrefs", JSON.stringify(all)); } catch {}
}

function setLogFilter(key, value) {
  const log = state.activeLog;
  if (!log) return;
  if (!log.filter) log.filter = { q: "", user: "", room: "", date: "" };
  log.filter[key] = value;
  persistActiveLog();
  renderLogEntries();
}

function toggleLogFilters(force) {
  if (!dom.logFilters) return;
  const show = typeof force === "boolean" ? force : dom.logFilters.hidden;
  dom.logFilters.hidden = !show;
  dom.logSearchToggle?.classList.toggle("active", show);
  if (show) dom.logSearchInput?.focus();
}

function resetLogFilters() {
  const log = state.activeLog;
  if (!log) return;
  log.filter = { q: "", user: "", room: "", date: "" };
  clearLogFilterInputs();
  persistActiveLog();
  renderLogEntries();
}

function bindLogEvents() {
  dom.logSearchToggle?.addEventListener("click", () => toggleLogFilters());
  dom.logSearchInput?.addEventListener("input", () => {
    const v = dom.logSearchInput.value;
    if (dom.logSearchClear) dom.logSearchClear.hidden = !v;
    setLogFilter("q", v);
  });
  dom.logSearchClear?.addEventListener("click", () => {
    dom.logSearchInput.value = "";
    dom.logSearchClear.hidden = true;
    setLogFilter("q", "");
    dom.logSearchInput.focus();
  });
  dom.logFilterUser?.addEventListener("change", () => setLogFilter("user", dom.logFilterUser.value));
  dom.logFilterRoom?.addEventListener("change", () => setLogFilter("room", dom.logFilterRoom.value));
  dom.logFilterDate?.addEventListener("change", () => setLogFilter("date", dom.logFilterDate.value));
  dom.logFilterSort?.addEventListener("change", () => {
    if (!state.activeLog) return;
    state.activeLog.sort = dom.logFilterSort.value === "desc" ? "desc" : "asc";
    persistActiveLog();
    renderLogEntries();
    scrollLogToNewest();
  });
  dom.logFilterReset?.addEventListener("click", resetLogFilters);
  // 날짜 헤더의 화살표 클릭 → 그날 로그 접기/펴기.
  dom.logList?.addEventListener("click", (event) => {
    const toggle = event.target?.closest?.(".log-day-toggle");
    if (!toggle) return;
    const key = toggle.closest(".log-day")?.dataset.day;
    if (!key || !state.activeLog) return;
    const set = state.activeLog.collapsedDays || (state.activeLog.collapsedDays = new Set());
    if (set.has(key)) set.delete(key);
    else set.add(key);
    persistActiveLog();
    renderLogEntries();
  });
}

function logTime(ts) {
  const d = new Date(Number(ts) || 0);
  return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function logDayLabel(ts) {
  const d = new Date(Number(ts) || 0);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, today)) return "오늘";
  if (sameDay(d, yesterday)) return "어제";
  return d.toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
}

// 정렬 방향에 따라 "가장 최근" 쪽으로 스크롤(오래된순=아래, 최신순=위).
function scrollLogToNewest() {
  if (!dom.logScroll) return;
  dom.logScroll.scrollTop = state.activeLog?.sort === "desc" ? 0 : dom.logScroll.scrollHeight;
}

function logIsNearNewest() {
  const el = dom.logScroll;
  if (!el) return true;
  if (state.activeLog?.sort === "desc") return el.scrollTop < 80;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

// ===== 다이렉트 메시지(DM) =====
// 채널과 별개인 1:1 대화. 유저 코드(#XXXX)로 상대를 찾고, 메인 영역을 DM 패널로 전환한다.
const DM_GROUP_GAP = 5 * 60 * 1000;

function dmUnreadTotal() {
  return Object.values(state.dm.unread).reduce((a, b) => a + (b || 0), 0);
}

function openDmMode() {
  dom.layout?.classList.remove("mobile-rooms-open");
  dom.toggleRoomsButton?.setAttribute("aria-pressed", "false");
  // 좁은 화면에서 멤버 드로어(프로필 카드 → DM 보내기)가 DM 위에 남지 않게 닫는다.
  if (dom.layout?.classList.contains("mobile-members-open")) {
    dom.layout.classList.remove("mobile-members-open");
    dom.toggleMembersButton?.setAttribute("aria-pressed", "false");
  }
  state.dm.open = true;
  // 다른 채널 패널은 닫되 통화(WebRTC)는 유지된다.
  closeChatView();
  closeMemoView();
  closeDrawView();
  closeTableView();
  closeLogView();
  document.body.classList.add("dm-open");
  renderChannelRail();
  sendSocket({ type: "dm:list" });
  renderDmThreads();
  if (state.dm.activeUserId) openDmConversation(state.dm.activeUserId);
  else showDmEmpty();
}

function closeDmMode() {
  if (!state.dm.open) return;
  state.dm.open = false;
  document.body.classList.remove("dm-open");
  sendSocket({ type: "dm:close" }); // 닫은 뒤 오는 DM 은 안 읽음으로 남는다
  if (dom.dmNewRow) dom.dmNewRow.hidden = true;
  renderChannelRail();
}

function showDmEmpty() {
  dom.dmPanel?.classList.remove("mobile-conv-open");
  if (dom.dmConvHead) dom.dmConvHead.hidden = true;
  if (dom.dmComposer) dom.dmComposer.hidden = true;
  if (dom.dmEmpty) dom.dmEmpty.hidden = false;
  if (dom.dmMessages) dom.dmMessages.innerHTML = "";
  placeCallCapsule(); // 제목 줄이 사라졌으니 캡슐 위치를 다시 잡는다
}

function renderDmThreads() {
  if (!dom.dmThreadList) return;
  dom.dmThreadList.innerHTML = "";
  if (!state.dm.threads.length) {
    const li = document.createElement("li");
    li.className = "dm-thread-empty";
    li.textContent = "아직 대화가 없습니다.";
    dom.dmThreadList.append(li);
    return;
  }
  for (const t of state.dm.threads) {
    const li = document.createElement("li");
    li.className = "dm-thread" + (t.userId === state.dm.activeUserId ? " active" : "");
    li.dataset.dmUser = t.userId;
    const av = document.createElement("span");
    av.className = "dm-thread-avatar";
    setAvatar(av, t.partner);
    const body = document.createElement("div");
    body.className = "dm-thread-body";
    const nameEl = document.createElement("div");
    nameEl.className = "dm-thread-name";
    nameEl.textContent = t.partner?.displayName || "유저";
    const preview = document.createElement("div");
    preview.className = "dm-thread-preview";
    preview.textContent = t.lastText || "";
    body.append(nameEl, preview);
    li.append(av, body);
    const unread = state.dm.unread[t.userId] || 0;
    if (unread > 0 && t.userId !== state.dm.activeUserId) {
      const badge = document.createElement("span");
      badge.className = "dm-thread-unread";
      badge.textContent = unread > 99 ? "99+" : String(unread);
      li.append(badge);
    }
    dom.dmThreadList.append(li);
  }
}

function openDmConversation(userId) {
  if (!userId) return;
  dom.dmPanel?.classList.add("mobile-conv-open"); // 920px 이하에서만 효과 — 태블릿을 돌려 좁아져도 대화창이 남게
  state.dm.activeUserId = userId;
  delete state.dm.unread[userId];
  state.dm.messages = [];
  if (dom.dmEmpty) dom.dmEmpty.hidden = true;
  if (dom.dmMessages) dom.dmMessages.innerHTML = '<p class="dm-loading">불러오는 중…</p>';
  const t = state.dm.threads.find((x) => x.userId === userId);
  if (t) setDmHeader(t.partner);
  else if (state.dm.partner?.id === userId) setDmHeader(state.dm.partner);
  if (dom.dmComposer) dom.dmComposer.hidden = false;
  sendSocket({ type: "dm:open", userId });
  renderDmThreads();
  renderChannelRail();
  if (!isMobileWeb()) dom.dmInput?.focus();
}

function setDmHeader(partner) {
  if (!partner) return;
  state.dm.partner = partner;
  rememberUserProfile(partner);
  if (dom.dmConvHead) dom.dmConvHead.hidden = false;
  placeCallCapsule();
  if (dom.dmConvName) dom.dmConvName.textContent = partner.displayName || "유저";
  if (dom.dmConvCode) dom.dmConvCode.textContent = "#" + (partner.code || "----");
  if (dom.dmConvAvatar) setAvatar(dom.dmConvAvatar, partner);
}

function handleDmThreads(message) {
  state.dm.threads = message.threads || [];
  const viewing = state.dm.open ? state.dm.activeUserId : "";
  state.dm.unread = {};
  for (const t of state.dm.threads) if (t.unread > 0 && t.userId !== viewing) state.dm.unread[t.userId] = t.unread;
  if (state.dm.open) renderDmThreads();
  renderChannelRail();
  updateDmReadMark();
}

// 내가 보낸 마지막 메시지 밑에 상대가 읽었는지 표시한다(서버가 준 상대의 마지막 읽은 시각 기준).
function updateDmReadMark() {
  if (!dom.dmMessages) return;
  dom.dmMessages.querySelector(".dm-read-mark")?.remove();
  const myId = state.auth.user?.id;
  const last = state.dm.messages[state.dm.messages.length - 1];
  if (!last || last.userId !== myId) return;
  const readAt = state.dm.threads.find((t) => t.userId === state.dm.activeUserId)?.partnerReadAt || 0;
  if (readAt < last.at) return;
  const line = dom.dmMessages.querySelector(`.dm-msg-line[data-msg-id="${CSS.escape(last.id)}"]`);
  if (!line) return;
  const mark = document.createElement("span");
  mark.className = "dm-read-mark";
  mark.textContent = "읽음";
  line.after(mark);
}

function handleDmHistory(message) {
  if (message.userId !== state.dm.activeUserId) return;
  if (message.partner) setDmHeader(message.partner);
  state.dm.messages = message.messages || [];
  renderDmMessages();
  scrollDmToBottom();
}

function handleIncomingDm(message) {
  const users = message.users || [];
  const myId = state.auth.user?.id;
  const partnerId = users.find((u) => u !== myId) || "";
  if (!partnerId) return;
  const isActive = state.dm.open && state.dm.activeUserId === partnerId;
  if (isActive) {
    state.dm.messages.push(message.message);
    renderDmMessages();
    scrollDmToBottom();
  } else if (message.message.userId !== myId) {
    state.dm.unread[partnerId] = (state.dm.unread[partnerId] || 0) + 1;
    playUiSound("dm");
    renderChannelRail();
    if (state.dm.open) renderDmThreads();
  }
}

function handleDmDeleted(message) {
  const users = message.users || [];
  const myId = state.auth.user?.id;
  const partnerId = users.find((u) => u !== myId) || "";
  if (state.dm.open && state.dm.activeUserId === partnerId) {
    state.dm.messages = state.dm.messages.filter((m) => m.id !== message.msgId);
    renderDmMessages();
  }
}

function handleDmUser(message) {
  const u = message.user;
  if (!u) return;
  state.dm.partner = u;
  if (dom.dmNewRow) dom.dmNewRow.hidden = true;
  if (dom.dmCodeInput) dom.dmCodeInput.value = "";
  setDmFindMsg("");
  openDmConversation(u.id);
}

function handleDmError(message) {
  if (message.action === "find") { setDmFindMsg(message.message || "찾을 수 없습니다."); return; }
  setMessage(message.message || "DM 오류가 발생했습니다.");
}

function setDmFindMsg(text) {
  if (dom.dmFindMsg) dom.dmFindMsg.textContent = text || "";
}

function sendDmText() {
  const userId = state.dm.activeUserId;
  if (!userId || !dom.dmInput) return;
  const text = dom.dmInput.value.trim();
  if (!text) return;
  sendSocket({ type: "dm:send", userId, text });
  dom.dmInput.value = "";
  autoResizeDmInput();
}

function renderDmMessages() {
  if (!dom.dmMessages) return;
  dom.dmMessages.innerHTML = "";
  const myId = state.auth.user?.id;
  let prev = null;
  let currentBody = null;
  for (const msg of state.dm.messages) {
    const grouped = prev && prev.userId === msg.userId && (msg.at - prev.at) < DM_GROUP_GAP;
    // 묶이지 않은 첫 메시지마다 아바타 + 이름/시간 헤더를 가진 그룹을 새로 만든다(채팅과 동일한 형태).
    if (!grouped) {
      const group = document.createElement("div");
      group.className = "dm-group" + (msg.userId === myId ? " mine" : "");
      const avatar = document.createElement("span");
      avatar.className = "dm-avatar profile-link";
      avatar.dataset.profileUser = msg.userId || "";
      setAvatar(avatar, lookupUserProfile(msg.userId, { displayName: msg.name }));
      currentBody = document.createElement("div");
      currentBody.className = "dm-group-body";
      const head = document.createElement("div");
      head.className = "dm-msg-head";
      const nameEl = document.createElement("b");
      nameEl.className = "profile-link";
      nameEl.dataset.profileUser = msg.userId || "";
      nameEl.textContent = msg.name || "유저";
      const time = document.createElement("span");
      time.textContent = formatChatTime(msg.at);
      head.append(nameEl, time);
      currentBody.append(head);
      group.append(avatar, currentBody);
      dom.dmMessages.append(group);
    }
    currentBody.append(renderDmMessageLine(msg, myId));
    prev = msg;
  }
  updateDmReadMark();
}

function renderDmMessageLine(msg, myId) {
  const line = document.createElement("div");
  line.className = "dm-msg-line";
  line.dataset.msgId = msg.id;
  const text = document.createElement("span");
  text.className = "dm-msg-text";
  text.textContent = msg.text || "";
  line.append(text);
  if (msg.userId === myId) {
    const del = document.createElement("button");
    del.className = "dm-msg-del";
    del.type = "button";
    del.dataset.dmDelete = msg.id;
    del.title = "삭제";
    del.textContent = "🗑";
    line.append(del);
  }
  return line;
}

function scrollDmToBottom() {
  if (dom.dmScroll) dom.dmScroll.scrollTop = dom.dmScroll.scrollHeight;
}

function autoResizeDmInput() {
  const el = dom.dmInput;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}

let drawStatusTimer = null;
function setDrawStatus(text, tone) {
  const el = dom.drawStatus;
  if (!el) return;
  clearTimeout(drawStatusTimer);
  // 캔버스 위 토스트로 띄운다(툴바 버튼을 밀지 않음). 빈 문자열이면 숨긴다.
  if (!text) {
    el.classList.remove("show");
    return;
  }
  el.textContent = text;
  el.className = "draw-status show" + (tone === "bad" ? " bad" : "");
  // 읽기 전용 안내(muted)는 계속 떠 있고, 나머지 확인 메시지는 잠시 뒤 사라진다.
  if (tone !== "muted") {
    drawStatusTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }
}

function nextDrawStrokeId() {
  const d = state.draw;
  return `${state.clientId || "me"}-${++d.strokeCounter}-${Date.now().toString(36)}`;
}

// ── 문서/레이어 구성 ──
// 화질 개선: 캔버스 backing store 를 devicePixelRatio 만큼 키운다. 획 좌표는 그대로 논리(문서) 단위를
// 쓰고, 레이어 컨텍스트에 ctx.scale(dpr,dpr) 을 걸어 매핑한다(크로스클라이언트 동기화가 논리 단위에 의존하므로).
// width/height 대입은 캔버스 변환행렬을 초기화하므로, 대입할 때마다 스케일을 다시 걸어야 한다.
function drawPixelRatio() {
  const dpr = window.devicePixelRatio || 1;
  if (!isMobileWeb()) return dpr;
  // 폰·태블릿: 레이어마다 문서×dpr² 픽셀이라 배율 2·레이어당 약 1600만 픽셀로 묶는다(메모리 부족·빈 캔버스 방지).
  const d = state.draw;
  const area = Math.max(1, (d?.width || 900) * (d?.height || 600));
  return Math.min(dpr, 2, Math.max(1, Math.sqrt(16e6 / area)));
}
function sizeDrawingCanvas(canvas, d) {
  const dpr = drawPixelRatio();
  canvas.width = Math.max(1, Math.round(d.width * dpr));
  canvas.height = Math.max(1, Math.round(d.height * dpr));
  return dpr;
}
function makeLayerCanvas(d) {
  const c = document.createElement("canvas");
  const dpr = sizeDrawingCanvas(c, d);
  c.getContext("2d").scale(dpr, dpr);
  return c;
}

function buildDrawFromDoc(doc) {
  const d = state.draw;
  d.width = doc.width || 900;
  d.height = doc.height || 600;
  d.imageCache.clear();
  d.layers = (doc.layers || []).map((raw) => {
    const layer = {
      id: raw.id,
      name: raw.name || "레이어",
      visible: raw.visible !== false,
      locked: raw.locked === true,
      strokes: Array.isArray(raw.strokes) ? raw.strokes.slice() : [],
      canvas: null,
      ctx: null,
    };
    layer.canvas = makeLayerCanvas(d);
    layer.ctx = layer.canvas.getContext("2d");
    return layer;
  });
  if (!d.layers.length) {
    const layer = { id: "L1", name: "레이어 1", visible: true, locked: false, strokes: [], canvas: makeLayerCanvas(d), ctx: null };
    layer.ctx = layer.canvas.getContext("2d");
    d.layers.push(layer);
  }
  d.activeLayerId = d.layers[d.layers.length - 1].id;
  applyCanvasSize();
  for (const layer of d.layers) renderLayer(layer);
  compositeDraw();
  renderDrawLayers();
}

function findDrawLayer(layerId) {
  return state.draw?.layers.find((l) => l.id === layerId) || null;
}

function applyCanvasSize() {
  const d = state.draw;
  const canvas = dom.drawCanvas;
  if (!canvas) return;
  // 메인 캔버스는 레이어를 1:1 픽셀로 합성만 하므로 스케일을 걸지 않는다.
  sizeDrawingCanvas(canvas, d);
  for (const layer of d.layers) {
    const dpr = sizeDrawingCanvas(layer.canvas, d);
    layer.ctx.scale(dpr, dpr);
  }
  applyZoom(); // CSS 표시 크기·오버레이 해상도 갱신
}

const DRAW_ZOOM_MIN = 0.1;
const DRAW_ZOOM_MAX = 8;

// 줌 배율을 CSS 표시 크기에 반영하고, 오버레이 해상도를 표시 픽셀에 맞춘다(라벨이 확대에도 또렷하게).
function applyZoom() {
  const d = state.draw;
  if (!d) return;
  const z = d.zoom || 1;
  const w = Math.max(1, Math.round(d.width * z));
  const h = Math.max(1, Math.round(d.height * z));
  if (dom.drawCanvas) {
    dom.drawCanvas.style.width = `${w}px`;
    dom.drawCanvas.style.height = `${h}px`;
  }
  if (dom.drawOverlay) {
    dom.drawOverlay.width = w;
    dom.drawOverlay.height = h;
    dom.drawOverlay.style.width = `${w}px`;
    dom.drawOverlay.style.height = `${h}px`;
  }
  if (dom.drawZoomReset) dom.drawZoomReset.textContent = `${Math.round(z * 100)}%`;
  renderDrawOverlay();
}

// clientX/Y(마우스)를 주면 그 지점을 기준으로 확대/축소(포토샵식). 안 주면 현재 스크롤 유지.
function setDrawZoom(z, clientX, clientY) {
  const d = state.draw;
  if (!d) return;
  const nz = Math.max(DRAW_ZOOM_MIN, Math.min(DRAW_ZOOM_MAX, z));
  const scroll = dom.drawCanvasScroll;
  const hasAnchor = scroll && dom.drawCanvas && clientX != null;
  let ax = 0, ay = 0;
  if (hasAnchor) {
    const rb = dom.drawCanvas.getBoundingClientRect();
    ax = (clientX - rb.left) / (d.zoom || 1); // 앵커의 캔버스 좌표
    ay = (clientY - rb.top) / (d.zoom || 1);
  }
  d.zoom = nz;
  applyZoom();
  if (hasAnchor) {
    const ra = dom.drawCanvas.getBoundingClientRect();
    scroll.scrollLeft += ra.left + ax * nz - clientX;
    scroll.scrollTop += ra.top + ay * nz - clientY;
  }
}

function zoomStep(dir, clientX, clientY) {
  const d = state.draw;
  if (!d) return;
  const factor = dir > 0 ? 1.2 : 1 / 1.2;
  setDrawZoom((d.zoom || 1) * factor, clientX, clientY);
}

// 한 획을 주어진 컨텍스트에 그린다(펜/지우개/이미지).
function paintStroke(ctx, stroke) {
  if (stroke.tool === "image") {
    const img = getStrokeImage(stroke);
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, stroke.x, stroke.y, stroke.w, stroke.h);
    return;
  }
  const pts = stroke.points || [];
  if (!pts.length) return;
  ctx.save();
  ctx.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0], pts[0][1], Math.max(0.5, stroke.size / 2), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }
  ctx.restore();
}

function getStrokeImage(stroke) {
  const d = state.draw;
  let img = d.imageCache.get(stroke.id);
  if (!img) {
    img = new Image();
    img.onload = () => {
      // 이미지 로드가 끝나면 해당 획이 남아있을 때만 다시 그린다.
      if (!state.draw) return;
      const layer = state.draw.layers.find((l) => l.strokes.some((s) => s.id === stroke.id));
      if (layer) { renderLayer(layer); compositeDraw(); }
    };
    img.src = stroke.src;
    d.imageCache.set(stroke.id, img);
  }
  return img;
}

// 레이어 offscreen을 그 레이어의 모든 획으로 다시 그린다.
function renderLayer(layer) {
  const d = state.draw;
  layer.ctx.clearRect(0, 0, d.width, d.height);
  for (const stroke of layer.strokes) paintStroke(layer.ctx, stroke);
  // 진행 중인 내 획이 이 레이어면 함께 표시(재렌더로 지워지지 않게).
  if (d.drawing && d.drawing.layer === layer) paintStroke(layer.ctx, d.drawing.stroke);
}

// 표시 캔버스에 보이는 레이어들을 순서대로 합성한다.
// 메인 캔버스는 스케일이 없으므로 레이어(backing 픽셀 크기가 동일)를 1:1로 복사한다.
function compositeDraw() {
  const canvas = dom.drawCanvas;
  const d = state.draw;
  const ctx = canvas?.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const layer of d.layers) {
    if (layer.visible) ctx.drawImage(layer.canvas, 0, 0);
  }
}

// ── 로컬 그리기 ──
// 항상 논리(문서) 좌표로 변환한다 — backing 픽셀 해상도(DPR)와 무관해야 여러 클라이언트 간 좌표가 맞는다.
function drawPointFromEvent(event) {
  const canvas = dom.drawCanvas;
  const d = state.draw;
  const rect = canvas.getBoundingClientRect();
  const sx = d.width / rect.width;
  const sy = d.height / rect.height;
  return [(event.clientX - rect.left) * sx, (event.clientY - rect.top) * sy];
}

function onDrawPointerDown(event) {
  const d = state.draw;
  if (!d || !d.loaded) return;
  if (event.button !== undefined && event.button !== 0 && event.button !== 1) return;
  d.hoverPt = drawPointFromEvent(event);
  if (event.pointerType === "pen") {
    d.penSeen = true;
    if (d.panning) endPan(event); // 손바닥이 먼저 닿아 시작된 화면 이동은 펜이 오면 끝낸다
    d.pinch = null;
  }
  if (event.pointerType === "touch" && onDrawTouchDown(event)) return;

  // 팬(화면 이동): 스페이스 누름 또는 가운데 버튼
  if (d.spaceDown || event.button === 1) { beginPan(event); return; }

  // 이동·크기 변형 도구
  if (d.tool === "move") { beginTransform(event); return; }

  if (!d.writable) { setDrawStatus("읽기 전용 그림판 — 대표자만 그릴 수 있어요", "bad"); return; }
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  if (!layer.visible) { setDrawStatus("숨긴 레이어에는 그릴 수 없어요", "bad"); return; }
  if (layer.locked) { setDrawStatus("잠긴 레이어에는 그릴 수 없어요", "bad"); return; }
  event.preventDefault();

  // 페인트통(채우기)
  if (d.tool === "fill") { floodFillAt(d.hoverPt, layer); return; }

  try { dom.drawCanvas.setPointerCapture?.(event.pointerId); } catch { /* 캡처 실패해도 그리기는 진행 */ }
  const stroke = {
    id: nextDrawStrokeId(),
    tool: d.tool,
    color: d.color,
    size: d.size,
    points: [d.hoverPt],
  };
  d.drawing = { stroke, layer, pointerId: event.pointerId };
  renderLayer(layer);
  compositeDraw();
  sendDrawCursor(true, true);
}

// 터치 손가락: 두 번째 손가락이 닿으면 그리던 획을 버리고 두 손가락 확대·이동으로 넘어간다.
// S Pen 을 쓴 뒤나 읽기 전용이면 한 손가락은 화면 이동. 처리했으면 true(나머지 pointerdown 처리 생략).
function onDrawTouchDown(event) {
  const d = state.draw;
  const owner = drawPointerOwner(d);
  if (owner !== undefined && !d.touches.has(owner)) return true; // 펜·마우스로 그리는 중 닿은 손가락·손바닥은 무시
  d.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (d.touches.size >= 2) {
    event.preventDefault();
    if (d.drawing) {
      const { layer } = d.drawing;
      d.drawing = null;
      renderLayer(layer);
      compositeDraw();
      sendDrawCursor(false, true); // 이미 보낸 라이브 펜 트레일을 정리
    }
    const t = d.transform;
    if (t?.dragging) { t.box = { ...t.startBox }; applyTransformToLayer(); t.dragging = false; }
    if (d.panning) { d.panning = null; dom.drawCanvasStage?.classList.remove("panning"); }
    const [a, b] = [...d.touches.values()];
    d.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: d.zoom || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    renderDrawOverlay();
    return true;
  }
  if (d.penSeen || !d.writable) { beginPan(event); return true; }
  return false;
}

function updateDrawPinch() {
  const d = state.draw;
  const p = d.pinch;
  const [a, b] = [...d.touches.values()];
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  setDrawZoom(p.zoom * (Math.hypot(a.x - b.x, a.y - b.y) || 1) / p.dist, mx, my);
  const scroll = dom.drawCanvasScroll;
  if (scroll) { scroll.scrollLeft -= mx - p.mx; scroll.scrollTop -= my - p.my; }
  p.mx = mx; p.my = my;
}

// 지금 그리기·화면 이동·변형을 하고 있는 포인터 id(없으면 undefined).
function drawPointerOwner(d) {
  return d.drawing?.pointerId ?? d.panning?.pointerId ?? (d.transform?.dragging ? d.transform.pointerId : undefined);
}
// 그 포인터가 아닌 이벤트(다른 손가락·손바닥)인지.
function isOtherDrawPointer(d, event) {
  const owner = drawPointerOwner(d);
  return owner !== undefined && event.pointerId !== owner;
}

function onDrawPointerMove(event) {
  const d = state.draw;
  if (!d || !d.loaded) return;
  if (event.pointerType === "touch" && d.touches.has(event.pointerId)) {
    d.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (d.pinch) { if (d.touches.size >= 2) updateDrawPinch(); return; }
  }
  if (isOtherDrawPointer(d, event)) return;
  if (d.panning) { updatePan(event); return; }
  if (d.transform && d.transform.dragging) { updateTransform(event); return; }

  const pt = drawPointFromEvent(event);
  d.hoverPt = pt;

  if (d.drawing) {
    const pts = d.drawing.stroke.points;
    const last = pts[pts.length - 1];
    const dx = pt[0] - last[0];
    const dy = pt[1] - last[1];
    if (dx * dx + dy * dy >= DRAW_MIN_POINT_DIST * DRAW_MIN_POINT_DIST) {
      pts.push(pt);
      if (pts.length > 8000) pts.length = 8000;
      // 마지막 구간만 증분 그리기(전체 재렌더 없이).
      const ctx = d.drawing.layer.ctx;
      ctx.save();
      ctx.globalCompositeOperation = d.drawing.stroke.tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = d.drawing.stroke.color;
      ctx.lineWidth = d.drawing.stroke.size;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(pt[0], pt[1]);
      ctx.stroke();
      ctx.restore();
      compositeDraw();
    }
    sendDrawCursor(true, false);
  } else {
    sendDrawCursor(false, false);
  }
  renderDrawOverlay();
}

function onDrawPointerUp(event) {
  const d = state.draw;
  if (!d) return;
  if (event.pointerType === "touch" && d.touches.delete(event.pointerId) && d.pinch) {
    if (d.touches.size < 2) d.pinch = null; // 남은 손가락은 떼기 전까지 아무것도 하지 않는다
    return;
  }
  if (isOtherDrawPointer(d, event)) return;
  if (d.panning) { endPan(event); return; }
  if (d.transform && d.transform.dragging) { endTransform(event); return; }
  if (!d.drawing) return;
  const { stroke, layer } = d.drawing;
  d.drawing = null;
  layer.strokes.push(stroke);
  d.myStrokes.push({ layerId: layer.id, strokeId: stroke.id });
  d.myRedo.length = 0; // 새 획을 그리면 다시실행 기록은 무효화한다.
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke });
  sendDrawCursor(false, true); // 그리기 종료를 즉시 알려 원격 라이브 트레일을 정리
  renderDrawOverlay();
}

// ── 화면 이동(팬): 스페이스 + 드래그 ──
function beginPan(event) {
  const d = state.draw;
  const scroll = dom.drawCanvasScroll;
  if (!scroll) return;
  event.preventDefault();
  d.panning = { x: event.clientX, y: event.clientY, sl: scroll.scrollLeft, st: scroll.scrollTop, pointerId: event.pointerId };
  dom.drawCanvasStage?.classList.add("panning");
  try { dom.drawCanvas.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
}
function updatePan(event) {
  const d = state.draw;
  const scroll = dom.drawCanvasScroll;
  if (!d.panning || !scroll) return;
  scroll.scrollLeft = d.panning.sl - (event.clientX - d.panning.x);
  scroll.scrollTop = d.panning.st - (event.clientY - d.panning.y);
}
function endPan(event) {
  const d = state.draw;
  d.panning = null;
  dom.drawCanvasStage?.classList.remove("panning");
  try { dom.drawCanvas.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
}

// ── 페인트통(flood fill) ──
// 활성 레이어의 현재 픽셀을 기준으로 연결된 영역을 칠하고, 칠한 영역만 이미지 획으로 추가한다
// (기존 image 획 타입을 재사용 → 서버 변경 없이 동기화·실행취소가 그대로 동작).
function hexToRgba(hex) {
  let h = String(hex || "#000000").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (h.length === 6) h += "ff";
  if (h.length !== 8) h = "000000ff";
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), parseInt(h.slice(6, 8), 16)];
}

function floodFillAt(pt, layer) {
  const d = state.draw;
  // getImageData 는 ctx.scale(dpr,dpr) 변환을 무시하고 항상 backing 픽셀 그대로 준다 — 여기서만 물리 픽셀 좌표로 다룬다.
  const W = layer.canvas.width, H = layer.canvas.height;
  const dpr = W / d.width;
  const x0 = Math.floor(pt[0] * dpr), y0 = Math.floor(pt[1] * dpr);
  if (x0 < 0 || y0 < 0 || x0 >= W || y0 >= H) return;
  const ctx = layer.ctx;
  const img = ctx.getImageData(0, 0, W, H);
  const data = new Uint32Array(img.data.buffer);
  const idx0 = y0 * W + x0;
  const [fr, fg, fb, fa] = hexToRgba(d.color);
  const fill = ((fa << 24) | (fb << 16) | (fg << 8) | fr) >>> 0; // little-endian AABBGGRR
  const target = data[idx0];
  if (target === fill) return;
  const tol = 40;
  const tr = target & 0xff, tg = (target >> 8) & 0xff, tb = (target >> 16) & 0xff, ta = (target >>> 24) & 0xff;
  const match = (v) => {
    const r = v & 0xff, g = (v >> 8) & 0xff, b = (v >> 16) & 0xff, a = (v >>> 24) & 0xff;
    return Math.abs(r - tr) <= tol && Math.abs(g - tg) <= tol && Math.abs(b - tb) <= tol && Math.abs(a - ta) <= tol;
  };
  const seen = new Uint8Array(W * H);
  const filled = new Uint8Array(W * H);
  let minX = x0, minY = y0, maxX = x0, maxY = y0;
  const stack = [idx0];
  seen[idx0] = 1;
  while (stack.length) {
    const idx = stack.pop();
    if (!match(data[idx])) continue;
    data[idx] = fill;
    filled[idx] = 1;
    const px = idx % W, py = (idx - px) / W;
    if (px < minX) minX = px; if (px > maxX) maxX = px;
    if (py < minY) minY = py; if (py > maxY) maxY = py;
    if (px > 0 && !seen[idx - 1]) { seen[idx - 1] = 1; stack.push(idx - 1); }
    if (px < W - 1 && !seen[idx + 1]) { seen[idx + 1] = 1; stack.push(idx + 1); }
    if (py > 0 && !seen[idx - W]) { seen[idx - W] = 1; stack.push(idx - W); }
    if (py < H - 1 && !seen[idx + W]) { seen[idx + W] = 1; stack.push(idx + W); }
  }
  // 칠한 영역만 잘라 이미지 획으로 만든다
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const out = document.createElement("canvas");
  out.width = bw; out.height = bh;
  const octx = out.getContext("2d");
  const oimg = octx.createImageData(bw, bh);
  const odata = new Uint32Array(oimg.data.buffer);
  for (let y = 0; y < bh; y++) {
    const srow = (minY + y) * W + minX;
    const drow = y * bw;
    for (let x = 0; x < bw; x++) if (filled[srow + x]) odata[drow + x] = fill;
  }
  octx.putImageData(oimg, 0, 0);
  // 획 좌표·크기는 논리(문서) 단위로 저장한다(다른 클라이언트의 DPR과 무관하게 같은 위치에 그려지도록).
  // 이미지 원본(out)은 물리 해상도 그대로 둬서 저장/전송 화질은 유지한다.
  const stroke = { id: nextDrawStrokeId(), tool: "image", src: out.toDataURL("image/png"), x: minX / dpr, y: minY / dpr, w: bw / dpr, h: bh / dpr };
  layer.strokes.push(stroke);
  d.myStrokes.push({ layerId: layer.id, strokeId: stroke.id });
  d.myRedo.length = 0; // 새 획을 그리면 다시실행 기록은 무효화한다.
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke });
  setDrawStatus("채우기 완료", "");
}

// ── 이동·크기 변형 도구(레이어 통째로 이동/확대·축소) ──
function computeLayerBBox(layer) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of layer.strokes) {
    if (s.tool === "image") {
      minX = Math.min(minX, s.x); minY = Math.min(minY, s.y);
      maxX = Math.max(maxX, s.x + s.w); maxY = Math.max(maxY, s.y + s.h);
    } else {
      const r = (s.size || 1) / 2;
      for (const p of (s.points || [])) {
        minX = Math.min(minX, p[0] - r); minY = Math.min(minY, p[1] - r);
        maxX = Math.max(maxX, p[0] + r); maxY = Math.max(maxY, p[1] + r);
      }
    }
  }
  if (!isFinite(minX)) return null;
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

function transformHandles(box) {
  const { x, y, w, h } = box;
  return {
    nw: [x, y], n: [x + w / 2, y], ne: [x + w, y],
    e: [x + w, y + h / 2], se: [x + w, y + h], s: [x + w / 2, y + h],
    sw: [x, y + h], w: [x, y + h / 2],
  };
}
function hitTransformHandle(pt, box, tolPx = 10) {
  const tol = tolPx / (state.draw.zoom || 1);
  for (const [name, [hx, hy]] of Object.entries(transformHandles(box))) {
    if (Math.abs(pt[0] - hx) <= tol && Math.abs(pt[1] - hy) <= tol) return name;
  }
  return null; // 핸들이 아니면 내부 이동
}

function beginTransform(event) {
  const d = state.draw;
  if (!d.writable) { setDrawStatus("읽기 전용 그림판 — 대표자만 그릴 수 있어요", "bad"); return; }
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  if (layer.locked) { setDrawStatus("잠긴 레이어는 변형할 수 없어요", "bad"); return; }
  if (!d.transform || d.transform.layerId !== layer.id) {
    const bbox = computeLayerBBox(layer);
    if (!bbox) { setDrawStatus("빈 레이어입니다", "bad"); return; }
    d.transform = {
      layerId: layer.id,
      orig: { ...bbox },
      box: { ...bbox },
      snapshot: layer.strokes.map((s) => JSON.parse(JSON.stringify(s))),
      dragging: false,
    };
  }
  const t = d.transform;
  const pt = drawPointFromEvent(event);
  event.preventDefault();
  try { dom.drawCanvas.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
  t.handle = hitTransformHandle(pt, t.box, event.pointerType === "touch" ? 22 : 10); // 손가락은 핸들 판정을 넓게
  t.pointerId = event.pointerId;
  t.startPt = pt;
  t.startBox = { ...t.box };
  t.dragging = true;
  renderDrawOverlay();
}

function updateTransform(event) {
  const d = state.draw;
  const t = d.transform;
  if (!t || !t.dragging) return;
  const pt = drawPointFromEvent(event);
  const dx = pt[0] - t.startPt[0];
  const dy = pt[1] - t.startPt[1];
  const b = { ...t.startBox };
  const h = t.handle;
  if (!h) { b.x += dx; b.y += dy; }
  else {
    if (h.includes("e")) b.w = t.startBox.w + dx;
    if (h.includes("s")) b.h = t.startBox.h + dy;
    if (h.includes("w")) { b.x = t.startBox.x + dx; b.w = t.startBox.w - dx; }
    if (h.includes("n")) { b.y = t.startBox.y + dy; b.h = t.startBox.h - dy; }
    // 모서리 핸들 + Shift(터치는 항상): 원본 비율을 유지하며 크기 조절(많이 움직인 축이 기준).
    if ((event.shiftKey || event.pointerType === "touch") && h.length === 2) {
      const ratio = t.startBox.w / t.startBox.h;
      if (Math.abs(dx) >= Math.abs(dy)) {
        b.h = b.w / ratio;
        if (h.includes("n")) b.y = t.startBox.y + t.startBox.h - b.h;
      } else {
        b.w = b.h * ratio;
        if (h.includes("w")) b.x = t.startBox.x + t.startBox.w - b.w;
      }
    }
  }
  if (b.w < 4) b.w = 4;
  if (b.h < 4) b.h = 4;
  t.box = b;
  applyTransformToLayer();
  renderDrawOverlay();
}

function applyTransformToLayer() {
  const d = state.draw;
  const t = d.transform;
  const layer = findDrawLayer(t.layerId);
  if (!layer) return;
  const sx = t.box.w / t.orig.w;
  const sy = t.box.h / t.orig.h;
  const savg = (Math.abs(sx) + Math.abs(sy)) / 2;
  const mapX = (x) => t.box.x + (x - t.orig.x) * sx;
  const mapY = (y) => t.box.y + (y - t.orig.y) * sy;
  layer.strokes = t.snapshot.map((s) => {
    if (s.tool === "image") return { ...s, x: mapX(s.x), y: mapY(s.y), w: s.w * sx, h: s.h * sy };
    return { ...s, size: Math.max(0.5, (s.size || 1) * savg), points: (s.points || []).map((p) => [mapX(p[0]), mapY(p[1])]) };
  });
  renderLayer(layer);
  compositeDraw();
}

function endTransform(event) {
  const d = state.draw;
  const t = d.transform;
  if (!t) return;
  t.dragging = false;
  try { dom.drawCanvas.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
  const layer = findDrawLayer(t.layerId);
  if (!layer) { d.transform = null; return; }
  // 확정: 다음 드래그의 기준을 새 상태로 갱신하고 서버에 레이어 획을 통째로 교체 요청
  const before = t.snapshot.map((s) => JSON.parse(JSON.stringify(s))); // 이번 변형 전 상태
  const after = layer.strokes.map((s) => JSON.parse(JSON.stringify(s)));
  t.orig = { ...t.box };
  t.snapshot = after.map((s) => JSON.parse(JSON.stringify(s)));
  // 개별 획 undo 기록은 좌표가 바뀌어 무효 → 제거하되, 레이어 변형(replace)은 되돌릴 수 있게 기록으로 남긴다.
  d.myStrokes = d.myStrokes.filter((e) => !(e.layerId === layer.id && (e.kind || "stroke") === "stroke"));
  d.myStrokes.push({ kind: "replace", layerId: layer.id, before, after });
  d.myRedo.length = 0;
  sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: layer.id, strokes: layer.strokes });
  renderDrawOverlay();
  setDrawStatus(`${Math.round(t.box.w)} × ${Math.round(t.box.h)}`, "");
}

// ── 캔버스 크기를 마우스로 직접 조절(모서리 손잡이 드래그) ──
function beginCanvasResize(event, dir) {
  const d = state.draw;
  if (!d) return;
  if (!d.writable) { setDrawStatus("읽기 전용 — 크기를 바꿀 수 없어요", "bad"); return; }
  event.preventDefault();
  event.stopPropagation();
  d.canvasResize = { dir, x: event.clientX, y: event.clientY, w0: d.width, h0: d.height };
  window.addEventListener("pointermove", onCanvasResizeMove);
  window.addEventListener("pointerup", onCanvasResizeUp, { once: true });
  window.addEventListener("pointercancel", onCanvasResizeUp, { once: true }); // 터치 드래그가 끊긴 경우
}
function onCanvasResizeMove(event) {
  const d = state.draw;
  if (!d || !d.canvasResize) return;
  const cr = d.canvasResize;
  const z = d.zoom || 1;
  const dx = (event.clientX - cr.x) / z;
  const dy = (event.clientY - cr.y) / z;
  if (cr.dir.includes("e")) d.width = Math.max(200, Math.min(4000, Math.round(cr.w0 + dx)));
  if (cr.dir.includes("s")) d.height = Math.max(200, Math.min(4000, Math.round(cr.h0 + dy)));
  applyCanvasSize();
  for (const layer of d.layers) renderLayer(layer);
  compositeDraw();
  setDrawStatus(`${d.width} × ${d.height}`, "");
}
function onCanvasResizeUp() {
  const d = state.draw;
  window.removeEventListener("pointermove", onCanvasResizeMove);
  window.removeEventListener("pointerup", onCanvasResizeUp);
  window.removeEventListener("pointercancel", onCanvasResizeUp);
  if (!d || !d.canvasResize) return;
  d.canvasResize = null;
  sendSocket({ type: "draw:resize", roomId: d.roomId, width: d.width, height: d.height });
  setDrawStatus(d.writable ? "" : "읽기 전용 — 대표자만 그릴 수 있어요", d.writable ? "" : "muted");
}

// ── 실시간 커서/라이브 펜 오버레이 ──
let drawLastCursorSent = 0;
function sendDrawCursor(drawing, force) {
  const d = state.draw;
  if (!d || !d.loaded || !d.hoverPt) return;
  const now = performance.now();
  if (!force && now - drawLastCursorSent < 45) return;
  drawLastCursorSent = now;
  sendSocket({
    type: "draw:cursor",
    roomId: d.roomId,
    x: Math.round(d.hoverPt[0]),
    y: Math.round(d.hoverPt[1]),
    tool: d.tool,
    color: d.color,
    size: d.size,
    drawing: Boolean(drawing),
    active: true,
  });
}

const DRAW_TOOL_ICON = { pen: "✏️", eraser: "🧽", fill: "🪣", move: "✥" };

function overlayRoundRect(ctx, x, y, w, h, r) {
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawRemoteCursorMarker(ctx, cur, z) {
  const x = cur.x * z, y = cur.y * z;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fillStyle = cur.color || "#5865f2";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
  const label = `${DRAW_TOOL_ICON[cur.tool] || "✏️"} ${cur.name || "유저"}`;
  ctx.font = "12px sans-serif";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(label).width + 12;
  const lx = x + 9, ly = y + 6;
  ctx.fillStyle = "rgba(20,22,28,0.86)";
  overlayRoundRect(ctx, lx, ly, w, 18, 5);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillText(label, lx + 6, ly + 10);
  ctx.restore();
}

// 오버레이 = 표시 픽셀(캔버스*줌) 해상도. 캔버스 좌표에 z를 곱해 그린다.
function renderDrawOverlay() {
  const d = state.draw;
  const ov = dom.drawOverlay;
  if (!d || !ov) return;
  const ctx = ov.getContext("2d");
  const z = d.zoom || 1;
  ctx.clearRect(0, 0, ov.width, ov.height);

  // 1) 원격 라이브 트레일(그리는 중인 상대 펜)
  for (const cur of d.cursors.values()) {
    if (cur.drawing && cur.trail && cur.trail.length > 1 && cur.tool !== "eraser") {
      ctx.save();
      ctx.strokeStyle = cur.color || "#888";
      ctx.lineWidth = Math.max(1, (cur.size || 2) * z);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(cur.trail[0][0] * z, cur.trail[0][1] * z);
      for (let i = 1; i < cur.trail.length; i++) ctx.lineTo(cur.trail[i][0] * z, cur.trail[i][1] * z);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2) 내 브러시 크기 미리보기(펜/지우개 hover 중)
  if (d.hoverPt && !d.drawing && !d.panning && (d.tool === "pen" || d.tool === "eraser")) {
    const r = Math.max(1, (d.size / 2) * z);
    ctx.save();
    ctx.beginPath();
    ctx.arc(d.hoverPt[0] * z, d.hoverPt[1] * z, r, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = d.tool === "eraser" ? "rgba(240,80,80,0.9)" : "rgba(0,0,0,0.7)";
    ctx.stroke();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.stroke();
    ctx.restore();
  }

  // 3) 변형 박스 + 핸들
  if (d.tool === "move" && d.transform) {
    const b = d.transform.box;
    ctx.save();
    ctx.strokeStyle = "#5865f2";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(b.x * z, b.y * z, b.w * z, b.h * z);
    ctx.setLineDash([]);
    ctx.fillStyle = "#5865f2";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    for (const [, [hx, hy]] of Object.entries(transformHandles(b))) {
      ctx.beginPath();
      ctx.rect(hx * z - 4, hy * z - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4) 원격 커서 마커(도구 모양 + 이름)
  for (const cur of d.cursors.values()) {
    if (cur.active === false) continue;
    drawRemoteCursorMarker(ctx, cur, z);
  }
}

// ── 캔버스 전체/레이어 저장·복사 ──
function drawSanitizeFileName(name) {
  return String(name || "canvas").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "canvas";
}
function compositeToCanvas() {
  const d = state.draw;
  const c = document.createElement("canvas");
  // 내보내기 해상도는 레이어의 실제 backing 픽셀 크기(DPR 반영)에 맞춘다 — 안 그러면 화질이 다시 깎인다.
  const src = d.layers[0]?.canvas;
  c.width = src ? src.width : d.width;
  c.height = src ? src.height : d.height;
  const ctx = c.getContext("2d");
  for (const layer of d.layers) if (layer.visible) ctx.drawImage(layer.canvas, 0, 0);
  return c;
}
function downloadCanvasPng(canvas, filename) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}
function saveCanvasPng() {
  const d = state.draw;
  if (!d) return;
  downloadCanvasPng(compositeToCanvas(), `${drawSanitizeFileName(d.name)}.png`);
  setDrawStatus("캔버스를 저장했어요", "");
}
function saveLayerPng() {
  const d = state.draw;
  if (!d) return;
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  downloadCanvasPng(layer.canvas, `${drawSanitizeFileName(d.name)}-${drawSanitizeFileName(layer.name)}.png`);
  setDrawStatus(`'${layer.name}' 레이어를 저장했어요`, "");
}
async function copyCanvasImage() {
  const d = state.draw;
  if (!d) return;
  try {
    const canvas = compositeToCanvas();
    // 일렉트론 앱: 비보안 컨텍스트라 navigator.clipboard가 막히므로 네이티브 브리지 사용
    if (window.voiceDesktop?.copyImage) {
      const r = await window.voiceDesktop.copyImage(canvas.toDataURL("image/png"));
      if (!r?.ok) throw new Error(r?.error || "copy failed");
      setDrawStatus("캔버스 이미지를 복사했어요", "");
      return;
    }
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (!blob || !navigator.clipboard || !window.ClipboardItem) throw new Error("unsupported");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    setDrawStatus("캔버스 이미지를 복사했어요", "");
  } catch {
    setDrawStatus("복사 실패 — 브라우저가 지원하지 않을 수 있어요", "bad");
  }
}

function undoMyLastStroke() {
  const d = state.draw;
  if (!d || !d.myStrokes.length) return;
  const entry = d.myStrokes.pop();
  // 이동·크기 변형(레이어 통째 교체) 되돌리기: 변형 전 상태로 복원한다.
  if (entry.kind === "replace") {
    const layer = findDrawLayer(entry.layerId);
    if (layer) {
      layer.strokes = entry.before.map((s) => JSON.parse(JSON.stringify(s)));
      if (d.transform && d.transform.layerId === entry.layerId) d.transform = null;
      renderLayer(layer);
      compositeDraw();
      renderDrawOverlay();
      sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: layer.id, strokes: layer.strokes });
    }
    d.myRedo.push(entry);
    return;
  }
  const layer = findDrawLayer(entry.layerId);
  if (layer) {
    // 되돌린 획 원본을 보관해 두면 다시실행(Ctrl+Shift+Z)에서 그대로 되살릴 수 있다.
    const removed = layer.strokes.find((s) => s.id === entry.strokeId);
    if (removed) d.myRedo.push({ kind: "stroke", layerId: entry.layerId, stroke: removed });
    layer.strokes = layer.strokes.filter((s) => s.id !== entry.strokeId);
    renderLayer(layer);
    compositeDraw();
  }
  sendSocket({ type: "draw:undo", roomId: d.roomId, strokeId: entry.strokeId });
}

// 다시실행: 마지막으로 되돌린 작업을 되살린다(획은 draw:stroke, 이동변형은 draw:layer-replace 로 재전송).
function redoMyLastStroke() {
  const d = state.draw;
  if (!d || !d.myRedo.length) return;
  const entry = d.myRedo.pop();
  if (entry.kind === "replace") {
    const layer = findDrawLayer(entry.layerId);
    if (layer) {
      layer.strokes = entry.after.map((s) => JSON.parse(JSON.stringify(s)));
      if (d.transform && d.transform.layerId === entry.layerId) d.transform = null;
      renderLayer(layer);
      compositeDraw();
      renderDrawOverlay();
      sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: layer.id, strokes: layer.strokes });
    }
    d.myStrokes.push(entry);
    return;
  }
  const layer = findDrawLayer(entry.layerId);
  if (!layer) return;
  layer.strokes.push(entry.stroke);
  d.myStrokes.push({ layerId: layer.id, strokeId: entry.stroke.id });
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke: entry.stroke });
}

function clearActiveLayer() {
  const d = state.draw;
  if (!d) return;
  const layer = findDrawLayer(d.activeLayerId);
  if (!layer) return;
  if (!confirm(`'${layer.name}' 레이어를 지울까요?`)) return;
  layer.strokes = [];
  d.myStrokes = d.myStrokes.filter((e) => e.layerId !== layer.id);
  d.myRedo = d.myRedo.filter((e) => e.layerId !== layer.id);
  renderLayer(layer);
  compositeDraw();
  sendSocket({ type: "draw:clear", roomId: d.roomId, layerId: layer.id });
}

// ── 이미지 붙여넣기 ──
function handleDrawPaste(event) {
  const d = state.draw;
  if (!d || !d.loaded) return;
  if (!document.body.classList.contains("draw-open")) return;
  const items = event.clipboardData?.items || [];
  for (const item of items) {
    if (item.type && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) { event.preventDefault(); insertDrawImageFile(file); return; }
    }
  }
}

function insertDrawImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const d = state.draw;
      if (!d) return;
      // 캔버스 대비 과도하게 크면 축소, 원본이 매우 크면 재인코딩으로 용량도 줄인다.
      const maxDim = 1200;
      let nw = img.naturalWidth;
      let nh = img.naturalHeight;
      const encScale = Math.min(1, maxDim / nw, maxDim / nh);
      const encW = Math.max(1, Math.round(nw * encScale));
      const encH = Math.max(1, Math.round(nh * encScale));
      let src = String(reader.result);
      if (encScale < 1) {
        const tmp = document.createElement("canvas");
        tmp.width = encW; tmp.height = encH;
        tmp.getContext("2d").drawImage(img, 0, 0, encW, encH);
        src = tmp.toDataURL("image/png");
      }
      const fitScale = Math.min(1, (d.width * 0.8) / encW, (d.height * 0.8) / encH);
      const w = Math.max(1, Math.round(encW * fitScale));
      const h = Math.max(1, Math.round(encH * fitScale));
      const x = Math.round((d.width - w) / 2);
      const y = Math.round((d.height - h) / 2);
      addDrawLayer(); // 붙여넣은 이미지는 새 레이어에 들어간다
      const layer = findDrawLayer(d.activeLayerId);
      const stroke = { id: nextDrawStrokeId(), tool: "image", src, x, y, w, h };
      layer.strokes.push(stroke);
      d.myStrokes.push({ layerId: layer.id, strokeId: stroke.id });
      d.myRedo.length = 0; // 새 획을 그리면 다시실행 기록은 무효화한다.
      renderLayer(layer);
      compositeDraw();
      sendSocket({ type: "draw:stroke", roomId: d.roomId, layerId: layer.id, stroke });
      setDrawStatus("이미지 추가됨", "");
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(file);
}

// ── 레이어 UI ──
function renderDrawLayers() {
  const d = state.draw;
  const list = dom.drawLayerList;
  if (!d || !list) return;
  for (const id of [...d.selectedLayerIds]) if (!d.layers.some((l) => l.id === id)) d.selectedLayerIds.delete(id);
  list.innerHTML = "";
  d.layers.forEach((layer, index) => {
    const li = document.createElement("li");
    const multi = d.selectedLayerIds.size > 1 && d.selectedLayerIds.has(layer.id);
    li.className = "draw-layer-item" + (layer.id === d.activeLayerId ? " active" : "") + (multi ? " multi-selected" : "") + (layer.visible ? "" : " hidden-layer") + (layer.locked ? " locked-layer" : "");
    li.dataset.layerId = layer.id;

    const vis = document.createElement("button");
    vis.className = "draw-layer-vis";
    vis.type = "button";
    vis.textContent = layer.visible ? "👁" : "🚫";
    vis.title = layer.visible ? "숨기기" : "보이기";
    vis.addEventListener("click", (e) => { e.stopPropagation(); toggleLayerVisible(layer.id); });

    const lock = document.createElement("button");
    lock.className = "draw-layer-lock";
    lock.type = "button";
    lock.textContent = layer.locked ? "🔒" : "🔓";
    lock.title = layer.locked ? "잠금 해제" : "잠그기";
    lock.addEventListener("click", (e) => { e.stopPropagation(); toggleLayerLock(layer.id); });

    const name = document.createElement("span");
    name.className = "draw-layer-name";
    name.textContent = layer.name;
    name.title = "더블클릭(또는 ✏️)하여 이름 변경";
    name.addEventListener("dblclick", (e) => { e.stopPropagation(); startLayerRename(li, layer); });

    const rename = document.createElement("button");
    rename.className = "draw-layer-rename";
    rename.type = "button"; rename.textContent = "✏️"; rename.title = "이름 변경";
    rename.addEventListener("click", (e) => { e.stopPropagation(); selectDrawLayer(layer.id); startLayerRename(li, layer); });

    const order = document.createElement("span");
    order.className = "draw-layer-order";
    const up = document.createElement("button");
    up.type = "button"; up.textContent = "▲"; up.title = "위로";
    up.disabled = index === d.layers.length - 1;
    up.addEventListener("click", (e) => { e.stopPropagation(); moveLayer(layer.id, 1); });
    const down = document.createElement("button");
    down.type = "button"; down.textContent = "▼"; down.title = "아래로";
    down.disabled = index === 0;
    down.addEventListener("click", (e) => { e.stopPropagation(); moveLayer(layer.id, -1); });
    order.append(up, down);

    const del = document.createElement("button");
    del.className = "draw-layer-del";
    del.type = "button"; del.textContent = "🗑"; del.title = "레이어 삭제";
    del.addEventListener("click", (e) => { e.stopPropagation(); removeLayer(layer.id); });

    li.append(vis, lock, name, rename, order, del);
    // 선택은 목록을 다시 그리지 않고 active 클래스만 갱신한다(재렌더 시 더블클릭 이름변경이 씹히던 문제 방지).
    li.addEventListener("click", (e) => {
      if (e.shiftKey) { toggleDrawLayerMultiSelect(layer.id); return; }
      selectDrawLayer(layer.id);
    });
    // 터치: 길게 누르면 다중선택(Shift+클릭 대신). PC 우클릭은 그대로 둔다.
    li.addEventListener("contextmenu", (e) => {
      if (!window.matchMedia("(hover: none)").matches) return;
      e.preventDefault();
      toggleDrawLayerMultiSelect(layer.id);
    });
    list.appendChild(li);
  });
  updateLayerBulkBar();
}

// 레이어 선택(경량): DOM을 새로 만들지 않고 활성 표시만 바꾼다.
// active/multi-selected 클래스를 d.activeLayerId · d.selectedLayerIds 에 맞춰 갱신(DOM 재생성 없음).
function syncLayerSelectionDom() {
  const d = state.draw;
  const multi = d.selectedLayerIds.size > 1;
  for (const li of dom.drawLayerList?.querySelectorAll(".draw-layer-item") || []) {
    li.classList.toggle("active", li.dataset.layerId === d.activeLayerId);
    li.classList.toggle("multi-selected", multi && d.selectedLayerIds.has(li.dataset.layerId));
  }
}

function selectDrawLayer(layerId) {
  const d = state.draw;
  if (!d) return;
  d.activeLayerId = layerId;
  d.selectedLayerIds = new Set([layerId]);
  d.transform = null;
  syncLayerSelectionDom();
  renderDrawOverlay();
  updateLayerBulkBar();
}

// Shift+클릭: 레이어를 다중선택 집합에 넣고 뺀다(병합/일괄삭제용). DOM은 다시 안 그리고 클래스만 갱신.
function toggleDrawLayerMultiSelect(layerId) {
  const d = state.draw;
  if (!d) return;
  if (d.selectedLayerIds.size === 0) d.selectedLayerIds.add(d.activeLayerId);
  if (d.selectedLayerIds.has(layerId) && d.selectedLayerIds.size > 1) d.selectedLayerIds.delete(layerId);
  else d.selectedLayerIds.add(layerId);
  d.activeLayerId = layerId;
  d.transform = null;
  syncLayerSelectionDom();
  renderDrawOverlay();
  updateLayerBulkBar();
}

// 하단 병합/일괄삭제 바: 2개 이상 선택했을 때만 보인다.
function updateLayerBulkBar() {
  const d = state.draw;
  if (!dom.drawLayerBulk) return;
  const count = d?.selectedLayerIds?.size || 0;
  dom.drawLayerBulk.hidden = count < 2;
  if (count >= 2 && dom.drawLayerBulkCount) dom.drawLayerBulkCount.textContent = `${count}개 선택됨`;
}

// 선택한 레이어들을 z-순서(아래→위) 그대로 이어붙여 가장 아래 레이어 하나로 합친다.
function mergeSelectedLayers() {
  const d = state.draw;
  if (!d || d.selectedLayerIds.size < 2) return;
  const ids = d.selectedLayerIds;
  const ordered = d.layers.filter((l) => ids.has(l.id)); // 배열 순서 = z-순서(아래→위)
  if (ordered.length < 2) return;
  const target = ordered[0];
  target.strokes = ordered.flatMap((l) => l.strokes);
  d.myStrokes = d.myStrokes.filter((e) => !ids.has(e.layerId) || e.layerId === target.id);
  d.myRedo = d.myRedo.filter((e) => !ids.has(e.layerId) || e.layerId === target.id);
  renderLayer(target);
  sendSocket({ type: "draw:layer-replace", roomId: d.roomId, layerId: target.id, strokes: target.strokes });
  for (const layer of ordered.slice(1)) {
    applyLayerRemoval(layer.id);
    sendSocket({ type: "draw:layer-remove", roomId: d.roomId, layerId: layer.id });
  }
  d.activeLayerId = target.id;
  d.selectedLayerIds = new Set([target.id]);
  renderDrawLayers();
  compositeDraw();
  setDrawStatus("레이어를 병합했습니다", "");
}

// 선택한 레이어들을 한번에 삭제한다(최소 한 개는 남겨야 함).
function deleteSelectedLayers() {
  const d = state.draw;
  if (!d || d.selectedLayerIds.size < 2) return;
  const ids = [...d.selectedLayerIds];
  if (ids.length >= d.layers.length) { setDrawStatus("최소 한 개의 레이어가 필요합니다", "bad"); return; }
  if (!confirm(`레이어 ${ids.length}개를 삭제할까요?`)) return;
  for (const id of ids) {
    applyLayerRemoval(id);
    sendSocket({ type: "draw:layer-remove", roomId: d.roomId, layerId: id });
  }
  d.selectedLayerIds = new Set(d.activeLayerId ? [d.activeLayerId] : []);
  renderDrawLayers();
}

function startLayerRename(li, layer) {
  const input = document.createElement("input");
  input.type = "text";
  input.value = layer.name;
  input.className = "draw-layer-name";
  input.style.minWidth = "0";
  const nameEl = li.querySelector(".draw-layer-name");
  li.replaceChild(input, nameEl);
  input.focus();
  input.select();
  const commit = () => {
    const newName = input.value.trim().slice(0, 40) || layer.name;
    layer.name = newName;
    sendSocket({ type: "draw:layer-update", roomId: state.draw.roomId, layerId: layer.id, name: newName });
    renderDrawLayers();
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
    else if (e.key === "Escape") { e.preventDefault(); renderDrawLayers(); }
  });
}

function addDrawLayer() {
  const d = state.draw;
  if (!d) return;
  const id = `L${Date.now().toString(36)}`;
  const layer = { id, name: `레이어 ${d.layers.length + 1}`, visible: true, locked: false, strokes: [], canvas: makeLayerCanvas(d), ctx: null };
  layer.ctx = layer.canvas.getContext("2d");
  d.layers.push(layer);
  d.activeLayerId = id;
  renderDrawLayers();
  compositeDraw();
  sendSocket({ type: "draw:layer-add", roomId: d.roomId, layer: { id, name: layer.name } });
}

function removeLayer(layerId) {
  const d = state.draw;
  if (!d) return;
  if (d.layers.length <= 1) { setDrawStatus("최소 한 개의 레이어가 필요합니다", "bad"); return; }
  const layer = findDrawLayer(layerId);
  if (!layer) return;
  if (!confirm(`'${layer.name}' 레이어를 삭제할까요?`)) return;
  applyLayerRemoval(layerId);
  sendSocket({ type: "draw:layer-remove", roomId: d.roomId, layerId });
}

function applyLayerRemoval(layerId) {
  const d = state.draw;
  d.layers = d.layers.filter((l) => l.id !== layerId);
  d.myStrokes = d.myStrokes.filter((e) => e.layerId !== layerId);
  if (d.activeLayerId === layerId) d.activeLayerId = d.layers[d.layers.length - 1]?.id || "";
  renderDrawLayers();
  compositeDraw();
}

function toggleLayerVisible(layerId) {
  const d = state.draw;
  const layer = findDrawLayer(layerId);
  if (!layer) return;
  layer.visible = !layer.visible;
  renderDrawLayers();
  compositeDraw();
  sendSocket({ type: "draw:layer-update", roomId: d.roomId, layerId, visible: layer.visible });
}

function toggleLayerLock(layerId) {
  const d = state.draw;
  const layer = findDrawLayer(layerId);
  if (!layer) return;
  layer.locked = !layer.locked;
  if (layer.locked && d.transform && d.transform.layerId === layerId) d.transform = null;
  renderDrawLayers();
  renderDrawOverlay();
  sendSocket({ type: "draw:layer-update", roomId: d.roomId, layerId, locked: layer.locked });
}

// dir=+1 위로(배열 뒤로, 위에 표시), -1 아래로.
function moveLayer(layerId, dir) {
  const d = state.draw;
  const i = d.layers.findIndex((l) => l.id === layerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= d.layers.length) return;
  const [layer] = d.layers.splice(i, 1);
  d.layers.splice(j, 0, layer);
  renderDrawLayers();
  compositeDraw();
  sendSocket({ type: "draw:layer-reorder", roomId: d.roomId, order: d.layers.map((l) => l.id) });
}

// ── 캔버스 크기 조절 ──
function closeDrawMore() {
  if (!dom.drawMoreMenu) return;
  dom.drawMoreMenu.hidden = true;
  dom.drawMoreBtn?.parentElement?.classList.remove("open");
  dom.drawMoreBtn?.setAttribute("aria-expanded", "false");
}
function toggleDrawMore() {
  if (!dom.drawMoreMenu) return;
  const willOpen = dom.drawMoreMenu.hidden;
  dom.drawMoreMenu.hidden = !willOpen;
  dom.drawMoreBtn?.parentElement?.classList.toggle("open", willOpen);
  dom.drawMoreBtn?.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen && dom.drawResizePop) dom.drawResizePop.hidden = true;
}

function toggleResizePop() {
  const d = state.draw;
  const pop = dom.drawResizePop;
  if (!d || !pop) return;
  if (pop.hidden) {
    if (dom.drawResizeW) dom.drawResizeW.value = d.width;
    if (dom.drawResizeH) dom.drawResizeH.value = d.height;
    pop.hidden = false;
    dom.drawResizeW?.focus();
  } else {
    pop.hidden = true;
  }
}

function applyResize() {
  const d = state.draw;
  if (!d) return;
  const w = Math.max(200, Math.min(4000, Math.round(Number(dom.drawResizeW?.value) || d.width)));
  const h = Math.max(200, Math.min(4000, Math.round(Number(dom.drawResizeH?.value) || d.height)));
  d.width = w; d.height = h;
  applyCanvasSize();
  for (const layer of d.layers) renderLayer(layer);
  compositeDraw();
  if (dom.drawResizePop) dom.drawResizePop.hidden = true;
  sendSocket({ type: "draw:resize", roomId: d.roomId, width: w, height: h });
}

// ── 서버 이벤트 처리 ──
function handleDrawSocketMessage(message) {
  const d = state.draw;
  if (!d || message.roomId !== d.roomId) return;
  switch (message.type) {
    case "draw:state": {
      buildDrawFromDoc(message.doc || {});
      d.cursors.clear();
      if (Array.isArray(message.cursors)) {
        for (const c of message.cursors) if (c.clientId !== state.clientId) d.cursors.set(c.clientId, { ...c, trail: [] });
      }
      d.loaded = true;
      renderDrawOverlay();
      setDrawStatus(d.writable ? "" : "읽기 전용 — 대표자만 그릴 수 있어요", d.writable ? "" : "muted");
      break;
    }
    case "draw:stroke": {
      const layer = findDrawLayer(message.layerId);
      if (!layer) return;
      layer.strokes.push(message.stroke);
      paintStroke(layer.ctx, message.stroke);
      compositeDraw();
      break;
    }
    case "draw:remove": {
      for (const layer of d.layers) {
        const before = layer.strokes.length;
        layer.strokes = layer.strokes.filter((s) => s.id !== message.strokeId);
        if (layer.strokes.length !== before) { renderLayer(layer); compositeDraw(); break; }
      }
      d.myStrokes = d.myStrokes.filter((e) => e.strokeId !== message.strokeId);
      break;
    }
    case "draw:clear": {
      if (message.layerId === "*") {
        for (const layer of d.layers) { layer.strokes = []; renderLayer(layer); }
      } else {
        const layer = findDrawLayer(message.layerId);
        if (layer) { layer.strokes = []; renderLayer(layer); }
      }
      compositeDraw();
      break;
    }
    case "draw:resize": {
      d.width = message.width || d.width;
      d.height = message.height || d.height;
      applyCanvasSize();
      for (const layer of d.layers) renderLayer(layer);
      compositeDraw();
      break;
    }
    case "draw:layer-add": {
      if (findDrawLayer(message.layer.id)) return;
      const raw = message.layer;
      const layer = { id: raw.id, name: raw.name || "레이어", visible: true, locked: false, strokes: [], canvas: makeLayerCanvas(d), ctx: null };
      layer.ctx = layer.canvas.getContext("2d");
      d.layers.push(layer);
      renderDrawLayers();
      compositeDraw();
      break;
    }
    case "draw:layer-remove": {
      applyLayerRemoval(message.layerId);
      break;
    }
    case "draw:layer-update": {
      const layer = findDrawLayer(message.layerId);
      if (!layer) return;
      if (typeof message.visible === "boolean") layer.visible = message.visible;
      if (typeof message.locked === "boolean") layer.locked = message.locked;
      if (typeof message.name === "string") layer.name = message.name;
      renderDrawLayers();
      compositeDraw();
      break;
    }
    case "draw:layer-replace": {
      const layer = findDrawLayer(message.layerId);
      if (!layer) return;
      layer.strokes = Array.isArray(message.strokes) ? message.strokes.slice() : [];
      d.myStrokes = d.myStrokes.filter((e) => e.layerId !== layer.id);
      if (d.transform && d.transform.layerId === layer.id) d.transform = null; // 남의 변형이 확정되면 내 세션 폐기
      renderLayer(layer);
      compositeDraw();
      break;
    }
    case "draw:cursor": {
      if (message.clientId === state.clientId) break;
      let cur = d.cursors.get(message.clientId);
      if (!cur) { cur = { clientId: message.clientId, trail: [] }; d.cursors.set(message.clientId, cur); }
      const wasDrawing = cur.drawing;
      cur.name = message.name;
      cur.x = message.x;
      cur.y = message.y;
      cur.tool = message.tool;
      cur.color = message.color;
      cur.size = message.size;
      cur.active = message.active !== false;
      cur.drawing = Boolean(message.drawing);
      if (cur.drawing && cur.tool !== "eraser") {
        if (!wasDrawing) cur.trail = [];
        cur.trail.push([message.x, message.y]);
        if (cur.trail.length > 600) cur.trail.shift();
      } else {
        cur.trail = [];
      }
      renderDrawOverlay();
      break;
    }
    case "draw:cursor-leave": {
      if (d.cursors.delete(message.clientId)) renderDrawOverlay();
      break;
    }
    case "draw:layer-reorder": {
      const order = message.order || [];
      const map = new Map(d.layers.map((l) => [l.id, l]));
      const reordered = [];
      for (const id of order) if (map.has(id)) { reordered.push(map.get(id)); map.delete(id); }
      for (const l of map.values()) reordered.push(l);
      if (reordered.length === d.layers.length) d.layers = reordered;
      renderDrawLayers();
      compositeDraw();
      break;
    }
    default:
      break;
  }
}

function setDrawTool(tool) {
  const d = state.draw;
  const t = ["pen", "eraser", "fill", "move"].includes(tool) ? tool : "pen";
  if (d) {
    d.tool = t;
    if (t !== "move") d.transform = null; // 이동 도구를 벗어나면 변형 세션 종료
  }
  dom.drawToolPen?.classList.toggle("active", t === "pen");
  dom.drawToolEraser?.classList.toggle("active", t === "eraser");
  dom.drawToolFill?.classList.toggle("active", t === "fill");
  dom.drawToolMove?.classList.toggle("active", t === "move");
  updateDrawCanvasCursor();
  renderDrawOverlay();
}

function updateDrawCanvasCursor() {
  const c = dom.drawCanvas;
  if (!c) return;
  c.classList.remove("tool-pen", "tool-eraser", "tool-fill", "tool-move");
  c.classList.add("tool-" + (state.draw?.tool || "pen"));
}

function bindDrawEvents() {
  const canvas = dom.drawCanvas;
  if (canvas) {
    canvas.addEventListener("pointerdown", onDrawPointerDown);
    canvas.addEventListener("pointermove", onDrawPointerMove);
    canvas.addEventListener("pointerup", onDrawPointerUp);
    canvas.addEventListener("pointercancel", onDrawPointerUp);
    canvas.addEventListener("pointerleave", (e) => {
      const d = state.draw;
      if (!d) return;
      if (d.drawing) onDrawPointerUp(e);
      if (d.hoverPt) { d.hoverPt = null; sendSocket({ type: "draw:cursor-leave", roomId: d.roomId }); renderDrawOverlay(); }
    });
  }
  dom.drawToolPen?.addEventListener("click", () => setDrawTool("pen"));
  dom.drawToolEraser?.addEventListener("click", () => setDrawTool("eraser"));
  dom.drawToolFill?.addEventListener("click", () => setDrawTool("fill"));
  dom.drawToolMove?.addEventListener("click", () => setDrawTool("move"));
  dom.drawColor?.addEventListener("input", (e) => { if (state.draw) state.draw.color = e.target.value; });
  dom.drawSize?.addEventListener("input", (e) => {
    const v = Number(e.target.value) || 1;
    if (state.draw) state.draw.size = v;
    if (dom.drawSizeVal) dom.drawSizeVal.textContent = String(v);
    renderDrawOverlay();
  });
  dom.drawZoomIn?.addEventListener("click", () => zoomStep(1));
  dom.drawZoomOut?.addEventListener("click", () => zoomStep(-1));
  dom.drawZoomReset?.addEventListener("click", () => setDrawZoom(1));
  dom.drawUndo?.addEventListener("click", undoMyLastStroke);
  dom.drawRedo?.addEventListener("click", redoMyLastStroke);
  dom.drawClear?.addEventListener("click", clearActiveLayer);
  dom.drawResize?.addEventListener("click", () => { closeDrawMore(); toggleResizePop(); });
  dom.drawResizeApply?.addEventListener("click", applyResize);
  dom.drawSaveCanvas?.addEventListener("click", () => { closeDrawMore(); saveCanvasPng(); });
  dom.drawSaveLayer?.addEventListener("click", () => { closeDrawMore(); saveLayerPng(); });
  dom.drawCopyCanvas?.addEventListener("click", () => { closeDrawMore(); copyCanvasImage(); });
  // 이미지 넣기: 붙여넣기(Ctrl+V)를 못 하는 폰·태블릿용 파일 선택
  document.querySelector("#drawInsertImage")?.addEventListener("click", () => {
    closeDrawMore();
    const d = state.draw;
    if (!d || !d.loaded) return;
    if (!d.writable) { setDrawStatus("읽기 전용 그림판 — 대표자만 그릴 수 있어요", "bad"); return; }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file && state.draw) insertDrawImageFile(file);
    });
    input.click();
  });
  dom.drawMoreBtn?.addEventListener("click", (e) => { e.stopPropagation(); toggleDrawMore(); });
  document.addEventListener("click", (e) => {
    if (dom.drawMoreMenu && !dom.drawMoreMenu.hidden && !e.target.closest(".draw-more-wrap")) closeDrawMore();
  });
  dom.drawLayerAdd?.addEventListener("click", addDrawLayer);
  dom.drawLayerMergeBtn?.addEventListener("click", mergeSelectedLayers);
  dom.drawLayerBulkDelBtn?.addEventListener("click", deleteSelectedLayers);
  // 캔버스 크기를 마우스로 직접 조절하는 손잡이
  document.querySelectorAll(".draw-rz-handle").forEach((h) => {
    h.addEventListener("pointerdown", (e) => beginCanvasResize(e, h.dataset.drawRz || "se"));
  });
  // Ctrl+휠로 마우스 지점 기준 확대/축소
  dom.drawCanvasScroll?.addEventListener("wheel", (e) => {
    if (!state.draw || !document.body.classList.contains("draw-open")) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    zoomStep(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY);
  }, { passive: false });
  document.addEventListener("paste", handleDrawPaste);
  document.addEventListener("keydown", onDrawKeyDown);
  document.addEventListener("keyup", onDrawKeyUp);
  bindDrawLayersResize();
}

// ── 레이어 패널 폭 조절(드래그) — 사이드바와 같은 bindLayoutResizeHandle 재사용 ──
function applyDrawLayersWidth() {
  const body = document.querySelector(".draw-body");
  if (!body) return;
  const w = clampLayoutWidth("drawLayers", localStorage.getItem(layoutSizingConfig().drawLayers.key));
  body.style.setProperty("--draw-layers-w", `${w}px`);
}

function bindDrawLayersResize() {
  applyDrawLayersWidth();
  // 핸들은 레이어 패널 왼쪽 경계에 있으므로 왼쪽으로 끌면 넓어진다(growsLeft).
  bindLayoutResizeHandle(dom.drawLayersResizeHandle, "drawLayers", {
    target: document.querySelector(".draw-body"),
    growsLeft: true,
    onReset: applyDrawLayersWidth,
  });
}

function drawTypingTarget(e) {
  const t = e.target;
  return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
}

function onDrawKeyDown(e) {
  if (!state.draw || !document.body.classList.contains("draw-open")) return;
  // 포토샵식 실행취소/다시실행: Ctrl+Z(취소), Ctrl+Shift+Z · Ctrl+Y(다시실행)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redoMyLastStroke(); else undoMyLastStroke();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redoMyLastStroke(); return; }
  if (drawTypingTarget(e)) return;
  // 스페이스: 화면 이동(팬) 준비
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (!state.draw.spaceDown) {
      state.draw.spaceDown = true;
      dom.drawCanvasStage?.classList.add("space");
      dom.drawCanvasScroll?.classList.add("space");
    }
    return;
  }
  // 도구 단축키
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "b") setDrawTool("pen");
  else if (k === "e") setDrawTool("eraser");
  else if (k === "g") setDrawTool("fill");
  else if (k === "v") setDrawTool("move");
  else if (k === "[") { e.preventDefault(); adjustDrawSize(-1); }   // 포토샵식: 브러시 작게
  else if (k === "]") { e.preventDefault(); adjustDrawSize(1); }    // 포토샵식: 브러시 크게
  else if (k === "=" || k === "+") { e.preventDefault(); zoomStep(1); }
  else if (k === "-" || k === "_") { e.preventDefault(); zoomStep(-1); }
  else if (k === "0") { e.preventDefault(); setDrawZoom(1); }
}

// 브러시 굵기를 단축키([ ])로 조절 — 슬라이더·라벨·미리보기를 함께 갱신한다.
function adjustDrawSize(delta) {
  const d = state.draw;
  if (!d || !dom.drawSize) return;
  const min = Number(dom.drawSize.min) || 1;
  const max = Number(dom.drawSize.max) || 60;
  const v = Math.max(min, Math.min(max, (Number(d.size) || 1) + delta));
  if (v === d.size) return;
  d.size = v;
  dom.drawSize.value = String(v);
  if (dom.drawSizeVal) dom.drawSizeVal.textContent = String(v);
  renderDrawOverlay();
}

function onDrawKeyUp(e) {
  if (!state.draw) return;
  if (e.code === "Space" || e.key === " ") {
    state.draw.spaceDown = false;
    dom.drawCanvasStage?.classList.remove("space");
    dom.drawCanvasScroll?.classList.remove("space");
  }
}

// ── 안전한 마크다운 렌더러(외부 의존성 없음, HTML 이스케이프 후 변환) ──
function escapeHtmlText(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMarkdown(src, foldSet = null) {
  // \u0000~\u0002 는 렌더러 자리표시자 문자다. 입력에 섞이면 없는 코드블록을 가리켜 렌더링이 터지거나 링크 속성이 깨진다.
  const rawSrc = String(src || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0002]/g, "");
  // 1) 코드펜스(``` 또는 ```lang)를 먼저 빼내 보호. 언어 태그가 있으면 구문 강조에 쓴다.
  const codeBlocks = [];
  let text = rawSrc.replace(
    /```([a-zA-Z0-9+#._-]*)[ \t]*\n([\s\S]*?)```|```([\s\S]*?)```/g,
    (m, lang, body, bare) => {
      const idx = codeBlocks.length;
      if (body !== undefined) codeBlocks.push({ lang: (lang || "").toLowerCase(), code: body.replace(/\n$/, "") });
      else codeBlocks.push({ lang: "", code: (bare || "").replace(/^\n/, "").replace(/\n$/, "") });
      return ` CODE${idx} `;
  });
  // 2) 전체 HTML 이스케이프(이후 삽입되는 태그는 우리가 만든 안전한 것뿐)
  text = escapeHtmlText(text);
  // 여러 줄을 한 번에 색칠해도 각 줄의 목록·제목·인용 문법을 먼저 읽을 수 있게 한다.
  text = expandMemoMultilineColors(text);
  // 옵시디언 주석(%% ... %%)은 렌더링 결과에서 통째로 사라진다.
  text = text.replace(/%%[\s\S]*?%%/g, "");

  // 참조 링크 정의([ref]: url "title")는 화면에 안 보이고 링크 해석에만 쓰인다 — 본문에서 걷어낸다.
  const refMap = {};
  const lines = text.split("\n").filter((line) => {
    // 주소는 다른 링크 문법과 같이 http(s)만 받는다(javascript: 링크로 스크립트 실행 차단).
    const ref = line.match(/^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(https?:\/\/\S+)(?:[ \t]+&quot;([^&]*)&quot;)?[ \t]*$/);
    if (!ref) return true;
    refMap[ref[1].toLowerCase()] = { url: ref[2], title: ref[3] || "" };
    return false;
  });
  memoRefMap = refMap;
  // 체크박스·접기 식별자는 문서 전체를 통틀어 나타난 순서대로 번호를 매긴다.
  // (미리보기 클릭 → 원문의 N번째 항목을 찾아 토글/접기 하기 위한 안정적 인덱스)
  const counters = { cb: 0, fold: 0 };
  return renderMemoBlocks(lines, codeBlocks, counters, foldSet).join("\n");
}

// [text][ref] 참조 링크가 가리키는 [ref]: url "title" 정의. renderMarkdown 호출마다 새로 채워진다
// (동시 호출이 없는 단일 스레드 렌더러라 매개변수로 매 함수마다 꿰지 않고 모듈 상태로 공유 — 목록/인용 재귀 전체에서 참조).
let memoRefMap = {};

// 줄 배열을 블록(코드/목록/인용/표/제목/문단)으로 렌더한다. 인용문 안쪽 내용을 다시 이 함수로
// 재귀 호출해 임의 깊이로 중첩되는 '>' 를 지원한다(콜아웃도 인용의 특수한 경우로 여기서 갈라진다).
function renderMemoBlocks(lines, codeBlocks, counters, foldSet) {
  const html = [];
  for (let i = 0; i < lines.length; i++) {
    const coloredLine = unwrapMemoBlockColor(lines[i]);
    const line = coloredLine.text;
    const blockColor = coloredLine.color;
    const codeMatch = line.match(/^ CODE(\d+) $/);
    const blk = codeMatch && codeBlocks[Number(codeMatch[1])];
    if (blk) {
      const langTag = blk.lang ? `<span class="md-code-lang">${escapeHtmlText(blk.lang)}</span>` : "";
      html.push(`<pre class="md-code"${blk.lang ? ` data-lang="${escapeHtmlText(blk.lang)}"` : ""}>${langTag}<code>${highlightCode(blk.code, blk.lang)}</code></pre>`);
      continue;
    }
    // 목록: 연속된 목록 줄을 한 블록으로 모아 들여쓰기(탭) 기준 중첩 트리로 렌더한다.
    // 그래야 '- 로 찍은 점을 탭으로 층 나누기', 체크박스, 접기가 모두 동작한다.
    if (parseMemoListLine(lines[i])) {
      const items = [];
      let j = i;
      while (j < lines.length) {
        const it = parseMemoListLine(lines[j]);
        if (!it) break;
        items.push(it);
        j++;
      }
      html.push(renderMemoList(items, counters, foldSet));
      i = j - 1;
      continue;
    }
    // 인용: 연속된 '>' 줄을 모아 한 단계 벗긴 뒤 재귀 렌더 — 그 안에 다시 '>' 가 남아 있으면
    // 그만큼 더 중첩된다(3단계 인용, 콜아웃, 인용 속 목록 등이 여기서 자연히 해결됨).
    if (isMemoQuoteLine(line)) {
      const inner = [];
      let j = i;
      while (j < lines.length) {
        const peek = unwrapMemoBlockColor(lines[j]).text;
        if (!isMemoQuoteLine(peek)) break;
        inner.push(stripMemoQuoteLevel(peek));
        j++;
      }
      html.push(renderMemoQuote(inner, codeBlocks, counters, foldSet));
      i = j - 1;
      continue;
    }
    // 표: 헤더 줄 다음이 구분선(---/:--/--:)이면 그 뒤 이어지는 줄들을 본문 행으로 모은다.
    if (line.includes("|") && i + 1 < lines.length && isMemoTableDelim(unwrapMemoBlockColor(lines[i + 1]).text)) {
      const rows = [line];
      let j = i + 1;
      while (j < lines.length) {
        const peek = unwrapMemoBlockColor(lines[j]).text;
        if (!peek.includes("|") || /^\s*$/.test(peek)) break;
        rows.push(peek);
        j++;
      }
      html.push(renderMemoTable(rows));
      i = j - 1;
      continue;
    }
    if (/^\s*$/.test(line)) continue;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push("<hr />"); continue; }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      html.push(`<h${heading[1].length}${memoBlockStyle(blockColor)}>${inlineMarkdown(heading[2])}</h${heading[1].length}>`);
      continue;
    }
    // 일반 문단 — 앞쪽 탭/공백 들여쓰기를 미리보기에도 그대로 반영(옵시디언처럼).
    const indented = line.match(/^([ \t]+)(\S[\s\S]*)$/);
    if (indented) {
      const level = memoIndentLevel(indented[1]);
      html.push(`<p${memoBlockStyle(blockColor, `margin-left:${(level * 1.6).toFixed(2)}em`)}>${inlineMarkdown(indented[2])}</p>`);
    } else {
      html.push(`<p${memoBlockStyle(blockColor)}>${inlineMarkdown(line)}</p>`);
    }
  }
  return html;
}

// 콜아웃(> [!note] 등) 종류별 아이콘·기본 제목. 모르는 종류는 📌+원래 이름으로 대체(임의 종류 허용).
const MEMO_CALLOUT_META = {
  note: { icon: "📝", label: "Note" }, info: { icon: "ℹ️", label: "Info" },
  tip: { icon: "💡", label: "Tip" }, hint: { icon: "💡", label: "Tip" },
  warning: { icon: "⚠️", label: "Warning" }, caution: { icon: "⚠️", label: "Warning" },
  danger: { icon: "🚫", label: "Danger" }, error: { icon: "🚫", label: "Danger" },
  success: { icon: "✅", label: "Success" }, check: { icon: "✅", label: "Success" }, done: { icon: "✅", label: "Success" },
  question: { icon: "❓", label: "Question" }, faq: { icon: "❓", label: "Question" },
  quote: { icon: "❝", label: "Quote" }, cite: { icon: "❝", label: "Quote" },
  example: { icon: "📋", label: "Example" }, bug: { icon: "🐞", label: "Bug" }, todo: { icon: "📌", label: "Todo" },
};

// line 은 이미 HTML 이스케이프되어 '>' 가 '&gt;' 로 들어온다.
function isMemoQuoteLine(line) { return /^&gt;[ \t]?/.test(line); }
function stripMemoQuoteLevel(line) { return line.replace(/^&gt;[ \t]?/, ""); }

function renderMemoQuote(inner, codeBlocks, counters, foldSet) {
  const first = inner[0] || "";
  const callout = first.match(/^\[!([a-zA-Z가-힣_-]+)\]([-+])?[ \t]?(.*)$/);
  if (callout) {
    const type = callout[1].toLowerCase();
    const meta = MEMO_CALLOUT_META[type] || { icon: "📌", label: callout[1] };
    const title = callout[3] ? inlineMarkdown(callout[3]) : meta.label;
    const body = renderMemoBlocks(inner.slice(1), codeBlocks, counters, foldSet).join("\n");
    return `<div class="md-callout md-callout-${/^[a-z-]+$/.test(type) ? type : "note"}"><p class="md-callout-title">${meta.icon} ${title}</p>${body}</div>`;
  }
  const body = renderMemoBlocks(inner, codeBlocks, counters, foldSet).join("\n");
  return `<blockquote>${body}</blockquote>`;
}

// '|'로 나눈 표 한 줄을 셀 배열로. 이스케이프된 '\|' 는 칸 구분자로 세지 않는다.
function splitMemoTableRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let k = 0; k < s.length; k++) {
    if (s[k] === "\\" && s[k + 1] === "|") { cur += "|"; k++; continue; }
    if (s[k] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += s[k];
  }
  cells.push(cur.trim());
  return cells;
}
function isMemoTableDelim(line) {
  const cells = splitMemoTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}
// 표 HTML 생성 — 라이브 모드(client/memo-editor.js)도 window.AccordMemoRender.table 로 이 함수를 그대로 쓴다.
function renderMemoTable(rows) {
  const header = splitMemoTableRow(rows[0]);
  const aligns = splitMemoTableRow(rows[1]).map((c) => {
    const left = c.startsWith(":"), right = c.endsWith(":");
    return left && right ? "center" : right ? "right" : left ? "left" : "";
  });
  const style = (i) => (aligns[i] ? ` style="text-align:${aligns[i]}"` : "");
  const thead = header.map((c, i) => `<th${style(i)}>${inlineMarkdown(c)}</th>`).join("");
  const tbody = rows.slice(2).map((row) => {
    const cells = splitMemoTableRow(row);
    return `<tr>${header.map((_, i) => `<td${style(i)}>${inlineMarkdown(cells[i] || "")}</td>`).join("")}</tr>`;
  }).join("");
  return `<table class="md-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`;
}

function expandMemoMultilineColors(text) {
  return String(text).replace(
    /\{색:(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,20})\}([\s\S]*?)\{\/색\}/g,
    (whole, color, inner) => inner.includes("\n")
      ? inner.split("\n").map((line) => `{색:${color}}${line}{/색}`).join("\n")
      : whole,
  );
}

// 줄 전체(들여쓰기 제외)를 감싼 색 태그는 블록 문법보다 먼저 벗긴다.
// 목록 항목은 li 자체에 색을 적용해 숫자·글머리까지 함께 색칠한다.
function unwrapMemoBlockColor(line) {
  let text = String(line);
  let color = "";
  // 같은 범위를 여러 번 색칠해 태그가 겹쳐도 유한 횟수 안에서 모두 벗겨낸다.
  for (let guard = 0; guard < 32; guard++) {
    const match = text.match(/^([ \t]*)\{색:(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,20})\}([\s\S]*)\{\/색\}$/);
    if (!match) break;
    text = match[1] + match[3];
    color = match[2];
  }
  return { text, color };
}

function memoBlockStyle(color, extra = "") {
  const styles = [];
  if (extra) styles.push(extra);
  if (color) styles.push(`color:${color}`);
  return styles.length ? ` style="${styles.join(";")}"` : "";
}

// 앞쪽 공백/탭을 들여쓰기 층 수로 환산. 탭 1개 = 공백 2칸 = 1층(편집기 tab-size 와 동일).
function memoIndentLevel(ws) {
  let level = 0;
  let spaces = 0;
  for (let k = 0; k < ws.length; k++) {
    if (ws[k] === "\t") { level += 1; spaces = 0; }
    else { spaces += 1; if (spaces >= 2) { level += 1; spaces = 0; } }
  }
  return level;
}

// 한 줄이 목록 항목이면 {level, ordered, checkbox, content} 를 돌려준다(아니면 null).
// line 은 이미 HTML 이스케이프된 상태라 대괄호·별표는 그대로 남아 있다.
function parseMemoListLine(line) {
  const coloredLine = unwrapMemoBlockColor(line);
  const m = coloredLine.text.match(/^([ \t]*)([-*+]|\d+[.)])[ \t]+([\s\S]*)$/);
  if (!m) return null;
  const ordered = /\d/.test(m[2]);
  let content = m[3];
  let checkbox = null;
  if (!ordered) {
    // - [ ] / - [x] (뒤에 공백+내용, 또는 체크박스만)
    const cb = content.match(/^\[([ xX])\](?:[ \t]+([\s\S]*)|\s*)$/);
    if (cb) { checkbox = cb[1].toLowerCase() === "x" ? "checked" : "unchecked"; content = cb[2] || ""; }
  }
  return { level: memoIndentLevel(m[1]), ordered, start: parseInt(m[2], 10), checkbox, content, color: coloredLine.color };
}

// 평탄한 목록 항목 배열을 상대 들여쓰기로 중첩 트리로 만든 뒤 HTML 로 렌더.
function renderMemoList(items, counters, foldSet) {
  const root = { children: [] };
  const stack = [{ node: root, level: -1 }];
  for (const it of items) {
    while (stack.length > 1 && stack[stack.length - 1].level >= it.level) stack.pop();
    const node = { item: it, children: [] };
    stack[stack.length - 1].node.children.push(node);
    stack.push({ node, level: it.level });
  }
  return renderMemoListNodes(root.children, counters, foldSet);
}

function renderMemoListNodes(nodes, counters, foldSet) {
  if (!nodes.length) return "";
  const tag = nodes[0].item.ordered ? "ol" : "ul";
  // 목록의 시작 번호는 첫 항목이 정한다(라이브뷰·원문 재번호와 같은 규칙).
  const start = tag === "ol" && nodes[0].item.start > 1 ? ` start="${nodes[0].item.start}"` : "";
  const parts = [`<${tag} class="md-list"${start}>`];
  for (const node of nodes) {
    const it = node.item;
    const hasChildren = node.children.length > 0;
    const cls = [];
    let inner = "";
    if (hasChildren) {
      const foldId = counters.fold++;
      const collapsed = foldSet ? foldSet.has(foldId) : false;
      cls.push("md-foldable");
      if (collapsed) cls.push("md-collapsed");
      inner += `<span class="md-fold" data-fold="${foldId}" role="button" tabindex="0" aria-label="접기/펼치기"></span>`;
    }
    if (it.checkbox) {
      const cbId = counters.cb++;
      const checked = it.checkbox === "checked";
      cls.push("md-task");
      if (checked) cls.push("md-task-done");
      inner += `<input type="checkbox" class="md-check" data-cb="${cbId}"${checked ? " checked" : ""} />`;
      inner += `<span class="md-task-text">${inlineMarkdown(it.content)}</span>`;
    } else {
      inner += `<span class="md-li-text">${inlineMarkdown(it.content)}</span>`;
    }
    if (hasChildren) inner += renderMemoListNodes(node.children, counters, foldSet);
    const classAttr = cls.length ? ` class="${cls.join(" ")}"` : "";
    // 모든 항목에 기본색을 명시해 색칠한 부모의 색이 중첩 목록 자식까지 새지 않게 한다.
    const colorAttr = memoBlockStyle(it.color || "var(--text)");
    parts.push(`<li${classAttr}${colorAttr}>${inner}</li>`);
  }
  parts.push(`</${tag}>`);
  return parts.join("");
}

const DIRECT_IMAGE_URL_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
// og:image 프록시(fetchLinkPreviewImage, server.js)를 태울 gif 사이트 호스트 화이트리스트.
// 임의 URL을 서버가 대신 fetch하면 SSRF 위험이 있어 알려진 호스트만 허용한다.
const LINK_PREVIEW_HOSTS = new Set(["klipy.com", "www.klipy.com", "tenor.com", "www.tenor.com", "giphy.com", "www.giphy.com"]);

function isDirectImageUrl(url) {
  return DIRECT_IMAGE_URL_RE.test(url.split(/[?#]/)[0]);
}

function isLinkPreviewHost(url) {
  try {
    return LINK_PREVIEW_HOSTS.has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

// inlineMarkdown이 남겨둔 data-link-preview 링크(klipy/tenor/giphy 같은 확장자 없는 gif 페이지)를
// 서버의 og:image 프록시로 비동기 조회해 이미지로 바꿔치기한다. 메시지 DOM을 넣은 뒤 호출.
function hydrateLinkImagePreviews(container) {
  const anchors = container?.querySelectorAll?.("a[data-link-preview]");
  if (!anchors?.length) return;
  for (const a of anchors) {
    const url = a.dataset.linkPreview;
    a.removeAttribute("data-link-preview");
    fetch(`/api/link-image?url=${encodeURIComponent(url)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.image || !a.isConnected) return;
        a.className = "chat-image-link";
        a.textContent = "";
        const img = document.createElement("img");
        img.className = "chat-image";
        img.src = data.image;
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        a.appendChild(img);
      })
      .catch(() => {});
  }
}

function inlineMarkdown(str) {
  const links = [];
  const colors = [];
  const escapes = [];
  // 이스케이프(\* \_ \# 등)를 가장 먼저 자리표시자로 빼내 다른 인라인 문법이 건드리지 못하게 한다.
  let out = str.replace(/\\([\\`*_{}[\]()#+.!>~=|-])/g, (m, ch) => {
    escapes.push(ch);
    return `\u0001X${escapes.length - 1}\u0001`;
  });
  // 색 구문을 링크·강조보다 먼저 자리표시자로 보호한다. URL 뒤의 {/색}이 링크 주소에
  // 붙거나, 색 태그 사이의 **굵게** 같은 마크다운이 태그 경계를 깨는 문제를 막는다.
  out = out.replace(/\{색:(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,20})\}([\s\S]*?)\{\/색\}/g,
    (m, color, inner) => {
      colors.push({ color, inner });
      return `\u0001C${colors.length - 1}\u0001`;
    });
  // 이미지 ![alt](url "title")
  // 주소에는 \ 이스케이프 자리표시자(\u0001X)만 받고 링크·색(\u0001L/C)·멘션(\u0002) 자리표시자는 삼키지 않는다.
  out = out.replace(/!\[([^\]]*)\]\((https?:\/\/(?:[^\s)\u0001\u0002]|\u0001X\d+\u0001)+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, alt, url, title) => {
    links.push(`<img src="${url}" alt="${alt}"${title ? ` title="${title}"` : ""} loading="lazy" referrerpolicy="no-referrer" />`);
    return `\u0001L${links.length - 1}\u0001`;
  });
  // 명시적 링크 [text](url "title")
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/(?:[^\s)\u0001\u0002]|\u0001X\d+\u0001)+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, label, url, title) => {
    links.push(`<a href="${url}" target="_blank" rel="noopener"${title ? ` title="${title}"` : ""}>${label}</a>`);
    return `\u0001L${links.length - 1}\u0001`;
  });
  // 참조 링크 [text][ref] / [text][] — memoRefMap 은 renderMarkdown 이 채워 둔다.
  out = out.replace(/\[([^\]]+)\]\[([^\]]*)\]/g, (m, label, ref) => {
    const target = memoRefMap[(ref || label).toLowerCase()];
    if (!target) return m;
    links.push(`<a href="${target.url}" target="_blank" rel="noopener"${target.title ? ` title="${target.title}"` : ""}>${label}</a>`);
    return `\u0001L${links.length - 1}\u0001`;
  });
  // 명시적 자동 링크 <https://...>
  out = out.replace(/&lt;(https?:\/\/[^\s<>\u0001\u0002]+)&gt;/g, (m, url) => {
    links.push(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
    return `\u0001L${links.length - 1}\u0001`;
  });
  // 맨 URL 자동 링크. 이미지/gif 확장자로 끝나면 링크 텍스트 대신 그림으로 보여준다(디스코드식 임베드).
  // 확장자가 없는 gif 사이트 페이지 링크(klipy/tenor/giphy)는 og:image를 못 미리 알아서, 일단 평범한
  // 링크로 렌더링해두고 hydrateLinkImagePreviews()가 렌더 후 비동기로 이미지로 바꿔치기한다.
  // 자리표시자(\u0001 링크·색, \u0002 멘션)는 URL 에 삼키지 않는다(속성값 안에 태그가 끼어 마크업이 깨짐).
  out = out.replace(/(https?:\/\/[^\s<\u0001\u0002]+)/g, (m, url) => {
    if (isDirectImageUrl(url)) {
      links.push(`<a class="chat-image-link" href="${url}" target="_blank" rel="noopener"><img class="chat-image" src="${url}" alt="" loading="lazy" referrerpolicy="no-referrer" /></a>`);
    } else if (isLinkPreviewHost(url)) {
      links.push(`<a href="${url}" target="_blank" rel="noopener" data-link-preview="${url}">${url}</a>`);
    } else {
      links.push(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
    }
    return `\u0001L${links.length - 1}\u0001`;
  });
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  out = out.replace(/___([^_]+)___/g, "<strong><em>$1</em></strong>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*\s][^*]*?)\*/g, "<em>$1</em>");
  out = out.replace(/(^|[^a-zA-Z0-9])_([^_\s][^_]*?)_(?=[^a-zA-Z0-9]|$)/g, "$1<em>$2</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  out = out.replace(/==([^=]+)==/g, "<mark>$1</mark>");
  // 임베드/위키링크: 이 앱은 메모가 방마다 하나뿐이라 실제 이동 대상이 없다 — 안내용 스타일만 입힌다.
  out = out.replace(/!\[\[([^\]]+)\]\]/g, (m, target) => `<span class="md-embed">🖼 ${target.split("|")[0].split("#")[0]}</span>`);
  out = out.replace(/\[\[([^\]]+)\]\]/g, (m, target) => {
    const [path, alias] = target.split("|");
    return `<span class="md-wikilink">${alias || path.split("#")[0]}</span>`;
  });
  // 태그 #tag(URL 은 위에서 이미 자리표시자로 보호됨)
  out = out.replace(/(^|[\s(])#([a-zA-Z0-9가-힣_/-]+)/g, (m, pre, tag) => `${pre}<span class="md-tag">#${tag}</span>`);
  // 화이트리스트 인라인 HTML — 속성 없이 이 4개 태그만, XSS 표면을 늘리지 않기 위해 그 외는 절대 허용 안 함.
  // details/summary 는 블록 요소라 줄 단위 <p> 감싸기와 맞지 않아(여러 줄에 걸치면 태그가 깨짐) 제외.
  out = out.replace(/&lt;(\/?)(u|mark|sub|sup)&gt;/g, "<$1$2>");
  out = out.replace(/\u0001L(\d+)\u0001/g, (m, i) => links[Number(i)]);
  out = out.replace(/\u0001C(\d+)\u0001/g, (m, i) => {
    const entry = colors[Number(i)];
    // 색 안의 \ 이스케이프는 바깥 escapes 를 가리키므로 원래 형태로 되돌려 안쪽 호출이 다시 뽑게 한다(안 하면 "undefined" 로 보임).
    return entry ? `<span style="color:${entry.color}">${inlineMarkdown(entry.inner.replace(/\u0001X(\d+)\u0001/g, (x, j) => "\\" + escapes[Number(j)]))}</span>` : m;
  });
  out = out.replace(/\u0001X(\d+)\u0001/g, (m, i) => escapes[Number(i)]);
  return out;
}

// client/memo-editor.js(CM6 라이브 모드)가 미리보기와 같은 결과를 내도록 렌더러 일부를 공유한다.
// memo-editor.bundle.js 는 이 스크립트보다 먼저 로드되므로, 여기서 정의한 함수는 실제 호출 시점(뷰 갱신)에만
// window.AccordMemoRender 로 읽힌다 — 번들 쪽에서 모듈 최상단 상수로 캐시해 두면 안 된다.
window.AccordMemoRender = {
  tokens: highlightTokens,
  // 라이브 모드는 원문(비이스케이프) 그대로 넘기므로 renderMemoTable 이 기대하는 escapeHtmlText 를 여기서 해 준다
  // (미리보기 경로는 renderMarkdown 이 문서 전체를 한 번에 이스케이프해서 넘기므로 이중 이스케이프를 피해 별도 함수로 둔다).
  table: (rawRows) => renderMemoTable(rawRows.map(escapeHtmlText)),
};

// welcome: 채널이 하나도 없는 사람이 처음 들어왔을 때(가입 직후 등) 인사말을 붙여 연다.
function openChannelModal({ welcome = false } = {}) {
  if (!dom.channelModal) return;
  setChannelModalTab("create");
  setChannelModalMessage("");
  const nick = state.auth.user?.displayName || state.auth.user?.username || "";
  if (dom.channelModalTitle) dom.channelModalTitle.textContent = welcome && nick ? `환영합니다, ${nick}님` : "채널";
  if (dom.channelWelcome) dom.channelWelcome.hidden = !welcome;
  dom.channelCreateName.value = "";
  dom.channelCreateName.placeholder = nick ? `${nick}의 채널` : "새 채널";
  dom.channelJoinCode.value = "";
  renderChannelMade();
  dom.channelModal.hidden = false;
  dom.channelCreateName.focus();
}
// 고른 방식(혼자/같이)에 따라 처음 만들어질 방을 미리 보여 준다(data-store CHANNEL_TEMPLATES 와 같게).
function renderChannelMade() {
  if (!dom.channelMade) return;
  const team = dom.channelWho?.querySelector(".active")?.dataset.template === "team";
  const rooms = team ? [["memo", "첫 메모"], ["voice", "일반"], ["chat", "잡담"]] : [["memo", "첫 메모"], ["memo", "할 일"]];
  dom.channelMade.innerHTML = "만들어지는 방 " + rooms.map(([type, name]) => `<span data-type="${type}">${name}</span>`).join("");
}
function closeChannelModal() { if (dom.channelModal) dom.channelModal.hidden = true; }
function setChannelModalTab(tab) {
  const create = tab !== "join";
  dom.channelTabCreate?.classList.toggle("active", create);
  dom.channelTabJoin?.classList.toggle("active", !create);
  if (dom.channelCreateForm) dom.channelCreateForm.hidden = !create;
  if (dom.channelJoinForm) dom.channelJoinForm.hidden = create;
  setChannelModalMessage("");
}
function setChannelModalMessage(text, ok = false) {
  if (!dom.channelModalMessage) return;
  dom.channelModalMessage.textContent = text || "";
  dom.channelModalMessage.classList.toggle("ok", Boolean(ok));
}

// parentGroupId 를 안 주면 지금 열어 둔 방이 있는 그룹에 만든다.
function openRoomModal(parentGroupId = "") {
  if (!dom.roomModal) return;
  const channel = currentChannel();
  dom.roomModalName.value = "";
  if (channel) fillRoomParentSelect(dom.roomModalParent, channel, parentGroupId || currentRoomGroupId(channel));
  setRoomModalMessage("");
  finishRoomAdd();
  const last = localStorage.getItem("accordLastRoomType") || "memo";
  const pick = document.querySelector(`input[name="roomType"][value="${CSS.escape(last)}"]`) || document.querySelector('input[name="roomType"][value="memo"]');
  if (pick) pick.checked = true;
  updateRoomModalPlaceholder();
  dom.roomModal.hidden = false;
  dom.roomModalName.focus();
}
function closeRoomModal() { finishRoomAdd(); if (dom.roomModal) dom.roomModal.hidden = true; }
// 방 추가 대기 끝내기: message 가 있으면 창에 남겨 보여 준다.
function finishRoomAdd(message = "") {
  clearTimeout(state.pendingRoomAddTimer);
  state.pendingRoomAdd = null;
  if (dom.roomModalConfirm) dom.roomModalConfirm.disabled = false;
  if (message) setRoomModalMessage(message);
}
// channels 가 새로 오면 방금 추가한 방(전에 없던 같은 종류의 방)을 찾아 창을 닫고 연다.
function resolvePendingRoomAdd() {
  const pending = state.pendingRoomAdd;
  if (!pending) return;
  const channel = state.channels.find((c) => c.id === pending.channelId);
  const room = channel?.rooms?.find((r) => !pending.known.has(r.id) && r.type === pending.type);
  if (!room) return;
  closeRoomModal();
  // 통화 중에 통화방을 만들면 지금 통화를 끊지 않게 열지 않는다.
  if (state.currentChannelId === channel.id && (room.type !== "voice" || !state.currentRoom)) openRoom(room.id, room.type);
}
function updateRoomModalPlaceholder() {
  const type = document.querySelector('input[name="roomType"]:checked')?.value || "memo";
  if (dom.roomModalName) dom.roomModalName.placeholder = `비워 두면 “${ROOM_TYPE_META[type]?.label || "새 방"}”`;
}
// 지금 열어 둔 방(메모 · 채팅 · 통화 …)이 들어 있는 그룹 id. 없으면 "" (최상위).
function currentRoomGroupId(channel) {
  const openId = activeMemoPane?.session?.roomId || state.activeChat?.roomId || state.currentRoom?.id || state.draw?.roomId || state.table?.roomId || "";
  if (!openId) return "";
  const find = (nodes, parent) => {
    for (const node of nodes || []) {
      if (node.kind === "room" && node.id === openId) return parent;
      if (node.kind === "group") { const hit = find(node.children, node.id); if (hit !== null) return hit; }
    }
    return null;
  };
  return find(normalizedRoomLayout(channel), "") || "";
}
function setRoomModalMessage(text, ok = false) {
  if (!dom.roomModalMessage) return;
  dom.roomModalMessage.textContent = text || "";
  dom.roomModalMessage.classList.toggle("ok", Boolean(ok));
}

// 방 이름 변경 모달(우클릭에서 호출)
let roomRenameTargetId = "";
function openRoomRenameModal(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found || !dom.roomRenameModal) return;
  roomRenameTargetId = roomId;
  dom.roomRenameInput.value = found.room.name || "";
  if (dom.roomRenameMessage) dom.roomRenameMessage.textContent = "";
  // 인원/읽기전용/방별권한은 대표자 전용. 방 이름 변경 권한만 있는 유저에겐 이름 필드만 보인다.
  const owner = isChannelOwner(found.channel);
  const isVoice = owner && found.room.type === "voice";
  const canReadOnly = owner && ["chat", "memo", "draw", "table"].includes(found.room.type);
  if (dom.roomLimitField) dom.roomLimitField.hidden = !isVoice;
  if (dom.roomLimitInput) dom.roomLimitInput.value = String(found.room.limit || 8);
  if (dom.roomReadOnlyField) dom.roomReadOnlyField.hidden = !canReadOnly;
  if (dom.roomReadOnlyInput) dom.roomReadOnlyInput.checked = Boolean(found.room.readOnly);
  if (dom.roomPermsButton) dom.roomPermsButton.hidden = !owner;
  if (dom.roomStatsButton) dom.roomStatsButton.hidden = !owner;
  dom.roomRenameModal.hidden = false;
  dom.roomRenameInput.focus();
  dom.roomRenameInput.select();
}
function closeRoomRenameModal() {
  if (dom.roomRenameModal) dom.roomRenameModal.hidden = true;
  roomRenameTargetId = "";
}
function confirmRoomRename() {
  const found = findRoomInChannels(roomRenameTargetId);
  if (!found) { closeRoomRenameModal(); return; }
  const name = (dom.roomRenameInput.value || "").trim();
  if (!name) { if (dom.roomRenameMessage) dom.roomRenameMessage.textContent = "이름을 입력해 주세요."; return; }
  if (name !== found.room.name) {
    sendSocket({ type: "channel:rename-room", channelId: found.channel.id, roomId: roomRenameTargetId, name });
  }
  // 인원/읽기전용은 대표자만(서버도 재확인). 이름만 바꾸는 권한 유저는 여기서 건너뛴다.
  if (!isChannelOwner(found.channel)) { closeRoomRenameModal(); return; }
  if (found.room.type === "voice") {
    const limit = Math.max(1, Math.min(99, Math.floor(Number(dom.roomLimitInput.value) || 8)));
    if (limit !== (found.room.limit || 8)) {
      sendSocket({ type: "channel:set-room-limit", channelId: found.channel.id, roomId: roomRenameTargetId, limit });
    }
  } else if (["chat", "memo", "draw", "table"].includes(found.room.type) && dom.roomReadOnlyInput) {
    const value = dom.roomReadOnlyInput.checked;
    if (value !== Boolean(found.room.readOnly)) {
      sendSocket({ type: "channel:set-room-readonly", channelId: found.channel.id, roomId: roomRenameTargetId, value });
    }
  }
  closeRoomRenameModal();
}

// 방 통계 모달(대표자 전용, "방 설정"에서 진입)
let roomStatsTargetId = "";
let roomStatsTimer = 0;
const ROOM_STATS_COLUMNS = {
  voice: [
    ["joinMs", "접속 시간", formatDuration],
    ["micOnMs", "마이크 켠 시간", formatDuration],
    ["screenOnMs", "화면공유 시간", formatDuration],
    ["soundOnMs", "소리공유 시간", formatDuration],
  ],
  memo: [
    ["viewMs", "접속 시간", formatDuration],
    ["charsTyped", "입력한 글자수", String],
    ["charsDeleted", "지운 글자수", String],
    ["linesTyped", "입력한 줄수", String],
  ],
  chat: [
    ["viewMs", "접속 시간", formatDuration],
    ["charsTyped", "입력한 글자수", String],
    ["messages", "보낸 메시지", String],
    ["emojis", "보낸 이모지", String],
    ["files", "보낸 파일", String],
    ["links", "보낸 링크", String],
  ],
  draw: [
    ["viewMs", "접속 시간", formatDuration],
  ],
  table: [
    ["viewMs", "접속 시간", formatDuration],
  ],
};

function openRoomStatsModal(roomId) {
  const found = findRoomInChannels(roomId);
  if (!found || !dom.roomStatsModal || !isChannelOwner(found.channel)) return;
  roomStatsTargetId = roomId;
  if (dom.roomStatsTitle) dom.roomStatsTitle.textContent = `${found.room.name} 통계`;
  if (dom.roomStatsTotal) dom.roomStatsTotal.textContent = "불러오는 중…";
  if (dom.roomStatsTableWrap) dom.roomStatsTableWrap.innerHTML = "";
  dom.roomStatsModal.hidden = false;
  // 창을 열어둔 동안 1초마다 다시 받아 숫자가 실시간으로 올라가게 한다(서버가 진행 중인 구간까지 더해서 보냄).
  requestRoomStats();
  if (roomStatsTimer) clearInterval(roomStatsTimer);
  roomStatsTimer = window.setInterval(requestRoomStats, 1000);
}

function requestRoomStats() {
  const found = findRoomInChannels(roomStatsTargetId);
  if (!found) return;
  sendSocket({ type: "channel:room-stats", channelId: found.channel.id, roomId: roomStatsTargetId });
}

function closeRoomStatsModal() {
  if (roomStatsTimer) { clearInterval(roomStatsTimer); roomStatsTimer = 0; }
  if (dom.roomStatsModal) dom.roomStatsModal.hidden = true;
  roomStatsTargetId = "";
}

function renderRoomStats(message) {
  if (!dom.roomStatsModal || dom.roomStatsModal.hidden || message.roomId !== roomStatsTargetId) return;
  if (dom.roomStatsTotal) {
    dom.roomStatsTotal.textContent = message.roomType === "voice"
      ? `전체 통화 시간: ${formatDuration(message.totalMs || 0)}`
      : "";
  }
  const columns = ROOM_STATS_COLUMNS[message.roomType] || [];
  if (!dom.roomStatsTableWrap) return;
  dom.roomStatsTableWrap.innerHTML = "";
  const users = (message.users || []).slice().sort((a, b) => (b[columns[0]?.[0]] || 0) - (a[columns[0]?.[0]] || 0));
  if (!users.length) {
    const empty = document.createElement("p");
    empty.className = "account-message";
    empty.textContent = "아직 기록된 통계가 없습니다.";
    dom.roomStatsTableWrap.append(empty);
    return;
  }
  const table = document.createElement("table");
  table.className = "room-stats-table";
  const head = document.createElement("tr");
  head.append(makeStatsCell("이름", "th"), ...columns.map(([, label]) => makeStatsCell(label, "th")));
  table.append(head);
  for (const user of users) {
    const row = document.createElement("tr");
    row.append(makeStatsCell(user.name || "(알 수 없음)", "td"));
    for (const [key, , fmt] of columns) row.append(makeStatsCell(fmt(user[key] || 0), "td"));
    table.append(row);
  }
  dom.roomStatsTableWrap.append(table);
}

function makeStatsCell(text, tag) {
  const cell = document.createElement(tag);
  cell.textContent = text;
  return cell;
}

function openChannelMenu() {
  const channel = currentChannel();
  if (!channel || !dom.channelMenuModal) return;
  const owner = isChannelOwner(channel); // 대표자(공동대표 포함)
  const creator = isChannelCreator(channel); // 창설자만
  dom.channelInviteCode.textContent = channel.inviteCode || "------";
  dom.channelRenameInput.value = channel.name || "";
  if (dom.channelRenameInput) dom.channelRenameInput.disabled = !owner;
  if (dom.channelRenameButton) dom.channelRenameButton.hidden = !owner;
  if (dom.channelRolesButton) dom.channelRolesButton.hidden = !owner; // 역할·권한은 대표만
  if (dom.channelDeleteButton) {
    dom.channelDeleteButton.hidden = !creator; // 삭제는 창설자만
    // 다른 멤버가 남아 있으면 삭제 불가(창설자 혼자일 때만)
    const soloMember = (channel.members || []).length <= 1;
    dom.channelDeleteButton.disabled = !soloMember;
    dom.channelDeleteButton.title = soloMember ? "" : "다른 멤버가 있어 삭제할 수 없습니다. 먼저 모두 내보내세요.";
  }
  // 채널 아이콘: 대표자만 변경 가능
  if (dom.channelIconRow) dom.channelIconRow.hidden = !owner;
  setAvatar(dom.channelIconPreview, { avatar: channel.icon, displayName: channel.name });
  // AI방 설정: 대표자만, AI방이 하나라도 있을 때만 노출
  const hasAiRoom = (channel.rooms || []).some((r) => r.type === "ai");
  if (dom.aiSettingsRow) dom.aiSettingsRow.hidden = !(owner && hasAiRoom);
  if (owner && hasAiRoom) {
    const cfg = channel.aiConfig || { hasKey: false, model: "" };
    for (const provider of Object.keys(AI_PROVIDERS)) {
      dom.aiKeyInputs[provider].value = "";
      setAiKeyPlaceholder(provider, cfg.providers?.[provider]);
    }
    if (dom.aiModelInput) dom.aiModelInput.value = cfg.model || "";
    sendSocket({ type: "ai:models", channelId: channel.id });
    setAiSettingsState(cfg.hasKey ? "현재 키가 설정되어 있습니다." : "키가 없어 AI방을 쓸 수 없습니다.");
  }
  setChannelMenuMessage("");
  dom.channelMenuModal.hidden = false;
}
function closeChannelMenu() { if (dom.channelMenuModal) dom.channelMenuModal.hidden = true; }
function setChannelMenuMessage(text, ok = false) {
  if (!dom.channelMenuMessage) return;
  dom.channelMenuMessage.textContent = text || "";
  dom.channelMenuMessage.classList.toggle("ok", Boolean(ok));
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

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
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

async function enterScreenFullscreen() {
  if (!dom.screenStage || dom.screenStage.hidden) return;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await dom.screenStage.requestFullscreen();
    }
  } catch {
    setMessage("전체화면을 열 수 없습니다.");
  }
}

async function closeScreenViewer() {
  if (document.fullscreenElement === dom.screenStage) {
    await document.exitFullscreen().catch(() => {});
  }
  if (document.pictureInPictureElement === dom.screenViewer) {
    await document.exitPictureInPicture().catch(() => {});
  }
  state.selectedScreenPeerId = "";
  renderScreenStage();
  // 참가자 카드의 "보고 있음" 라벨이 남지 않도록 함께 갱신한다.
  renderParticipants();
}

function toggleScreenFitMode() {
  state.screenFitMode = state.screenFitMode === "cover" ? "contain" : "cover";
  localStorage.setItem("voiceChatScreenFitMode", state.screenFitMode);
  applyScreenFitMode();
  revealScreenControls();
}

// ── 화면 공유 PIP(작은 플로팅 창) ──
// 브라우저/일렉트론(크로미움) 내장 Picture-in-Picture API로 진짜 OS 레벨 플로팅 창을 띄운다.
// 예전엔 CSS position:fixed로 흉내냈는데 앱 창 경계 밖으로 못 나가는 한계가 있어서 네이티브 PIP로 교체.
function toggleScreenPip() {
  if (!dom.screenViewer) return;
  if (document.pictureInPictureElement === dom.screenViewer) {
    document.exitPictureInPicture().catch(() => {});
  } else if (document.pictureInPictureEnabled && dom.screenViewer.readyState >= 1) {
    dom.screenViewer.requestPictureInPicture().catch(() => {});
  }
}

function updateScreenPipButton() {
  if (!dom.screenPipButton) return;
  const active = document.pictureInPictureElement === dom.screenViewer;
  dom.screenPipButton.hidden = !document.pictureInPictureEnabled || dom.screenStage.classList.contains("is-grid");
  dom.screenPipButton.classList.toggle("active", active);
  setStageIconButton(dom.screenPipButton, "pip", active ? "원래 위치로 되돌리기" : "작은 창으로 띄우기 (PIP)");
}

function applyScreenFitMode() {
  if (!dom.screenStage) return;
  dom.screenStage.dataset.fit = state.screenFitMode;
  if (dom.screenFitButton) {
    setStageIconButton(dom.screenFitButton, state.screenFitMode === "cover" ? "fit" : "fill",
      state.screenFitMode === "cover" ? "잘림 없이 맞춤으로 보기" : "꽉 채우기 (일부 잘릴 수 있음)");
  }
}

// 화면 공유 칸 위 버튼은 캡슐처럼 아이콘만, 설명은 툴팁으로.
function setStageIconButton(button, icon, label) {
  button.innerHTML = uiIcon(icon);
  button.title = label;
  button.setAttribute("aria-label", label);
}

function revealScreenControls() {
  if (!dom.screenStage || dom.screenStage.hidden) return;
  dom.screenStage.classList.remove("screen-controls-hidden");
  if (state.screenControlsHideTimer) window.clearTimeout(state.screenControlsHideTimer);
  state.screenControlsHideTimer = window.setTimeout(() => {
    if (!dom.screenStage || dom.screenStage.hidden) return;
    dom.screenStage.classList.add("screen-controls-hidden");
  }, 2200);
}

// 터치·펜으로 화면 공유 보기를 확대(두 손가락 1~4배)·이동(확대 중 끌기)한다. 폰에서 데스크톱 공유 글자를 읽으려고.
// 마우스는 건드리지 않는다. 확대했을 때만 touch-action 을 막아 평소에는 패널 스크롤이 그대로 된다.
// 보는 화면이 바뀌거나(loadstart) 전체화면이 바뀌면 원래 크기로 돌린다.
function bindScreenViewerPinch() {
  const video = dom.screenViewer;
  if (!video) return;
  const points = new Map();
  let scale = 1;
  let x = 0;
  let y = 0;
  let startDist = 1;
  let startScale = 1;
  const center = () => {
    let cx = 0;
    let cy = 0;
    for (const p of points.values()) { cx += p.x; cy += p.y; }
    return { x: cx / points.size, y: cy / points.size };
  };
  const spread = () => {
    const [a, b] = points.values();
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  };
  const apply = () => {
    const maxX = ((scale - 1) * video.clientWidth) / 2;
    const maxY = ((scale - 1) * video.clientHeight) / 2;
    x = Math.max(-maxX, Math.min(maxX, x));
    y = Math.max(-maxY, Math.min(maxY, y));
    video.style.transform = scale > 1 ? `translate(${x}px, ${y}px) scale(${scale})` : "";
    video.style.touchAction = scale > 1 ? "none" : "";
  };
  const reset = () => {
    points.clear();
    scale = 1;
    apply();
  };
  video.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") return;
    points.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (points.size === 2) {
      startDist = spread();
      startScale = scale;
    }
  });
  video.addEventListener("pointermove", (event) => {
    const p = points.get(event.pointerId);
    if (!p) return;
    const before = center();
    p.x = event.clientX;
    p.y = event.clientY;
    if (points.size >= 2) scale = Math.max(1, Math.min(4, (startScale * spread()) / startDist));
    const after = center();
    if (scale > 1) {
      x += after.x - before.x;
      y += after.y - before.y;
    }
    apply();
  });
  const release = (event) => {
    points.delete(event.pointerId);
    if (points.size === 2) {
      startDist = spread();
      startScale = scale;
    }
  };
  video.addEventListener("pointerup", release);
  video.addEventListener("pointercancel", release);
  video.addEventListener("loadstart", reset);
  document.addEventListener("fullscreenchange", reset);
}

// ===== 화면 공유 보기 높이 조절 =====
// 아래 가장자리 손잡이를 위아래로 끌어 보기 높이를 줄이거나 패널 끝까지 늘린다(디스코드처럼).
// 높이는 --screen-stage-h 로만 넣는다. 창이 줄어 자리가 모자라면 CSS(flex 줄어듦)가 보기를 줄여 도크는 밀려나지 않는다.
// 더블클릭하면 기본 높이로, 손잡이에 포커스가 있으면 ↑/↓ 로 40px 씩 조절한다.
function screenStageMaxHeight() {
  // 통화 패널 안에서 제목줄·도크·간격을 뺀 나머지 전부(참가자 목록 자리까지 다 쓸 수 있다).
  const stage = dom.screenStage;
  const panel = stage.parentElement;
  const style = getComputedStyle(panel);
  const shown = [...panel.children].filter((el) => el.getClientRects().length && !/absolute|fixed/.test(getComputedStyle(el).position));
  let used = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  used += (parseFloat(style.rowGap) || 0) * Math.max(0, shown.length - 1);
  for (const el of shown) if (el !== stage && !el.classList.contains("participants")) used += el.offsetHeight;
  return panel.clientHeight - used;
}

function bindScreenStageResize() {
  const stage = dom.screenStage;
  const handle = dom.screenStageResize;
  if (!stage || !handle) return;
  const key = "accordScreenStageHeight";
  const min = 160;
  const saved = Number(localStorage.getItem(key));
  if (saved >= min) stage.style.setProperty("--screen-stage-h", `${Math.round(saved)}px`);
  const setHeight = (value, max) => {
    const h = Math.round(Math.max(min, Math.min(Math.max(min, max), value)));
    stage.style.setProperty("--screen-stage-h", `${h}px`);
    return h;
  };
  let startY = 0;
  let startH = 0;
  let maxH = 0;
  let lastH = 0;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    startY = event.clientY;
    startH = stage.offsetHeight;
    maxH = screenStageMaxHeight();
    lastH = 0;
    handle.classList.add("dragging");
    document.body.classList.add("resizing-screen-stage");
    try { handle.setPointerCapture(event.pointerId); } catch {}
  });
  handle.addEventListener("pointermove", (event) => {
    if (!handle.classList.contains("dragging")) return;
    // 탭할 때 손가락이 1~2px 흔들린 건 끌기로 치지 않는다(기본 반응형 높이를 고정값으로 덮지 않게).
    if (!lastH && Math.abs(event.clientY - startY) < 3) return;
    lastH = setHeight(startH + event.clientY - startY, maxH);
  });
  // 손을 떼거나 취소(제스처·회전)되면 끝낸다. 실제로 끈 경우에만 저장한다 — 그냥 누르기만 하면 기본(반응형) 높이 유지.
  const end = () => {
    if (!handle.classList.contains("dragging")) return;
    handle.classList.remove("dragging");
    document.body.classList.remove("resizing-screen-stage");
    if (lastH) localStorage.setItem(key, String(lastH));
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("lostpointercapture", end);
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const h = setHeight(stage.offsetHeight + (event.key === "ArrowDown" ? 40 : -40), screenStageMaxHeight());
    localStorage.setItem(key, String(h));
  });
  handle.addEventListener("dblclick", () => {
    stage.style.removeProperty("--screen-stage-h");
    localStorage.removeItem(key);
  });
}

function updateScreenFullscreenButton() {
  if (!dom.screenFullscreenButton) return;
  const full = document.fullscreenElement === dom.screenStage;
  setStageIconButton(dom.screenFullscreenButton, full ? "unfull" : "full", full ? "전체화면 나가기" : "전체화면");
}

function renderScreenStage() {
  const shares = getActiveScreenShares();
  // "grid" = 켜진 화면 공유를 한 번에 모두 보기(디스코드처럼). 타일을 누르면 그 사람만 크게 본다.
  const grid = state.selectedScreenPeerId === "grid" && shares.length > 0;
  const selected = grid ? null : shares.find((item) => item.id === state.selectedScreenPeerId) || null;
  // 보던 사람이 공유를 끄면 창을 바로 닫지 않고 알린다(디스코드처럼). 보는 사람이 직접 닫으면 되고, 그 사람이 다시 공유하면 바로 이어서 보인다.
  const endedPeer = selected || grid ? null : state.peers.get(state.selectedScreenPeerId);
  dom.screenEndedNotice.hidden = !endedPeer;
  dom.screenStage.classList.toggle("is-grid", grid);
  renderScreenGrid(grid ? shares : []);
  updateScreenPipButton();
  if (!selected && !endedPeer && !grid) {
    // 보던 공유가 사라져도 다른 공유로 자동 전환하지 않는다 — 잘못된 "보고 있음" 표시의 원인.
    // 내 미리보기("local")는 공유 재시작 중 잠깐 사라질 수 있으니 선택을 유지한다.
    if (state.selectedScreenPeerId && state.selectedScreenPeerId !== "local") {
      state.selectedScreenPeerId = "";
      renderParticipants();
    }
    // 공유가 끝났는데 전체화면이 유지되면 검은 화면만 남는다.
    if (document.fullscreenElement === dom.screenStage) {
      document.exitFullscreen().catch(() => {});
    }
    dom.screenStage.hidden = true;
    dom.screenStage.classList.remove("screen-controls-hidden");
    dom.screenViewer.srcObject = null;
    dom.screenShareList.innerHTML = "";
    if (state.screenControlsHideTimer) window.clearTimeout(state.screenControlsHideTimer);
    state.screenControlsHideTimer = 0;
    updateScreenStatsOverlay();
    return;
  }

  dom.screenStage.hidden = false;
  applyScreenFitMode();
  updateScreenFullscreenButton();
  const viewing = selected || (endedPeer ? { name: endedPeer.name, kind: "screen", stream: null } : null);
  dom.screenViewerTitle.textContent = viewing
    ? `${viewing.name}님의 ${viewing.kind === "camera" ? "카메라" : "화면"}`
    : `화면 공유 ${shares.length}개 모두 보기`;
  dom.screenEndedNotice.textContent = endedPeer ? `${endedPeer.name}님이 화면 공유를 껐습니다` : "";
  if (viewing && dom.screenViewer.srcObject !== viewing.stream) {
    dom.screenViewer.srcObject = viewing.stream;
    dom.screenViewer.play?.().catch(() => {});
  }
  revealScreenControls();

  dom.screenShareList.innerHTML = "";
  // 공유가 둘 이상일 때만 고르는 줄을 보인다(하나면 제목이 이미 누구 화면인지 말해 준다).
  const pills = shares.length >= 2 ? [{ id: "grid", name: "모두 보기" }, ...shares] : [];
  for (const share of pills) {
    const button = document.createElement("button");
    button.className = "screen-share-pill";
    button.type = "button";
    button.dataset.screenPeerId = share.id;
    button.textContent = share.name;
    button.classList.toggle("active", share.id === state.selectedScreenPeerId);
    dom.screenShareList.append(button);
  }
  updateScreenStatsOverlay();
}

// 모두 보기 격자. 다시 그릴 때마다 video 를 새로 만들면 깜빡이므로 공유자별 타일을 재사용한다.
function renderScreenGrid(shares) {
  const gridEl = dom.screenTileGrid;
  const ids = new Set(shares.map((share) => share.id));
  for (const tile of [...gridEl.children]) {
    if (!ids.has(tile.dataset.screenPeerId)) tile.remove();
  }
  gridEl.style.setProperty("--cols", String(Math.ceil(Math.sqrt(shares.length)) || 1));
  for (const share of shares) {
    let tile = gridEl.querySelector(`[data-screen-peer-id="${cssEscape(share.id)}"]`);
    if (!tile) {
      tile = document.createElement("button");
      tile.type = "button";
      tile.className = "screen-tile";
      tile.dataset.screenPeerId = share.id;
      tile.title = "크게 보기";
      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      tile.append(video, document.createElement("span"));
      gridEl.append(tile);
    }
    tile.lastChild.textContent = share.name;
    const video = tile.firstChild;
    if (video.srcObject !== share.stream) {
      video.srcObject = share.stream;
      video.play?.().catch(() => {});
    }
  }
}

// 화면공유 보기 왼쪽 위 해상도·fps 표시. 받은 프레임 수와, 그중 그림이 실제로 바뀐 프레임 수를 따로 센다 —
// 공유 쪽 캡처가 같은 화면을 반복해 보내면 fps는 30이어도 체감은 스톱모션이라 둘을 같이 봐야 한다.
function updateScreenStatsOverlay() {
  const overlay = dom.screenStatsOverlay;
  const video = dom.screenViewer;
  const probe = state.screenStatsOverlay;
  const on = Boolean(overlay) && state.screenStatsOverlayEnabled && !dom.screenStage.hidden && dom.screenEndedNotice.hidden
    && !dom.screenStage.classList.contains("is-grid");
  if (overlay) overlay.hidden = !on;
  if (!on) {
    window.clearInterval(probe.timer);
    video.cancelVideoFrameCallback?.(probe.frameHandle);
    probe.timer = 0;
    return;
  }
  if (probe.timer) return;
  const onFrame = () => {
    probe.frames += 1;
    countScreenFrameChange(video, probe);
    probe.frameHandle = video.requestVideoFrameCallback(onFrame);
  };
  probe.frameHandle = video.requestVideoFrameCallback?.(onFrame);
  overlay.textContent = "측정 중…";
  probe.timer = window.setInterval(() => {
    // 수신지연 = 패킷이 도착해 디코드가 끝날 때까지(지터버퍼 포함). 캡처·인코딩·화면 표시 시간은 빠진 값이다.
    const delayMs = state.peers.get(state.selectedScreenPeerId)?.remote.screen?.receiveDelayMs;
    overlay.textContent = `${video.videoWidth}×${video.videoHeight} · ${probe.frames}fps · 변화 ${probe.changed}fps${delayMs ? ` · 수신지연 ${Math.round(delayMs)}ms` : ""}`;
    probe.frames = 0;
    probe.changed = 0;
  }, 1000);
}

// 32x18로 줄여 직전 프레임과 비교한다. 같은 화면 반복(인코더 skip 프레임)은 픽셀이 그대로라 차이가 0이다.
// createImageBitmap 의 resize 는 GPU에서 줄이므로 원본(4K) 전체를 CPU로 읽어 오지 않는다.
function countScreenFrameChange(video, probe) {
  createImageBitmap(video, { resizeWidth: 32, resizeHeight: 18 }).then((bitmap) => {
    probe.ctx ||= Object.assign(document.createElement("canvas"), { width: 32, height: 18 }).getContext("2d", { willReadFrequently: true });
    probe.ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixels = probe.ctx.getImageData(0, 0, 32, 18).data;
    const prev = probe.prev;
    probe.prev = pixels;
    if (!prev) return;
    let diff = 0;
    for (let i = 0; i < pixels.length; i += 1) diff += Math.abs(pixels[i] - prev[i]);
    // ponytail: 픽셀당 평균 차이 2 미만은 인코딩 잡음으로 보고 안 센다 — 커서 이동 같은 아주 작은 변화도 빠진다.
    if (diff > 32 * 18 * 2) probe.changed += 1;
  }).catch(() => {});
}

function getActiveScreenShares() {
  const shares = [];
  if (state.screenPreviewEnabled && state.screenSharing && state.screenTrack?.readyState === "live" && state.screenStream) {
    shares.push({ id: "local", name: getUserName(), stream: state.screenStream, kind: state.screenSource });
  }
  for (const peer of state.peers.values()) {
    const playback = peer.remote.screen;
    if (playback?.track?.readyState !== "live") continue;
    shares.push({ id: peer.id, name: peer.name, stream: playback.sourceStream });
  }
  return shares;
}

function cssEscape(value) {
  if (window.CSS?.escape) return window.CSS.escape(String(value));
  return String(value).replace(/["\\]/g, "\\$&");
}

function updateControls() {
  const inRoom = Boolean(state.currentRoom);
  const wasInCall = document.body.classList.contains("in-call");
  document.body.classList.toggle("in-call", inRoom);
  if (wasInCall !== inRoom) remeasureMemoEditors();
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

// ===== 통화 캡슐 =====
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
  const [v, h] = /^[tb][lcr]$/.test(localStorage.getItem("accordCapsuleAnchor") || "") ? localStorage.getItem("accordCapsuleAnchor") : "bc";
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
  cap.style.setProperty("--cap-x", `${Math.round(x)}px`);
  cap.style.setProperty("--cap-y", `${Math.round(y)}px`);
  const wasTop = document.body.classList.contains("capsule-top");
  document.body.classList.toggle("capsule-top", v === "t");
  if (wasTop !== (v === "t")) remeasureMemoEditors();
  cap.classList.toggle("anchor-right", h === "r");
}
// 캡슐을 끌어 옮기고, 놓으면 가장 가까운 자리(위/아래 × 왼·가운데·오른)로 붙는다.
function startCapsuleDrag(event) {
  const cap = dom.callCapsule;
  if (event.button !== 0 || !cap || !event.target?.closest?.(".call-capsule-grip")) return; // 손잡이(⋮⋮)만 잡힌다
  event.preventDefault();
  const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
  const sx = event.clientX, sy = event.clientY;
  const x0 = cap.offsetLeft, y0 = cap.offsetTop; // left 가 가운데 x(translateX(-50%)는 offset 에 안 잡힘)
  let dragging = false;
  const move = (e) => {
    const dx = (e.clientX - sx) / scale, dy = (e.clientY - sy) / scale;
    if (!dragging) {
      if (Math.hypot(dx, dy) < 5) return; // 살짝 흔들린 클릭은 버튼 누름으로 둔다
      dragging = true;
      cap.classList.add("dragging");
    }
    cap.style.setProperty("--cap-x", `${Math.round(x0 + dx)}px`);
    cap.style.setProperty("--cap-y", `${Math.round(y0 + dy)}px`);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (!dragging) return;
    cap.dataset.dragged = "1";
    setTimeout(() => delete cap.dataset.dragged, 0); // 놓을 때 따라오는 click 한 번만 막는다
    const panel = capsulePanel();
    if (panel) {
      const rel = (cap.offsetLeft - panel.offsetLeft) / panel.offsetWidth;
      const mid = cap.offsetTop + cap.offsetHeight / 2;
      const v = mid < layoutTop(panel) + panel.offsetHeight / 2 ? "t" : "b";
      localStorage.setItem("accordCapsuleAnchor", v + (rel < 1 / 3 ? "l" : rel > 2 / 3 ? "r" : "c"));
    }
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

function updateSystemAudioAvailability() {
  dom.systemInputField.hidden = !isVirtualSystemAudioSupported();
  updateProgramAudioControls();
  if (isDirectSystemAudioSupported() || isVirtualSystemAudioSupported()) return;
  dom.systemAudioToggle.checked = false;
  dom.systemAudioToggle.disabled = true;
  dom.systemAudioToggle.title = "이 환경에서는 컴퓨터 사운드 공유를 지원하지 않습니다.";
}

function updateProgramAudioControls() {
  const supported = isProgramSystemAudioSupported();
  if (dom.programAudioPanel) dom.programAudioPanel.hidden = !(desktop.isDesktop && desktop.platform === "win32");
  if (dom.systemCaptureProgramRadio) dom.systemCaptureProgramRadio.disabled = !supported || state.applyingSettings;
  if (dom.systemCaptureFullRadio) dom.systemCaptureFullRadio.disabled = state.applyingSettings;
  if (dom.programAudioList) {
    dom.programAudioList.toggleAttribute("hidden", state.systemCaptureMode !== "program");
  }
  if (dom.programAudioSearchInput) dom.programAudioSearchInput.hidden = state.systemCaptureMode !== "program";
  if (dom.refreshProgramAudioButton) {
    dom.refreshProgramAudioButton.hidden = state.systemCaptureMode !== "program";
    dom.refreshProgramAudioButton.disabled = !supported || state.applyingSettings;
  }
  if (state.systemCaptureMode === "program" && !supported) {
    state.systemCaptureMode = "full";
    localStorage.setItem("voiceChatSystemCaptureMode", "full");
    restoreSystemCaptureModeSetting();
  }
}

function isProgramSystemAudioSupported() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    typeof desktop.listProgramAudioSources === "function" &&
    typeof desktop.startProgramAudioCapture === "function";
}

function isProgramSystemAudioMode() {
  return isProgramSystemAudioSupported() && state.systemCaptureMode === "program";
}

function readStoredProgramAudioPids() {
  try {
    const values = JSON.parse(localStorage.getItem("voiceChatProgramAudioPids") || "[]");
    if (!Array.isArray(values)) return [];
    return values.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0);
  } catch {
    return [];
  }
}

function readStoredPeerVolumes() {
  try {
    const parsed = JSON.parse(localStorage.getItem("voiceChatPeerVolumes") || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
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

// 방별 알림음 음소거(권한 무관, 방 우클릭 메뉴에서 토글)
function readMutedRooms() {
  try {
    const list = JSON.parse(localStorage.getItem("accordMutedRooms") || "[]");
    return new Set(Array.isArray(list) ? list.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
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

function saveProgramAudioSelection() {
  localStorage.setItem("voiceChatProgramAudioPids", JSON.stringify(getSelectedProgramAudioPids()));
}

function getSelectedProgramAudioPids() {
  return [...state.selectedProgramAudioPids].filter((pid) => Number.isInteger(pid) && pid > 0);
}

function syncProgramAudioSelectionWithSources() {
  if (!state.programAudioSourcesLoaded) return;
  const available = new Set(getVisibleProgramAudioSources().map((item) => Number(item.pid)));
  let changed = false;
  for (const pid of [...state.selectedProgramAudioPids]) {
    if (available.has(pid)) continue;
    state.selectedProgramAudioPids.delete(pid);
    changed = true;
  }
  if (changed) saveProgramAudioSelection();
}

function getVisibleProgramAudioSources() {
  return state.programAudioSources.filter(shouldShowProgramAudioSource);
}

function getSelectedProgramAudioCapturePids() {
  if (!state.programAudioSourcesLoaded) return [];
  syncProgramAudioSelectionWithSources();
  const selected = getSelectedProgramAudioPids();
  const capturePids = new Set();
  for (const pid of selected) {
    capturePids.add(pid);
    const source = state.programAudioSources.find((item) => Number(item.pid) === pid);
    for (const relatedPid of getProgramAudioSourcePids(source)) capturePids.add(relatedPid);
    for (const relatedSource of getRelatedProgramAudioSources(source)) {
      for (const relatedPid of getProgramAudioSourcePids(relatedSource)) capturePids.add(relatedPid);
    }
  }
  return [...capturePids].filter((pid) => Number.isInteger(pid) && pid > 0);
}

function getProgramAudioSourcePids(source) {
  const values = Array.isArray(source?.pids) ? source.pids : [source?.pid];
  return values.map((value) => Number(value)).filter((pid) => Number.isInteger(pid) && pid > 0);
}

function getRelatedProgramAudioSources(source) {
  if (!source) return [];
  const appId = String(source.appId || "").trim().toLowerCase();
  const packageFamily = String(source.packageFamily || "").trim().toLowerCase();
  if (appId || packageFamily) {
    return state.programAudioSources.filter((item) => {
      const itemAppId = String(item.appId || "").trim().toLowerCase();
      const itemPackageFamily = String(item.packageFamily || "").trim().toLowerCase();
      return (appId && itemAppId === appId) || (packageFamily && itemPackageFamily === packageFamily);
    });
  }
  // 같은 이름이라도 설치 위치(경로)가 다르면 다른 프로그램이다(예: 블루아카이브 한섭·일섭). 경로를 알면 경로로 묶는다.
  const path = String(source.path || "").trim().toLowerCase();
  if (path) return state.programAudioSources.filter((item) => String(item.path || "").trim().toLowerCase() === path);
  const key = normalizeProgramAudioName(source.name);
  if (!key) return [];
  return state.programAudioSources.filter((item) => !item.path && normalizeProgramAudioName(item.name) === key);
}

function normalizeProgramAudioName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\.(exe|app)$/i, "")
    .replace(/\b(helper|renderer|service|update|broker|webview|crashpad|agent|daemon|host)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function refreshProgramAudioSources({ silent = false } = {}) {
  if (!isProgramSystemAudioSupported()) {
    renderProgramAudioSources();
    return;
  }

  try {
    if (!silent && dom.programAudioStatus) dom.programAudioStatus.textContent = "프로그램 목록을 새로고침 중입니다.";
    const items = await desktop.listProgramAudioSources();
    state.programAudioSources = Array.isArray(items) ? items : [];
    state.programAudioSourcesLoaded = true;
    renderProgramAudioSources();
  } catch (error) {
    state.programAudioSources = [];
    state.programAudioSourcesLoaded = false;
    const message = error.message || "프로그램별 오디오 목록을 불러오지 못했습니다.";
    recordClientError("program-audio-list-failed", message);
    renderProgramAudioSources(`프로그램별 오디오 목록을 불러오지 못했습니다: ${message}`);
  }
}

function renderProgramAudioSources(error = "") {
  if (!dom.programAudioList || !dom.programAudioStatus) return;
  updateProgramAudioControls();
  dom.programAudioList.innerHTML = "";

  if (!isProgramSystemAudioSupported()) {
    dom.programAudioStatus.textContent = desktop.platform === "win32"
      ? "프로그램별 캡처 helper가 없습니다."
      : "";
    if (dom.programAudioSelectedList) dom.programAudioSelectedList.hidden = true;
    return;
  }

  if (error) {
    dom.programAudioStatus.textContent = error;
    if (dom.programAudioSelectedList) dom.programAudioSelectedList.hidden = true;
    return;
  }

  syncProgramAudioSelectionWithSources();
  const selected = state.programAudioSourcesLoaded ? getSelectedProgramAudioPids() : [];
  dom.programAudioStatus.textContent = state.systemCaptureMode === "program"
    ? `${selected.length}개 프로그램 선택됨`
    : "전체 컴퓨터 소리 공유";
  renderSelectedProgramAudioSummary(selected);

  const query = (dom.programAudioSearchInput?.value || "").trim().toLowerCase();
  const sources = getVisibleProgramAudioSources().filter((item) => {
    if (!query) return true;
    return `${item.name || ""} ${item.title || ""} ${item.path || ""} ${item.appId || ""} ${item.packageFamily || ""} ${item.pid || ""}`.toLowerCase().includes(query);
  });

  if (!sources.length) {
    const empty = document.createElement("div");
    empty.className = "program-audio-empty";
    empty.textContent = query ? "검색 결과가 없습니다." : "표시할 프로그램이 없습니다.";
    dom.programAudioList.append(empty);
    return;
  }

  for (const item of sources) {
    const pid = Number(item.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;

    const label = document.createElement("label");
    label.className = "program-audio-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.programAudioPid = String(pid);
    checkbox.checked = state.selectedProgramAudioPids.has(pid);
    const text = document.createElement("span");
    text.textContent = getProgramAudioSourceText(item, pid);
    label.append(checkbox, text);
    dom.programAudioList.append(label);
  }
}

function renderSelectedProgramAudioSummary(selectedPids) {
  if (!dom.programAudioSelectedList) return;
  dom.programAudioSelectedList.innerHTML = "";
  dom.programAudioSelectedList.hidden = state.systemCaptureMode !== "program";
  if (state.systemCaptureMode !== "program") return;

  const selectedSources = selectedPids
    .map((pid) => state.programAudioSources.find((item) => Number(item.pid) === pid))
    .filter(Boolean);

  if (!selectedSources.length) {
    const chip = document.createElement("span");
    chip.className = "program-audio-chip";
    chip.textContent = "선택 없음";
    dom.programAudioSelectedList.append(chip);
    return;
  }

  for (const item of selectedSources) {
    const chip = document.createElement("span");
    chip.className = "program-audio-chip";
    chip.textContent = item.name || `PID ${item.pid}`;
    chip.title = getProgramAudioSourceText(item, Number(item.pid));
    dom.programAudioSelectedList.append(chip);
  }
}

function getProgramAudioSourceText(item, pid) {
  let name = item.name || `PID ${pid}`;
  // 이름이 같은 프로그램이 둘 이상이면 설치 폴더 이름으로 구분해 보여 준다.
  const folder = String(item.path || "").split(/[\\/]/).slice(-2, -1)[0];
  if (folder && state.programAudioSources.some((other) => other !== item && other.name === item.name && other.path !== item.path)) {
    name = `${name} (${folder})`;
  }
  const title = item.title && item.title !== name ? ` · ${item.title}` : "";
  const stateText = item.state === "active" ? "재생 중" : item.state === "ready" ? "열림" : "대기";
  return `${name}${title} · PID ${pid} · ${stateText}`;
}

function shouldShowProgramAudioSource(item) {
  if (!item || !Number.isInteger(Number(item.pid))) return false;
  if (isOwnProgramAudioSource(item)) return false;
  if (isNoisyProgramAudioName(item.name)) return false;
  return Boolean(item.name || item.title || item.path || item.appId || item.packageFamily);
}

function isOwnProgramAudioSource(item) {
  const text = `${item.name || ""} ${item.path || ""}`.toLowerCase();
  return text.includes("accord") || text.includes("accordprocessloopback") || text.includes("voice chat") || text.includes("voicechatprocessloopback");
}

function isNoisyProgramAudioName(name) {
  const text = String(name || "").toLowerCase();
  return text.includes("update") ||
    text.includes("service") ||
    text.includes("helper") ||
    text.includes("crash") ||
    text.includes("agent") ||
    text.includes("daemon") ||
    text.includes("host");
}

function isDirectSystemAudioSupported() {
  return (desktop.isDesktop && desktop.platform !== "darwin") || isAndroidApp();
}

function isVirtualSystemAudioSupported() {
  return desktop.isDesktop && desktop.platform === "darwin";
}

function isScreenShareSendSupported() {
  if (isAndroidApp()) return true; // 앱이 화면을 캡처해 준다(카메라는 WebView getUserMedia)
  return desktop.isDesktop && !isMobileWeb() && Boolean(navigator.mediaDevices?.getDisplayMedia);
}

function isMobileWeb() {
  if (desktop.isDesktop) return false;
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || "");
}

function selectSafeInputDevice() {
  if (!desktop.isDesktop || desktop.platform !== "darwin") return;

  const selected = dom.inputDeviceSelect.selectedOptions[0];
  if (!selected) return;

  const selectedIsDefault = selected.value === "";
  const selectedIsVirtual = isVirtualAudioDeviceLabel(selected.textContent);
  if (!selectedIsDefault && !selectedIsVirtual) return;

  const safeOption = findSafeInputOption();

  if (safeOption) {
    dom.inputDeviceSelect.value = safeOption.value;
    localStorage.setItem("voiceChatInputDeviceId", safeOption.value);
    setMessage("컴퓨터 소리가 섞일 수 있는 입력 대신 실제 마이크 입력으로 바꿨습니다.");
    return;
  }

  setMessage("현재 입력 장치가 컴퓨터 소리를 포함할 수 있습니다. 실제 마이크 입력을 선택해 주세요.");
}

function selectDefaultSystemInputDevice() {
  if (!isVirtualSystemAudioSupported()) return null;

  const selected = dom.systemInputDeviceSelect.selectedOptions[0];
  if (selected?.value && isVirtualAudioDeviceLabel(selected.textContent)) return selected;

  const saved = localStorage.getItem("voiceChatSystemInputDeviceId") || "";
  const savedOption = [...dom.systemInputDeviceSelect.options].find((option) => {
    return option.value === saved && isVirtualAudioDeviceLabel(option.textContent);
  });
  const option = savedOption || findVirtualInputOption();
  if (!option) return null;

  dom.systemInputDeviceSelect.value = option.value;
  localStorage.setItem("voiceChatSystemInputDeviceId", option.value);
  return option;
}

function findSafeInputOption() {
  const options = [...dom.inputDeviceSelect.options].filter((option) => {
    return option.value && !isVirtualAudioDeviceLabel(option.textContent);
  });
  if (!options.length) return null;

  return options.find((option) => isLikelyMicrophoneLabel(option.textContent)) || options[0];
}

function findVirtualInputOption() {
  return [...dom.systemInputDeviceSelect.options].find((option) => {
    return option.value && isVirtualAudioDeviceLabel(option.textContent);
  }) || null;
}

// 에코 방지를 위해 출력 장치를 임시로 바꿀 때, 사용자의 실제 선택을 기억해뒀다가
// 공유가 끝나면 되돌린다. localStorage(voiceChatOutputDeviceId)는 건드리지 않아
// 사용자가 고른 장치(예: 헤드셋)가 영구히 스피커로 바뀌어버리는 일이 없게 한다.
function beginAutoOutputOverride() {
  if (state.outputOverrideValue !== null) return;
  state.outputOverrideValue = dom.outputDeviceSelect.value || "";
}
function endAutoOutputOverride() {
  if (state.outputOverrideValue === null) return;
  const prev = state.outputOverrideValue;
  state.outputOverrideValue = null;
  if (dom.outputDeviceSelect.value === prev) return;
  if (![...dom.outputDeviceSelect.options].some((option) => option.value === prev)) return;
  dom.outputDeviceSelect.value = prev;
  applyOutputDevice();
}

async function selectSafeOutputDeviceForSystemShare() {
  if (isProgramSystemAudioMode()) return true;
  // Windows 전체 컴퓨터 소리 공유는 출력 장치를 건드리지 않는다(예전엔 헤드셋→스피커로 자동전환해 혼란을
  // 줬음). 에코가 싫으면 프로그램별 소리 공유를 쓰라고 안내만 한다.
  if (isWindowsSystemAudioShareActive()) return true;
  if (!isVirtualSystemAudioSupported()) return true;

  const selected = dom.outputDeviceSelect.selectedOptions[0];
  if (selected?.value && !isVirtualAudioDeviceLabel(selected.textContent)) return true;

  const safeOption = findSafeOutputOption();
  if (safeOption) {
    beginAutoOutputOverride();
    dom.outputDeviceSelect.value = safeOption.value;
    const applied = await applyOutputDevice();
    setMessage(applied
      ? "에코를 막기 위해 앱 출력 장치를 실제 스피커/헤드폰으로 바꿨습니다."
      : "출력 장치를 자동 선택했지만 적용하지 못했습니다. 운영체제 출력 장치를 확인해 주세요.");
    return applied;
  }

  setMessage("컴퓨터 사운드 공유 중에는 앱 출력이 BlackHole/Loopback으로 들어가면 에코가 납니다. 실제 출력 장치를 선택해 주세요.");
  return false;
}

async function selectSafeOutputDeviceForEchoGuard() {
  if (!desktop.isDesktop || desktop.platform !== "darwin") return;
  if (!state.systemSharing && !dom.systemAudioToggle.checked) return;

  const selected = dom.outputDeviceSelect.selectedOptions[0];
  if (selected?.value && !isVirtualAudioDeviceLabel(selected.textContent)) return;

  const safeOption = findSafeOutputOption();
  if (!safeOption) return;

  beginAutoOutputOverride();
  dom.outputDeviceSelect.value = safeOption.value;
  const applied = await applyOutputDevice();
  setMessage(applied
    ? "에코를 줄이기 위해 앱 출력 장치를 실제 출력 장치로 바꿨습니다."
    : "출력 장치를 자동 선택했지만 적용하지 못했습니다. 운영체제 출력 장치를 확인해 주세요.");
}

function findSafeOutputOption() {
  const options = [...dom.outputDeviceSelect.options].filter((option) => {
    return option.value && !isVirtualAudioDeviceLabel(option.textContent);
  });
  if (!options.length) return null;
  return options.find((option) => isLikelyOutputLabel(option.textContent)) || options[0];
}

function isWindowsSystemAudioShareActive() {
  return desktop.isDesktop &&
    desktop.platform === "win32" &&
    (state.systemSharing || dom.systemAudioToggle.checked);
}

function getWindowsSystemShareOutputMessage() {
  return "Windows 헤드셋 출력은 통화 소리가 컴퓨터 사운드 공유에 다시 들어갈 수 있습니다. 프로그램별 소리 공유를 쓰거나 스피커/모니터 같은 별도 출력 장치를 선택해 주세요.";
}

function isVirtualAudioDeviceLabel(label) {
  return /blackhole|soundflower|loopback|aggregate|multi-output|vb-audio|cable|virtual|audio hijack|rogue amoeba|obs|zoom audio|ishowu|background music/i.test(String(label || ""));
}

function isLikelyMicrophoneLabel(label) {
  return /mic|microphone|마이크|내장|internal|airpods|headset|usb|input/i.test(String(label || ""));
}

function isLikelyOutputLabel(label) {
  return /speaker|headphone|headset|airpods|내장|internal|display|usb|output|스피커|헤드폰/i.test(String(label || ""));
}

function warnIfVirtualInputBleeds() {
  if (!desktop.isDesktop || desktop.platform !== "darwin" || state.systemSharing) return;
  const selected = dom.inputDeviceSelect.selectedOptions[0]?.textContent || "";
  if (dom.inputDeviceSelect.value === "" || isVirtualAudioDeviceLabel(selected)) {
    setMessage("선택한 입력 장치에 컴퓨터 소리가 섞일 수 있습니다. 마이크만 쓸 때는 실제 마이크 입력을 선택해 주세요.");
  }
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

function sendSignal(target, data) {
  addClientLog("info", "signal-send", `${getSignalPayloadKind(data)} target=${target}`);
  sendSocket({ type: "signal", target, data });
}

function sendSocket(data) {
  if (state.socket?.readyState === WebSocket.OPEN) state.socket.send(JSON.stringify(data));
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

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("서버 응답을 받지 못했습니다.");
  return response.json();
}

function isLocalHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function setStatus(text, tone) {
  dom.statusText.textContent = text;
  dom.statusBadge.dataset.tone = tone === "good" || tone === "bad" ? tone : "";
}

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

function readSoundPrefs() {
  try {
    const parsed = JSON.parse(localStorage.getItem("accordSoundPrefs") || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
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

function setMessage(text) {
  dom.message.textContent = text || "";
  showToast(text);
}

function showToast(text) {
  const value = String(text || "").trim();
  if (!value) return;
  const stack = document.querySelector("#toastStack");
  if (!stack) return;
  const last = stack.lastElementChild;
  if (last && last.textContent === value) last.remove();
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = value;
  stack.append(toast);
  while (stack.children.length > 3) stack.firstElementChild.remove();
  window.setTimeout(() => {
    toast.classList.add("toast-hide");
    window.setTimeout(() => toast.remove(), 300);
  }, 3800);
}

function getLocalStateText() {
  if (!state.rawMicTrack) return "꺼짐";
  if (state.muted) return "마이크 꺼짐";
  if (isMicSendProtected()) return "에코 보호";
  return state.systemSharing ? "마이크+컴퓨터" : "마이크";
}

function getUserName() {
  return dom.nameInput.value.trim().slice(0, 24) || "Guest";
}

function makeDefaultName() {
  return `User${Math.floor(1000 + Math.random() * 9000)}`;
}

function makeSessionId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().slice(0, 8);
  return Math.random().toString(36).slice(2, 10);
}

function getSignalPayloadKind(data) {
  if (data?.description?.type) return data.description.type;
  if (data?.candidate) return `candidate:${data.candidate.type || ""}:${data.candidate.protocol || ""}`.replace(/:+$/, "");
  if (data?.trackInfo) return `trackInfo:${data.trackInfo.role || ""}`;
  if (data?.mediaStatus) return "mediaStatus";
  if (data?.repairRequest) return `repair:${data.repairRequest.role || ""}:${data.repairRequest.reason || ""}`.replace(/:+$/, "");
  return "unknown";
}

function describeMediaError(error) {
  if (!error) return "오디오 장치를 열지 못했습니다.";
  if (error.name === "NotAllowedError") return "마이크 권한이 거부되었습니다.";
  if (error.name === "NotFoundError") return "사용 가능한 입력 장치를 찾지 못했습니다.";
  if (error.name === "NotReadableError") return "다른 프로그램이 오디오 장치를 사용 중일 수 있습니다.";
  if (error.name === "OverconstrainedError") return "선택한 오디오 장치가 현재 설정을 지원하지 않습니다.";
  return error.message || "오디오 장치를 열지 못했습니다.";
}
