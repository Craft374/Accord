const form = document.querySelector("#serverForm");
const input = document.querySelector("#serverInput");
const message = document.querySelector("#message");
const clientVersionEl = document.querySelector("#launcherClientVersion");
const serverVersionEl = document.querySelector("#launcherServerVersion");
const savedList = document.querySelector("#savedServers");
const SAVED_SERVERS_KEY = "accordSavedServers";

// 안드로이드 앱(android/)은 처음에 데모 서버를 채워 둔다.
// 처음이면 비워 두고 예시만 보여 준다(예전엔 localhost 가 미리 들어가 있어 헷갈렸다).
input.value = localStorage.getItem("voiceChatServerUrl") || window.AccordAndroid?.defaultServer?.() || "";

showVersions();
renderSavedServers();
bindLook();

// 라이트/다크 스위치(빛이 위 ↔ 아래로 옮겨 감)와 마우스 위치 빛. 서버 로그인 화면과 같은 동작.
function bindLook() {
  const root = document.body;
  const toggle = document.querySelector("#themeToggle");
  const glow = document.querySelector("#glow");
  const setDark = (dark) => {
    root.classList.toggle("dark", dark);
    toggle?.setAttribute("aria-checked", String(dark));
  };
  const saved = localStorage.getItem("accordAuthTheme");
  setDark(saved ? saved === "dark" : !window.matchMedia?.("(prefers-color-scheme: light)").matches);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("ready")));
  toggle?.addEventListener("click", () => {
    const dark = !root.classList.contains("dark");
    setDark(dark);
    localStorage.setItem("accordAuthTheme", dark ? "dark" : "light");
  });
  let idleTimer = 0;
  addEventListener("pointermove", (event) => {
    if (!glow) return;
    glow.style.translate = `${event.clientX}px ${event.clientY}px`;
    if (root.classList.contains("glow-on")) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => root.classList.add("glow-on"), 200);
  });
}

// 저장된 서버 목록: 들어가기를 누른 주소가 맨 앞에 쌓인다. 누르면 바로 접속, ✕ 로 삭제.
function loadSavedServers() {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_SERVERS_KEY) || "[]");
    return Array.isArray(list) ? list.filter((url) => typeof url === "string") : [];
  } catch {
    return [];
  }
}

function saveSavedServers(list) {
  localStorage.setItem(SAVED_SERVERS_KEY, JSON.stringify(list));
  renderSavedServers();
}

function renderSavedServers() {
  savedList.replaceChildren(
    ...loadSavedServers().map((url) => {
      const item = document.createElement("li");
      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "saved-server-pick";
      pick.textContent = url.replace(/^https?:\/\//i, "");
      pick.title = url;
      pick.addEventListener("click", () => {
        input.value = url;
        form.requestSubmit();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "saved-server-remove";
      remove.textContent = "✕";
      remove.setAttribute("aria-label", `${url} 삭제`);
      remove.addEventListener("click", () => saveSavedServers(loadSavedServers().filter((saved) => saved !== url)));
      item.append(pick, remove);
      return item;
    })
  );
}

// 좌하단 버전 표시: 클라이언트 버전은 앱에서, 서버 버전은 저장된 주소에 물어본다(실패하면 생략).
function showVersions() {
  // package.json 은 semver("N.0.0")지만, 표시는 서버 버전과 헷갈리지 않게 major 정수만 쓴다.
  const raw = window.voiceDesktop?.appVersion || window.AccordAndroid?.appVersion?.() || "";
  const clientVersion = raw ? String(parseInt(raw, 10) || raw) : "";
  const commit = window.voiceDesktop?.appCommit;
  if (clientVersionEl) clientVersionEl.textContent = `클라이언트 v${clientVersion || "?"}${commit ? `(${commit})` : ""}`;
  const saved = normalizeServerUrl(input.value);
  if (!saved || !serverVersionEl) return;
  fetch(`${saved}/version`, { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data?.version) serverVersionEl.textContent = `서버 v${data.version}${data.commit ? `(${data.commit})` : ""}`;
    })
    .catch(() => {});
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = normalizeServerUrl(input.value);
  if (!url) {
    message.textContent = "서버 주소를 확인해 주세요.";
    return;
  }

  const remember = () => {
    localStorage.setItem("voiceChatServerUrl", url);
    saveSavedServers([url, ...loadSavedServers().filter((saved) => saved !== url)]);
  };
  message.textContent = "연결 중...";
  const submitButton = form.querySelector("button[type=submit], button:not([type])");
  if (submitButton) submitButton.disabled = true;

  try {
    if (window.voiceDesktop?.loadServer) {
      // 먼저 Accord 서버가 맞는지 확인한다. 안 되면 카드가 그대로 있고 오류만 뜬다(접속되는 척하지 않게).
      const check = await window.voiceDesktop.checkServer(url);
      if (!check?.ok) {
        message.textContent = check?.error || "서버에 연결할 수 없습니다.";
        return;
      }
      remember(); // 확인된 서버만 목록에 남긴다
      // 카드가 먼저 빠지고 서버의 로그인 카드가 같은 자리로 올라온다. 실패하면 되돌린다.
      document.body.classList.add("leaving");
      // 다 빠진 뒤(바탕색만 남은 뒤) 페이지를 바꿔야 바뀌는 순간의 검은 틈이 안 보인다.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const result = await window.voiceDesktop.loadServer(url, document.body.classList.contains("dark") ? "dark" : "light");
      // 성공 시엔 창이 서버 페이지로 넘어가므로 아래 코드는 실행되지 않는다.
      if (!result?.ok) {
        document.body.classList.remove("leaving");
        message.textContent = result?.error || "서버에 들어가지 못했습니다.";
      }
      return;
    }
    remember();
    location.href = url;
  } catch (error) {
    message.textContent = "서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요.";
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
});

function normalizeServerUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}
