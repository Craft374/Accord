# 파일 분리 계획 (SPLIT_PLAN)

`public/app.js`, `public/styles.css`, `server.js`, `data-store.js`를 여러 파일로 나누는 작업의 단계 문서입니다.
**한 세션 = 한 단계**입니다. 이 문서를 받은 세션은 아래 "세션 진행 순서"대로만 움직입니다.

## 1. 세션 진행 순서

1. **현황 확인**: 2장 체크리스트에서 `[ ]`인 첫 단계를 찾습니다. `[~]`(테스트 대기)가 있으면 새 단계를 시작하지 말고, 사용자에게 그 단계의 테스트 결과를 먼저 묻습니다.
2. **사전 점검** (하나라도 걸리면 멈추고 사용자에게 알립니다):
   - `git status --short`에서 이번 단계가 건드릴 파일에 커밋 안 된 변경이 없어야 합니다.
   - `npm run check`가 통과해야 합니다.
3. **분리**: 3장 "공통 방법"과 해당 단계 설명대로 옮깁니다.
4. **게이트**: `npm run check` 통과 + `node scripts/check-split.js --moved <묶음>` 통과.
5. **서버 열기**: `lsof -iTCP:25565 -sTCP:LISTEN`으로 확인합니다.
   - 아무것도 없으면 `npm run server`를 백그라운드로 띄웁니다(`http://localhost:25565`).
   - 이미 떠 있는데 이 세션이 띄운 게 아니면 건드리지 말고 사용자에게 알립니다(맥 서버 앱이면 꺼 달라고 요청).
   - 서버 쪽 단계(C, D)는 반드시 새로 띄운 서버여야 합니다.
6. **보고**: 무엇을 어느 파일로 옮겼는지, 그 단계의 "확인할 곳" 목록, 접속 주소를 알려 주고 체크리스트를 `[~]`로 바꿉니다. 여기서 멈춥니다.
7. **사용자가 "문제없음"이라고 하면**: 체크리스트를 `[x]`로 바꾸고, 그 단계 파일과 이 문서만 커밋합니다. 이 세션이 띄운 서버를 끕니다.
8. **사용자가 문제를 알리면**: 원인이 로드 순서·빠진 태그·빠진 require면 그 자리에서 고칩니다. 그 밖이면 원인을 설명하고 되돌릴지 사용자에게 묻습니다(`git restore`·`git checkout --`는 사용자가 명시할 때만).

### 이 작업에서만 적용하는 규칙 (2026-12-13 사용자 결정, CLAUDE.md·메모리보다 우선)

- **서버**: 저장소에서 `npm run server`로 엽니다. 맥 서버 앱 재빌드(`build:server-mac`)는 하지 않습니다.
- **커밋까지만**: push, GCP 배포는 하지 않습니다. 사용자가 따로 말할 때만 합니다.
- **버전**: `VERSION`, `CLIENT_VERSION`, `package.json`을 올리지 않습니다.
- **앱 테스트는 사용자가 합니다**: 세션은 서버만 띄우고 브라우저·앱을 열지 않습니다.
- **커밋 메시지**: 짧은 한글, `edit:` 접두사, `Co-Authored-By` 없음. 예: `edit: app.js에서 화이트보드 분리`.
- **ponytail 리뷰**: 순수 이동 단계는 게이트 통과로 갈음하고, 새로 쓴 줄(스크립트, require 머리말, `init()` 수정)만 리뷰합니다.

### 하지 않는 것

- 옮기는 코드의 본문 수정, 이름 변경, 포맷 정리, 주석 손질, 눈에 띈 버그 수정. 예외는 6장에 명시한 `__dirname` 5줄, `data-store.js`의 `init()` 나누기, D4의 `removeUserRecord` 한 곳뿐입니다. 발견한 것은 7장 "발견한 것"에 한 줄로 적기만 합니다.
- ES 모듈(`import`/`export`), 번들러, IIFE 감싸기, `"use strict"` 추가(지금 네 파일 모두 비엄격 모드입니다).
- 한 세션에서 두 단계 이상 진행.

## 2. 진행 현황

표기: `[ ]` 안 함 · `[~]` 분리 끝, 사용자 테스트 대기 · `[x]` 테스트 통과·커밋됨

**A. 클라이언트 `public/app.js` → `public/app/*.js`**
- [x] A0 배선(검사 스크립트, `start.js`, `init()` 호출 이동) — 코드 이동 없음
- [x] A1 `whiteboard.js`
- [x] A2 `log.js`, `dm.js`
- [x] A3 `draw.js`
- [x] A4 `markdown.js`, `emoji.js`, `image-tools.js`
- [x] A5 `memo.js`, `memo-fonts.js`
- [x] A6 `chat.js`
- [x] A7 `ai.js`
- [x] A8 `perms.js`, `account.js`
- [x] A9 `channels.js`, `rooms.js`, `quick-switch.js`
- [x] A10 `layout.js`, `sounds.js`, `diagnostics.js`
- [x] A11 `android.js`, `system-audio.js`
- [x] A12 `screen-share.js`, `screen-view.js`
- [x] A13 `webrtc.js`, `playback.js`
- [x] A14 `call-media.js`, `call-devices.js`, `audio-settings.js`
- [x] A15 `call-health.js`, `call-stats.js`, `call-ui.js`
- [x] A16 클라이언트 마무리(남은 것 쓸어 담기, 낡은 배너 정리, CLAUDE.md)

**B. `public/styles.css` → `public/css/*.css`**
- [x] B1 조각 02~10
- [x] B2 조각 11~17 (B1만 자르면 styles.css에 남은 4807줄~ 규칙이 02~10보다 앞에 로드돼 캐스케이드가 바뀌므로 B1과 한 번에 잘랐습니다)

**C. `server.js` → `server/*.js`**
- [x] C0 서버 배선(모듈 검사, 서버 스모크, 패키징 목록) — 코드 이동 없음
- [x] C1 `env.js`, `state.js`, `net-util.js` (state.js 는 값이라 `module.exports` 를 맨 아래에 둡니다 — 맨 위면 TDZ)
- [x] C2 `stats.js`, `clients.js`
- [x] C3 `log.js`, `dm.js`, `chat.js`
- [x] C4 `memo.js`, `draw.js`, `table.js`
- [x] C5 `ai.js`
- [x] C6 `channel.js`, `auth.js` (+ `server.js`의 임시 `module.exports` 제거)

