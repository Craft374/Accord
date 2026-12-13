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