**D. `data-store.js` → `store/*.js`**
- [x] D1 `base.js`
- [x] D2 `rooms-data.js`, `dm.js` (값 `TABLE_MAX_ITEMS`·`TABLE_NOTE_TEXT_MAX` 는 data-store 가 내보내므로 `base.js` 로 내렸습니다)
- [x] D3 `ai.js`, `raster.js` (값 `AI_FILES_MAX`·`AI_AUTO_IMAGE_MODEL` 은 `base.js` 로 내렸습니다)
- [x] D4 `channels.js`, `users.js` (선택지 ①: `deleteUser`의 계정 레코드 삭제 두 줄을 `users.js`의 `removeUserRecord`로 뺐습니다. 6.4 참고)

**Z. 끝**
- [ ] Z 문서 정리(CLAUDE.md 구조 설명, 이 문서 삭제 여부 사용자에게 확인)

## 3. 공통 방법

### 3.1 지도 뽑기 (줄 번호는 매번 새로 구합니다)

이 문서의 `≈줄`은 2026-12-13 기준 참고값이고, 한 번 옮기면 전부 틀어집니다. **경계는 항상 선언 이름으로 찾습니다.**

```bash
# 파일의 최상위 선언 지도 (줄:함수, 줄=상수, ## 배너)
awk '/^\/\/ =====/{printf "\n## %d %s\n",NR,$0;next}
/^(async )?function /{s=$0;sub(/^(async )?function /,"",s);sub(/\(.*/,"",s);printf "%d:%s ",NR,s;next}
/^(const|let|var) /{s=$0;sub(/^(const|let|var) /,"",s);sub(/[ =;].*/,"",s);printf "%d=%s ",NR,s}' public/app.js
```

범위 표기 `A → B`의 뜻: 선언 `A`(위에 붙은 주석 포함)부터 선언 `B`의 끝까지. `B`의 끝은 "B 다음 최상위 선언에 딸린 주석이 시작하기 바로 앞 줄"입니다. 경계마다 `sed -n '시작-6,시작+1p'`로 주석이 어디서 시작하는지 눈으로 확인합니다.

### 3.2 옮기기 (코드를 모델이 읽거나 다시 쓰지 않습니다)

```bash
# 1) 목적 파일에 위에서 아래 순서로 붙인다 (범위가 여럿이면 원래 순서대로)
sed -n 'A,Bp' public/app.js >> public/app/whiteboard.js
# 2) 원본에서는 아래 범위부터 지운다 (위쪽 줄 번호가 안 밀리게)
sed -i '' 'A,Bd' public/app.js
```

- `Edit`/`Write`로 코드를 옮기지 않습니다. 줄이 바뀌거나 빠질 수 있고 컨텍스트를 씁니다.
- 새 파일 첫 줄에는 `// ===== 이름 =====` 배너 한 줄을 둡니다(기존 배너가 맞으면 그대로 옮기고, 없으면 새로 씁니다).
- 낡은 배너(내용과 안 맞는 것)는 따라 옮기지 않습니다. A16에서 지웁니다.

### 3.3 게이트

| 게이트 | 명령 | 잡는 것 |
|---|---|---|
| 기존 검사 | `npm run check` | 문법, 기능 배선 문자열 150여 개, 그리고 A0에서 붙는 아래 두 검사 |
| 로드 순서 | `npm run check` 안의 `check-split.js` | 태그 누락, 중복 선언, 뒤 파일의 상수를 로드 중에 읽는 것, `init()` 동기 구간의 오류 |
| 서버 모듈 | `npm run check` 안의 `check-split.js` (C0부터) | 빠뜨린 require, 내보내지 않은 이름, 순환 require에서 값 가져오기 |
| 줄 보존 | `node scripts/check-split.js --moved app\|css\|server\|store` | 옮기다 사라지거나 바뀐 줄(`HEAD`와 비교) |

줄 보존 게이트의 규칙:
- 비교 대상은 `HEAD`의 그 묶음 전체(루트 파일 + 이미 나뉜 조각 전부)와 지금 작업 트리의 그 묶음 전체입니다. 같은 줄이 여러 번 나오면 개수까지 맞아야 합니다.
- 사라진 줄이 하나라도 있으면 실패입니다. `// =====` 배너 줄, 빈 줄, `__dirname`이 든 줄(6.1의 허용된 수정)은 비교에서 뺍니다.
- 늘어난 줄은 출력만 합니다. A·B 단계는 0줄이어야 하고(A0 제외), C·D 단계는 `require` 머리말·`module.exports` 줄뿐이어야 합니다.
- `css`는 조각을 `<link>` 순서대로 이어 붙인 결과가 `HEAD`의 것과 바이트 단위로 같아야 합니다.

## 4. A — 클라이언트

### 4.1 구조

- 일반 `<script>` 태그 여러 개입니다. 최상위 `function`/`const`/`let`/`var`는 태그끼리 공유되므로 코드는 수정 없이 옮겨집니다.
- 로드 순서: `ot-text.js` → `memo-editor.bundle.js` → `app.js`(핵심) → `app/*.js`(기능) → `app/start.js`(맨 끝, `init()` 호출만).
- `CLIENT_VERSION`은 `public/app.js`에 그대로 둡니다. `server-app/main.js`와 `build-info.js`가 그 파일에서 읽습니다.
- 함수는 호출 시점에만 찾으므로 파일 순서와 무관합니다. 순서가 문제 되는 건 **최상위 초기값이 다른 파일의 것을 로드 중에 쓰는 경우**뿐이고, 로드 순서 게이트가 잡습니다.
- **로드 중에 불리는 함수는 `app.js`에 남깁니다.** 2026-12-13에 최종 배치를 시뮬레이션해 찾은 것은 아래 5개입니다. 범위 안에 있어도 옮기지 않습니다(그 함수 앞뒤로 범위를 둘로 나눠 옮깁니다).
  - `readStoredProgramAudioPids`, `readStoredPeerVolumes`, `readSoundPrefs`, `readMutedRooms` — `state` 초기값이 부릅니다.
  - `formatDuration` — `ROOM_STATS_COLUMNS` 초기값이 씁니다.
- 게이트가 새로 `X is not defined`를 내면 같은 방법으로 그 함수를 `app.js`에 남깁니다. 값(`const`)을 읽다가 걸린 경우에만 `index.html`의 태그 순서를 바꿉니다. 어느 쪽이든 코드는 고치지 않습니다.
- 서버는 `public/` 아래를 통째로 `no-store`로 내려주고 서버 앱 빌드도 `public/**/*`를 담으므로 서버·패키징 수정은 없습니다.

### 4.2 A0 배선 (코드 이동 없음)

1. `public/app/start.js`를 만들고 `app.js`의 `init().catch((error) => { … });` 5줄(≈689)을 그대로 옮깁니다.
2. `public/index.html`의 `<script src="app.js"></script>` 다음 줄에 `<script src="app/start.js"></script>`를 넣습니다.
3. `scripts/check-split.js`를 새로 만듭니다(8장 골격 참고).
   - `index.html`에서 스크립트 태그 순서를 읽습니다. `public/app/*.js`가 전부 태그에 있고 `app/start.js`가 마지막인지 확인합니다.
   - 가짜 브라우저(`vm` + Proxy)에 `start.js`를 뺀 클라이언트 파일을 순서대로 올리고 `init()`을 직접 부릅니다. 예외나 50ms 안의 reject가 있으면 실패입니다.
   - `--moved <묶음>` 모드: 3.3의 줄 보존 비교.
   - 만든 뒤 일부러 고장 내서 잡는지 확인합니다: 태그 하나 빼기, 함수 이름 하나 바꾸기, 앞 파일 끝에 `const __x = TABLE_THEME_KEY;` 넣기. 셋 다 실패해야 합니다.
4. `package.json`: `"check": "node scripts/check-v2.js && node scripts/check-split.js"`.
5. `scripts/check-v2.js`:
   - `const app = …`을 `public/app.js` + `public/app/*.js`를 이어 붙인 문자열로 바꿉니다(검사 150여 개는 그대로).
   - `syntaxTargets`에 `public/app/*.js`와 `scripts/check-split.js`를 넣습니다.
6. `scripts/test-memo-live.js`의 `appSource`도 같은 방식으로 이어 붙입니다.
7. `CLAUDE.md`의 "`app.js` 초기화 순서" 절을 새 규칙으로 바꿉니다: `init()`은 맨 끝 `start.js`에서 불린다, 새 파일의 최상위 코드는 앞에 로드된 파일의 것만 읽는다, 어기면 `npm run check`가 잡는다.

**동작이 달라지는 한 가지**: 지금은 `init()`이 파일 중간에서 불려 그 아래 `const`/`let`이 초기화 전이었습니다. 옮긴 뒤에는 전부 초기화된 상태에서 `init()`이 돕니다(TDZ 함정이 사라짐). `window.AccordMemoRender` 대입과 안드로이드 `message` 리스너 등록도 `init()`보다 먼저 일어나게 됩니다.

**확인할 곳**: 강제 새로고침 후 자동 로그인, 로그아웃 후 로그인, 채널·방 목록, 방 종류별로 한 번씩 열기(채팅·메모·그림판·화이트보드·로그·AI·DM), 통화 입장·마이크·화면 공유, 메모 라이브 모드의 표와 코드 강조.

### 4.3 파일 배정표

`app.js`에 남는 것(핵심, 약 1,700줄): `desktop → dom`(≈1–685), `init → scheduleReconnect`(≈695–1209), `handleSocketMessage`, `sendSignal`, `sendSocket`, `fetchJson`, `isLocalHost`, `setStatus`, `setMessage → describeMediaError`(파일 끝), 그리고 4.1의 로드 중 함수 5개.

| 단계 | 파일 | 옮길 범위 (`시작 선언 → 끝 선언`, ≈줄) |
|---|---|---|
| A1 | `whiteboard.js` | `TABLE_ZOOM_MIN → bindTableEvents` (14662–15967) |
| A2 | `log.js` | `LOG_MAX_ENTRIES → logIsNearNewest` (15968–16365) |
| A2 | `dm.js` | `bindDmEvents → dmFindByCode` (13227–13276) · `DM_GROUP_GAP → autoResizeDmInput` (16366–16641) |
| A3 | `draw.js` | `DRAW_MIN_POINT_DIST → verifyActiveDraw` (14585–14661) · `drawStatusTimer → onDrawKeyUp` (16642–18212) |
| A4 | `markdown.js` | `HL_CFG → highlightCode` (12143–12254) · `escapeHtmlText → inlineMarkdown` + 바로 뒤 `window.AccordMemoRender = {…}` (18213–18651) |
| A4 | `emoji.js` | `UNICODE_EMOJIS → deleteEmoji` (12932–13170) |
| A4 | `image-tools.js` | `cropState → renderCrop` (1900–2014) · `imageViewerEl → openImageViewer` (11917–12142) |
| A5 | `memo-fonts.js` | `MEMO_FONTS → populateMemoFonts` (13319–13542) · `syncMemoFontUi → deleteFont` (13917–14208) |
| A5 | `memo.js` | `var memoPanes`, `var activeMemoPane` (686–687) · `scheduleMemoSide → renderMemoSide` (8161–8225) · `MEMO_CURSOR_COLORS → bindMemoEvents`에서 위 `memo-fonts.js` 범위를 뺀 나머지 (13306–14584) |
| A6 | `chat.js` | `CHAT_UPLOAD_MAX → verifyActiveChat` (10402–10492) · `handleIncomingChat → imageBlobToPng` (11268–11916) · `renderChatText → applyCroppedAttachment` (12255–12931) · `bindChatEvents` (13171) · `bindChatDragDrop` (13277) |
| A7 | `ai.js` | `aiDraftTimer → toggleAiAside` (10493–11267) |
| A8 | `perms.js` | `currentChannel → enforceCurrentRoomMediaPerms` (7665–7844) · `escapeHtml → onPermsModalChange` (8922–9594) |
| A8 | `account.js` | `bindAuthEvents → formatTimestamp` (1210–1899) · `profileCard → positionProfileCard` (8759–8921) |
| A9 | `channels.js` | `reconcileCurrentChannel → renderRooms` (7845–7986) · `readRecentMemos → renderHome` (8252–8355) · `renderMemberList → makeBadge` (8660–8758) · `bindChannelEvents → openRoom` (10019–10401) · `openChannelModal → setChannelModalMessage` (18652–18688) · `openChannelMenu → setChannelMenuMessage` (18891–18933) |
| A9 | `rooms.js` | `applyRoomFilter → buildRoomItem` (8356–8659) · `roomGroupModalEl → bindRoomDragEvents` (9595–10018) · `openRoomModal → makeStatsCell` (18689–18890) |
| A9 | `quick-switch.js` | `bindQuickSwitchEvents → hideRoomPeek` (7987–8160) |
| A10 | `layout.js` | `toggleSettingsModal → handleGlobalHotkeys` (5582–5866) |
| A10 | `sounds.js` | `UI_SOUND_FILES → playUiSoundBuffer` (20700–20838) |
| A10 | `diagnostics.js` | `bindClientDiagnostics → openMinimalScreenTest` (2015–2051) · `copyDiagnostics → logClientEvent` (20402–20684) |
| A11 | `android.js` | `androidControlPort → createAndroidFrameTrack` + 사이의 `window.addEventListener("message", …)` (3258–3519) |
| A11 | `system-audio.js` | `toggleSystemAudioShare → restartSystemAudio` (2794–3257) · `updateSystemAudioAvailability → readStoredProgramAudioPids` (19876–19925) · `saveProgramAudioSelection → warnIfVirtualInputBleeds` (19986–20369) |
| A12 | `screen-share.js` | `toggleScreenShare → formatCompactJson` (3520–4383) |
| A12 | `screen-view.js` | `enterScreenFullscreen → cssEscape` (19252–19639) |
| A13 | `webrtc.js` | `createPeer → updateCallStatus` (4384–5099) |
| A13 | `playback.js` | `setupRemotePlayback → makePlaybackPipeline` (5100–5267) · `applyRemoteVolumes → shouldMutePlaybackForEchoGuard` (7602–7664) |
| A14 | `call-media.js` | `joinRoom → rebuildLocalStream` (2429–2793) · `toggleMute → scheduleMicRestart` (5867–6096) |
| A14 | `call-devices.js` | `refreshDevices → stopMeters` (6097–6399) |
| A14 | `audio-settings.js` | `tuneSender → wait` (5268–5581) · `updateSetupStatus → getNoiseGateSettings` (7433–7601) |
| A15 | `call-health.js` | `startStatsTimer → repairLocalTrackForPeer` (6400–6823) |
| A15 | `call-stats.js` | `updateStats → getSelectedProgramAudioLabel` (6824–7432) · `resetStatsView` (20370) |
| A15 | `call-ui.js` | `showCallRing` (8227) · `renderCurrentRoom → updateParticipantMeters` (18934–19251) · `updateControls → toggleDeafen` (19640–19875) · `readStoredPeerVolumes → toggleRoomMute` (19926–19985) |

- 한 단계에 범위가 여럿이면 3.2대로 "붙이기는 위→아래, 지우기는 아래→위"로 합니다.
- 범위 안에 표에 없는 선언이 끼어 있으면(그사이 기능이 추가된 경우) 같이 옮깁니다. 범위의 시작·끝 선언이 사라졌으면 지도에서 이웃 선언으로 경계를 잡고 보고에 적습니다.
- 새 태그는 `index.html`에서 `app/start.js` 바로 앞에, 이 표의 순서대로 넣습니다.

### 4.4 단계별 "확인할 곳"

모든 단계 공통: 강제 새로고침 후 로그인이 되고 콘솔에 빨간 오류가 없는지.

| 단계 | 확인할 곳 |
|---|---|
| A1 | 화이트보드 열기, 메모지 추가·편집·색, 화살표 연결, 파일·PDF 카드, 확대·이동, 테마 전환 |
| A2 | 로그 방 열기·필터·검색 / DM 목록, 코드로 상대 찾기, 메시지 주고받기, 안 읽음 표시 |
| A3 | 그림판 열기, 펜·지우개·채우기·이동, 레이어 추가·병합·삭제, 실행 취소, 이미지 붙여넣기, PNG 저장, 두 창에서 동시 그리기 |
| A4 | 채팅·메모의 마크다운과 코드 강조, 메모 표, 이모지 피커·커스텀 이모지 추가, 이미지 크게 보기·크롭, 프로필 사진 크롭 |
| A5 | 메모 열기·분할·탭 전환, 두 창 동시 편집과 커서, 보기 모드 4종, 글꼴·굵기·크기, 공유 글꼴 올리기·삭제, 체크박스·접기, 목차 옆 칸 |
| A6 | 채팅 보내기·수정·삭제, 멘션, 파일·이미지 첨부와 드래그 드롭, 검색, 서랍, 우클릭 메뉴, 입력 중 표시 |
| A7 | AI방 열기, 질문·응답, 세션 전환, 파일·메모리, `@` 참조 메뉴, 설정 |
| A8 | 역할·권한 모달 전 탭, 권한 미리보기, 읽기 전용 방 / 프로필 수정, 비밀번호 변경, 관리자 창, 프로필 카드 |
| A9 | 채널 전환·생성·참가, 채널 홈, 멤버 목록, 방 만들기·이름 변경·통계, 방 그룹 접기와 드래그 이동, ⌘K 빠른 이동·메모 찾기 |
| A10 | 사이드바 폭 조절·접기, 설정 창 탭, 집중모드와 단축키, 알림 소리 설정, 진단 복사·클라 로그 |
| A11 | (데스크톱) 시스템·프로그램 소리 공유 켜고 끄기, 프로그램 목록 / (안드로이드 앱이 있으면) 통화·휴대폰 사운드 |
| A12 | 화면 공유 시작·중지·대상 변경, 카메라 공유, 받는 쪽 전체화면·맞춤·PIP·높이 조절, 통계 오버레이 |
| A13 | 두 기기로 통화 연결, 중간 입장·퇴장, 네트워크 끊었다 재연결, 상대 음량 조절 |
| A14 | 마이크 켜고 끄기, 입력·출력 장치 변경, 마이크 감도·노이즈 게이트, 소리 테스트, 음량 미터 |
| A15 | 통화 화면 참가자 카드·미터, 통화 캡슐 이동, 통화로 부르기, 헤드셋 끄기, 방 음소거, 통화 품질·통계 표시 |
| A16 | 전체를 한 바퀴 |

### 4.5 A16 마무리

- 지도를 뽑아 `app.js`에 4.3의 "남는 것" 외 선언이 있으면 맞는 파일로 옮깁니다.
- `app.js`와 조각에 남은 낡은 배너를 지우고, 각 파일 첫 줄 배너만 남깁니다.
- `CLAUDE.md`의 Architecture 절을 새 파일 구성으로 고칩니다(파일 이름과 한 줄 설명 목록).

## 5. B — `styles.css`

- **순서를 바꾸지 않습니다.** 원래 줄 순서 그대로 연속 구간으로만 자르고, `<link>`를 같은 순서로 답니다. 기능별로 다시 묶으면 캐스케이드가 바뀝니다(끝의 터치 보강·시안 구획은 앞 규칙을 일부러 덮어씁니다).
- 자르는 줄은 중괄호 깊이가 0인 곳이어야 합니다(`@media` 안에서 자르지 않습니다).
- 첫 조각(1–592)은 `public/styles.css`에 그대로 남깁니다. 8줄에 `url("./fonts/…")` 상대 경로가 있어서 옮기면 깨집니다.
- 나머지는 `public/css/NN-이름.css`. 번호 순서가 곧 `<link>` 순서입니다.
- B1에서 `check-v2.js`의 `css` 문자열을 이어 붙인 것으로 바꾸고, `check-split.js`에 "`public/css/*.css`가 전부 `<link>`에 있고 번호 순서와 같다"를 넣습니다.

| 단계 | 파일 | 구간 (시작 제목, ≈줄) |
|---|---|---|
| — | `styles.css`(남김) | 처음 ~ `채팅방` 제목 앞 (1–592) |
| B1 | `css/02-chat.css` | `채팅방` (593–1161) |
| B1 | `css/03-memo.css` | `공동 메모장` (1162–1706) |
| B1 | `css/04-whiteboard.css` | `화이트보드` (1707–2104) |
| B1 | `css/05-draw.css` | 첫 `.draw` 규칙에 딸린 주석부터 (2105–2559) |
| B1 | `css/06-markdown.css` | `마크다운 렌더 결과` (2560–2790) |
| B1 | `css/07-log.css` | `전역 로그` (2791–3075) |
| B1 | `css/08-dm.css` | `다이렉트 메시지(DM)` (3076–3438) |
| B1 | `css/09-call.css` | `사이드 패널: 방 만들기/목록` (3439–4345) |
| B1 | `css/10-settings.css` | `설정 모달` (4346–4806) |
| B2 | `css/11-account.css` | `계정 · 인증 · 관리자 UI` (4807–5385) |
| B2 | `css/12-channels.css` | `채널 레일 · 채널 패널 · 멤버 리스트` (5386–5976) |
| B2 | `css/13-perms.css` | `역할 · 권한 시스템` (5977–6315) |
| B2 | `css/14-chat-extra.css` | `채팅 이미지: 래퍼 + ⋯ 버튼` (6316–7084) |
| B2 | `css/15-ai.css` | `AI방` (7085–7329) |
| B2 | `css/16-touch.css` | `터치 전용 기기` (7330–7729) |
| B2 | `css/17-redesign.css` | `통화 캡슐` ~ 끝 (7730–8218) |

**확인할 곳**: B1은 채팅·메모·화이트보드·그림판·로그·DM·통화·설정 화면의 모양, B2는 로그인 화면·채널 목록·권한 모달·이모지 피커·AI방·좁은 화면(모바일 폭)·통화 캡슐. 밝은/어두운 테마 둘 다 봅니다.

## 6. C·D — 서버

클라이언트와 달리 **기계적 이동이 아닙니다.** Node 모듈은 전역을 공유하지 않아서 파일마다 `require` 머리말과 `module.exports`가 붙습니다. 본문은 그대로 둡니다.

### 6.1 모듈 규칙

```js
// server/memo.js
module.exports = { getMemoDoc, leaveMemo, handleMemoMessage /* 이 파일의 최상위 함수 전부 */ };
const store = require("../data-store.js");
const { clients, memoDocs, MEMO_MAX_OPEN } = require("./state");   // 값은 state.js·env.js에서만
const { send, broadcastPresence } = require("./clients");           // 함수는 어느 파일에서든
// … 본문 그대로 …
```

- **`module.exports`는 파일 맨 위에 둡니다.** 함수 선언은 끌어올려지므로 맨 위에서 내보낼 수 있고, 그래야 순환 `require` 도중에도 상대가 함수를 볼 수 있습니다.
- **값(`const`)을 다른 파일에서 가져올 때는 `state.js`·`env.js`에서만 가져옵니다.** 이 둘은 다른 `server/` 파일을 `require`하지 않는 맨 아래층입니다. 여러 파일이 쓰는 값은 `state.js`로 옮깁니다.
- **`let`은 파일 밖으로 내보내지 않습니다.** 구조분해로 받은 쪽은 재대입을 못 봅니다.
- `fs`, `path`, `crypto`, `store`, `ot` 같은 `require`는 쓰는 파일마다 직접 답니다.
- 최상위 실행문(`server.listen`, `server.on`, `setInterval`, `process.on`)과 `VERSION`·`BUILD_COMMIT` 줄은 `server.js`에 남깁니다. `server-app/main.js`와 `check-v2.js`가 `server.js`에서 `VERSION`을 읽습니다.
- 부팅 순서를 유지합니다: `data-store` require → `loadServerEnvFiles()` → `store.init()` → `seedAdminAccount()` → (환경 변수를 읽는 상수 평가) → `listen`. `state.js`의 상수는 `process.env`를 읽으므로, `server.js`는 `loadServerEnvFiles()`를 부르기 전에 `server/env.js` 말고는 `server/` 아래 어떤 파일도 `require`하지 않습니다(검사에 넣습니다. 스모크는 `server.env`를 읽지 않아서 이 순서가 틀려도 못 잡습니다).
- **`__dirname`은 하위 폴더로 가면 뜻이 바뀝니다.** 아래 5줄은 옮기면서 `__dirname` 뒤에 `".."`를 넣습니다. 이 계획에서 허용하는 본문 수정입니다.
  - `server/state.js`: `PUBLIC_DIR`, `CERT_FILE`, `KEY_FILE` — `path.join(__dirname, "..", …)`.
  - `server/env.js`: `loadServerEnvFiles` 안의 `path.join(__dirname, "..", fileName)`.
  - `store/base.js`: `DATA_DIR` — `path.join(__dirname, "..", "server-data")`. **이걸 빠뜨리면 서버가 빈 `store/server-data/`로 떠서 데이터가 다 사라진 것처럼 보입니다.**
  - `server.js`의 `buildInfo.readGitCommit(__dirname)`은 루트에 남으므로 그대로입니다.
  - 검사에 넣습니다: `server/`·`store/` 아래에서 `__dirname` 바로 뒤가 `, ".."`가 아니면 실패.
- **옮기는 중간에는 조각이 아직 `server.js`에 남은 함수를 부릅니다.** 그동안 `server.js`는 첫 문장으로 `module.exports = { 아직 남아 있는 함수들 }`을 두고, 조각은 `require("../server.js")`로 가져옵니다. 단계마다 줄어들고 C6에서 없앱니다. `data-store.js`는 이 방식을 쓰지 않습니다(6.4의 순서로 피합니다).

### 6.2 C0 서버 배선 (코드 이동 없음)

1. `check-split.js`에 서버 모듈 검사를 넣습니다. 대상은 `server.js`, `server/*.js`, `data-store.js`, `store/*.js`.
   - TypeScript 진단(코드 2304·2552)으로 파일마다 "선언 안 된 이름"을 뽑습니다. Node 전역(`process`, `console`, `Buffer`, `URL`, `fetch`, `setTimeout` 등)을 뺀 나머지가 있으면 실패입니다. `typescript`는 `electron-builder` 경유로 이미 설치돼 있습니다. `require("typescript")`가 실패하면 경고를 찍고 이 검사만 건너뜁니다.
   - `const { a, b } = require("./x")`의 이름이 `x`의 `module.exports`에 있는지 확인합니다.
   - `state.js`·`env.js`가 아닌 파일에서 함수가 아닌 이름을 가져오면 실패입니다.
   - `--imports <파일>` 모드: 그 파일에 필요한 `require` 머리말을 출력합니다(이름을 선언한 파일별로 묶어서).
2. `scripts/smoke-server.js`를 만들고 `check-split.js`에서 부릅니다.
   - 임시 폴더를 `ACCORD_DATA_DIR`로, 빈 포트를 `PORT`로 주고 `node server.js`를 자식 프로세스로 띄웁니다(`server.lock`이 데이터 폴더별이라 열려 있는 서버와 충돌하지 않습니다).
   - `/version` 응답과 `GET /`가 `index.html`을 주는지 확인하고(`PUBLIC_DIR` 경로), Node 내장 `WebSocket`으로 가입 → 로그인 → 채널 생성 → 방 종류별 생성·열기 → 채팅 1건 → 메모 op 1건 → DM 1건을 보냅니다.
   - 각 응답의 `type`이 기대와 같고 서버 출력에 예외 로그가 없어야 합니다(`uncaughtException` 핸들러가 예외를 삼키므로 출력을 봐야 합니다).
   - 만든 뒤 `server.js`의 함수 이름 하나를 일부러 바꿔 실패하는지 확인합니다.
3. `store/*.js`가 `../data-store.js`를 `require`하면 실패하게 합니다. C6 뒤에는 `server/*.js`가 `../server.js`를 `require`해도 실패하게 합니다.
4. `server-app/electron-builder.json`의 `files`에 `"server/**/*"`, `"store/**/*"`를 추가합니다. 빠뜨리면 `npm run server`와 검사는 통과하는데 패키징된 서버 앱만 죽습니다. `check-split.js`에 "폴더가 있으면 목록에도 있다"를 넣습니다.
5. `check-v2.js`의 `server`·`dataStore` 문자열을 조각을 이어 붙인 것으로 바꾸고 `syntaxTargets`에 새 폴더를 넣습니다.
6. 저장소 전체에서 `server.js`·`data-store.js`를 이름으로 나열한 곳이 더 없는지 `grep`으로 확인합니다(2026-12-13 기준으로는 위 두 곳뿐).

**확인할 곳**: 로그인만.

### 6.3 `server.js` 배정표

| 단계 | 파일 | 옮길 범위 (≈줄) |
|---|---|---|
| C1 | `server/env.js` | `loadServerEnvFiles`, `unquoteEnvValue`, `cleanHost`, `cleanPublicUrl` (4532–4553, 4629–4639). `state.js`가 로드 중에 부르는 함수는 이 넷뿐인지 `--imports server/state.js`로 확인하고, 더 있으면 같이 옮깁니다 |
| C1 | `server/state.js` | `PORT → rooms` (28–85) + 여러 파일이 쓰는 값(각 구획에 흩어져 있는 선언 한 줄씩): `statsCache`, `memoDocs`, `drawDocs`, `tableDocs`, `memoRev`, `aiModelCache`, `aiDrafts`, `TABLE_NOTE_OT_MAX_CHARS` |
| C1 | `server/net-util.js` | `fetchLinkPreviewImage → getLanUrl`에서 `env.js`로 간 것을 뺀 나머지 (4357–4628) |
| C2 | `server/stats.js` | `STATS_PERSIST_DEBOUNCE → finalizeMediaStats` (87–207) |
| C2 | `server/clients.js` | `sendAdminUsers → makeFrameHeader` (1161–1438) · `broadcastPresence → roomLimitOf` (1460–1508). 사이의 `PING_FRAME`과 최상위 `setInterval` 두 개는 `server.js`에 남깁니다 |
| C3 | `server/log.js` | `LOG_THROTTLE → handleLogMessage` (4131–4211) |
| C3 | `server/dm.js` | `DM_TEXT_MAX → handleDmMessage` (4212–4356) |
| C3 | `server/chat.js` | `CHAT_TEXT_MAX → broadcastChat` (1992–2309) |
| C4 | `server/memo.js` | `MEMO_PERSIST_DEBOUNCE → resolveMemoRoom` (3261–3538) |
| C4 | `server/draw.js` | `DRAW_PERSIST_DEBOUNCE → resolveDrawRoom` (3539–3914) |
| C4 | `server/table.js` | `TABLE_PERSIST_DEBOUNCE → handleTableMessage` (3915–4130) |
| C5 | `server/ai.js` | `AI_TEXT_MAX → handleAiMessage` (2310–3260) |
| C6 | `server/channel.js` | `handleChannelMessage → forceLeaveChannelRooms` (1509–1991) |
| C6 | `server/auth.js` | `authRateLimited → kickUser` (830–1065) |

순서의 이유: 거의 모든 조각이 `clients.js`의 함수(`send`, `logServer`, `broadcastPresence` 등)를 부르므로 먼저 옮깁니다. 그러면 뒤 조각은 `server.js`를 거의 `require`하지 않아도 됩니다. `clients.js` 자신은 채널·채팅·메모 등의 함수가 옮겨질 때까지 `server.js`에서 가져옵니다.

`server.js`에 남는 것: 버전 줄, 부팅 순서, `tlsOptions`·`server` 생성과 `listen`, `safeHandleRequest → handleMessage`(HTTP·업로드·WebSocket 프레임·메시지 라우터), 호스트 IPC(`hostSend → shutdown`, `shuttingDown`), `process.on`, `setInterval`.

각 C 단계의 순서:
1. 3.2대로 범위를 새 파일로 옮깁니다.
2. `node scripts/check-split.js --imports server/새파일.js`로 머리말을 받아 붙이고, 맨 위에 `module.exports`를 씁니다.
3. `npm run check`를 돌려 `server.js`와 다른 조각에 새로 필요해진 `require`를 채우고, 앞 단계 조각이 `../server.js`에서 가져오던 이름이 이번에 옮겨졌으면 새 파일을 가리키게 고칩니다. 검사가 0건이 될 때까지 반복합니다.
4. "값을 `state.js` 밖에서 가져옴" 오류가 나면 그 값을 `state.js`로 옮깁니다.

**확인할 곳**(C 단계 공통, 서버를 새로 띄운 뒤): 로그인·자동 로그인, 그 단계에서 옮긴 기능(4.4의 같은 이름 항목), 두 창 사이 실시간 반영, 서버를 껐다 켠 뒤 데이터가 남아 있는지. C2는 통화 입장과 퇴장·강퇴·접속 표시, C6은 가입·비밀번호 변경·관리자 창·채널과 방 관리.

### 6.4 D — `data-store.js`

- `data-store.js`는 창구로 남깁니다. 파일 끝의 `module.exports = { … }`(124개 이름)는 그대로 두고, 위에서 `store/*.js`의 함수를 `require`합니다. `server.js` 쪽은 바뀌지 않습니다.
- 모듈 규칙은 6.1과 같습니다. 맨 아래층은 `store/base.js` 하나입니다.
- **재대입되는 `let` 5개는 쓰는 파일 안에 두고, `init()`을 나눕니다.** 이 계획에서 본문을 고치는 곳은 6.1의 `__dirname` 5줄, 여기, 그리고 아래 `removeUserRecord`뿐입니다.
  - `store/users.js`: `let db`, `let sessions` + `function loadUsers()` — `init()`의 `db = readJson(USERS_FILE…)`부터 `sessions = …`까지 5줄을 그대로 넣습니다.
  - `store/channels.js`: `let channelsDb` + `function loadChannels()` — `channelsDb = …` 2줄과 `stripStaleMemberPerms();`.
  - `store/dm.js`: `let dmThreads` + `function loadDmThreads()` — 2줄.
  - `store/rooms-data.js`: `let uploadOwners` + `function loadUploadOwners()` — 2줄.
  - `init()`은 `data-store.js`에 남깁니다: `mkdirSync` → `chmodSync` → `lockDataDir()` → `loadUsers()` → `loadChannels()` → `loadDmThreads()` → `loadUploadOwners()`. 순서는 지금과 같습니다.
  - `let`과 그것을 쓰는 범위, 그리고 `init()`의 해당 줄은 반드시 같은 단계에서 함께 옮깁니다(D2: `uploadOwners`·`dmThreads`, D4: `db`·`sessions`·`channelsDb`).
- **조각은 `data-store.js`를 `require`하지 않습니다.** 창구의 `module.exports`는 파일 끝에 있어서 로드 도중에는 빈 객체입니다. 그래서 의존이 없는 것부터 옮깁니다: `base` → `rooms-data`·`dm` → `ai`·`raster` → `channels`·`users`. `channels`와 `users`는 서로의 함수를 부르므로 같은 단계에서 옮깁니다.
- `deleteUser`는 `channelsDb`를 직접 읽으므로 `users.js`가 아니라 `channels.js`에 둡니다. 그런데 `db`도 재대입(`db.users = db.users.filter(...)`)하므로, 그 두 줄(`db.users = …`, `persistUsers()`)을 `users.js`의 `removeUserRecord(userId)`로 빼고 `deleteUser`는 그 함수를 부릅니다(2026-12-14, 계획 밖 본문 수정은 이것 하나).
- `dummyPasswordHash`, `aiGlobal`, `aiKeys`는 각자 쓰는 파일 안에서만 재대입되므로 그대로 따라갑니다.

| 단계 | 파일 | 옮길 범위 (≈줄) |
|---|---|---|
| D1 | `store/base.js` | `DATA_DIR → ROOM_LAYOUT_MAX_DEPTH` (10–45) · `lockDataDir → writeJsonAtomic` (74–111) |
| D2 | `store/rooms-data.js` | `uploadOwners` · `isSafeRoomId → deleteMessage` (1477–1546) · `sanitizeUploadName → saveDraw` (1894–2071) · `TABLE_MAX_ITEMS → deleteRoomStats` (2342–2494) |
| D2 | `store/dm.js` | `dmThreads` · `dmConvId → deleteDmMessage` (2495–2578) |
| D3 | `store/ai.js` | `aiFile → setAiConfig` (1547–1893) |
| D3 | `store/raster.js` | `DRAW_RASTER_MAX → rasterizeDrawDoc` (2072–2341) |
| D4 | `store/channels.js` | `channelsDb` · `deleteUser` · `persistChannels → channelSummary` (471–1476: 채널·방, 권한 역할, 커스텀 이모지, 공유 글꼴) |
| D4 | `store/users.js` | `db`, `sessions` · `persistUsers → sanitizeUserAdmin`에서 `deleteUser`를 뺀 나머지 (112–470) |

`roleCanAdd`·`roleCanRemove` 같은 화살표 함수 상수를 `channelSummary`가 쓰므로 채널·역할·이모지·글꼴은 한 파일(`channels.js`)에 둡니다. 더 잘게 나누려면 그 값을 `base.js`로 내려야 합니다.

**확인할 곳**(D 단계 공통): 서버를 껐다 켠 뒤 계정·채널·방·메시지·메모·그림·DM이 그대로인지, 새로 만든 것이 재시작 후에도 남는지. D1은 기존 데이터가 그대로 보이는지(데이터 폴더 경로), D2는 채팅·파일 업로드와 삭제·메모·그림판·화이트보드·로그·DM, D3은 AI방 응답과 그림판을 AI에게 보여 주기, D4는 가입·로그인·비밀번호 변경·계정 삭제·채널·방·역할·이모지·글꼴 수정.

**주의**: 저장소의 `server-data/`는 실제 데이터입니다. D 단계 테스트 전에 `server-data/`를 복사해 두라고 사용자에게 안내합니다(세션이 지우거나 덮어쓰지 않습니다).

## 7. 발견한 것 (세션이 채움)

- (분리 중 눈에 띈 버그·이상한 점을 날짜와 함께 한 줄씩. 고치지는 않습니다.)
- 2026-12-13: 통화 중 서버 소켓이 끊기면 자동 재연결·재로그인은 되지만 통화방에서는 나간 상태가 됩니다(분리 전 코드도 같음). 의도인지 확인 필요. → 2026-12-14 확인: **의도된 기존 동작**입니다. 소켓이 다시 붙으면 페이지를 새로고침하고(`app.js` `scheduleReconnect` 의 `location.reload()`, 주석 3곳이 같은 설명), 새 페이지는 저장된 토큰으로 로그인만 하고 통화방에는 다시 들어가지 않습니다. 분리 전후를 같은 가짜 브라우저로 돌린 결과도 같습니다. 자동 재입장은 새 기능으로 따로 정할 일입니다.
- 2026-12-14: **D4를 계획대로 할 수 없어 멈췄습니다.** `deleteUser`는 `channelsDb`(→ channels.js)를 읽고 `db`(→ users.js)도 `db.users = db.users.filter(...)`로 씁니다. `let`은 내보내지 않는 규칙이라 두 파일 어느 쪽에 둬도 다른 쪽 `let`을 못 봅니다. 고를 것: ① users.js에 그 두 줄(`db.users = …`, `persistUsers()`)을 담은 작은 함수를 만들어 `deleteUser`가 부르게(본문 2줄 수정) ② channels·users를 한 파일로 합치기 ③ D4를 하지 않고 계정·채널을 data-store.js에 남기기. → **2026-12-14 ①로 진행**: 격리 복사본에서 먼저 끝까지 해 본 뒤 옮겼습니다. `data-store.js` 1,544줄 → 168줄.
- 2026-12-14: 화면 공유 보내기는 브라우저에서 막혀 있어(`isScreenShareSendSupported`가 데스크톱 앱만 허용) 시험은 같은 송출 슬롯을 쓰는 카메라 공유로 했습니다. 실제 화면 캡처 경로(데스크톱 앱)는 확인하지 못했습니다.
- 2026-12-14 점검(고장 주입·코드 읽기)으로 찾은 것:
  - **25565 포트의 서버가 분리 전 커밋(`466aec6`) 코드로 돌고 있었습니다**(12-13 22:54 시작, `/version` 의 `commit`). 클라이언트는 디스크에서 새로 읽어 새 코드였지만, C·D(서버·저장소) 분리는 그 서버에서 한 번도 돌지 않았습니다. 서버를 새로 띄워 C·D 범위를 다시 확인해야 합니다.
  - 검사 빈틈을 메웠습니다(`check-split.js`·`smoke-server.js`): `store.x` 가 `data-store.js` 내보내기에 있는지, 클라이언트 전체의 선언 안 된 이름(핸들러 안에서만 부르는 함수 포함), 스모크에 계정 삭제·채널 나가기·채널 삭제와 재시작 뒤 반영, 조각 파일(`/app/*.js`, `/css/*.css`) 서빙. typescript 가 없으면 이름 검사를 건너뛰지 않고 실패합니다. `check-v2.js` 의 버전 단언은 루트 파일(`public/app.js`, `server.js`)만 봅니다.
  - `exportsOf` 가 내보내기 블록의 `// 주석` 뒤 이름을 못 읽던 버그를 고쳤습니다(지금까지는 `data-store.js` 를 구조분해로 가져오는 파일이 없어 안 드러났습니다).
  - 남은 것(동작 영향 없음, Z 뒤 별도 커밋 권장): 옮겨 간 코드를 옛 파일 이름으로 가리키는 주석, 이제 사실이 아닌 TDZ 주석(`public/app.js` 25·39·57줄 등), `public/app/markdown.js` 의 날 NUL 바이트 4개(grep 이 이 파일을 건너뜀, `grep -a` 로 찾기), README·docs/BUILD·docs/SERVER 의 구조 설명, 패키징된 맥 서버 앱이 분리 전 것, `check-v2.js` 에서 매치가 두 파일에 걸치는 느슨한 단언 6개.
  - 분리로 생긴 변화: 첫 접속 때 받는 파일이 5개 → 53개. 안드로이드 포트 메시지 처리기는 `android.js` 보다 뒤에 로드되는 파일의 함수를 부르지만, 포트는 페이지 로딩이 끝난 뒤 오므로 실제 문제는 없을 것으로 봅니다.

## 8. `scripts/check-split.js` 골격 (A0에서 작성)

2026-12-13에 실제로 돌려 본 핵심부입니다. 정상은 통과하고, 태그 누락·함수 누락·상수 조기 참조는 실패했습니다.

```js
const vm = require("node:vm"), fs = require("node:fs");
// 무엇을 읽든 부르든 자기 자신을 돌려주는 가짜 DOM. 이터레이터는 원소 하나를 준다(메모 창 초기화가 [0]을 읽는다).
const stub = new Proxy(function () {}, {
  get(t, k) {
    if (k === Symbol.toPrimitive) return () => "";
    if (k === "then") return undefined;                 // await 가 멈추지 않게
    if (k === Symbol.iterator) return function* () { yield stub; };
    if (k === "length") return 0;
    return stub;
  },
  apply: () => stub, construct: () => stub, has: () => true,
});
const quiet = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
const sb = {
  console: quiet, document: stub,
  navigator: { userAgent: "node", platform: "", mediaDevices: stub, clipboard: stub, maxTouchPoints: 0, language: "ko" },
  location: { origin: "http://localhost:25565", hostname: "localhost", protocol: "http:", host: "localhost:25565", search: "", hash: "", href: "http://localhost:25565/", pathname: "/" },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  fetch: () => new Promise(() => {}),                    // connect() 에서 멈춘다
  matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
  addEventListener() {}, removeEventListener() {}, getComputedStyle: () => stub,
  URL, URLSearchParams, TextEncoder, TextDecoder, Intl, Blob, performance, queueMicrotask, structuredClone,
  WebSocket: stub, Image: stub, Audio: stub, AudioContext: stub, MutationObserver: stub, ResizeObserver: stub,
  IntersectionObserver: stub, FontFace: stub, File: stub, FileReader: stub, RTCPeerConnection: stub, MediaStream: stub, CSS: stub,
  innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
};
sb.window = sb; sb.self = sb; sb.globalThis = sb;
vm.createContext(sb);

// index.html 의 <script src> 순서대로, 번들과 start.js 는 빼고 올린다.
for (const file of clientFilesFromIndexHtml()) vm.runInContext(fs.readFileSync(file, "utf8"), sb, { filename: file });
// start.js 대신 init() 을 직접 불러 실패를 본다(start.js 의 .catch 는 오류를 화면 메시지로 삼킨다).
const result = await Promise.race([
  vm.runInContext("init()", sb).then(() => "ok", (e) => `init 실패: ${e.name}: ${e.message}`),
  new Promise((r) => setTimeout(() => r("ok"), 50)),
]);
```

가짜 환경에 없는 브라우저 전역을 새 코드가 로드 중에 쓰면 이 검사가 먼저 실패합니다. 그때는 `sb`에 그 이름을 추가합니다.

## 9. 알아 둘 비용

- 접속할 때 내려받는 파일이 JS 약 32개, CSS 17개로 늘어납니다(`no-store`라 매번 받습니다). 로컬·LAN에서는 체감이 없고, 느린 회선에서는 첫 화면이 조금 늦어질 수 있습니다.
- `git blame`이 이동 커밋에서 끊깁니다(`git log --follow`, `git blame -C`로 따라갈 수 있습니다).
- 서버 쪽은 앞으로 다른 파일의 함수를 쓸 때마다 `require` 머리말에 이름을 넣어야 합니다. 빠뜨리면 `npm run check`가 잡습니다.
