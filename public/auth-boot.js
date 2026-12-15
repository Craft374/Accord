// 로그인 화면이 처음 그려지기 전에 돈다(app.js 는 커서 늦게 뜬다).
// 1) 라이트/다크를 첫 화면부터 맞춰 밝았다 어두워지는 번쩍임을 없앤다(런처가 넘긴 #launcher= 우선).
// 2) 저장된 로그인이 있으면 카드를 숨긴 채 자동 로그인을 기다린다 — 카드가 떴다 바로 사라지는 깜빡임 방지.
//    로그인이 필요하면 app.js 의 showAuthOverlay 가 auth-pending 을 떼고, 5초가 지나도 떼어 카드를 보인다.
(function () {
  var o = document.getElementById("authOverlay");
  if (!o) return;
  o.classList.add("auth-boot"); // 이 스크립트가 늦게 와도 그 전 화면은 OS 테마를 따른다(styles.css)
  var m = /^#launcher=(dark|light)$/.exec(location.hash);
  var t = m && m[1];
  try { t = t || localStorage.getItem("accordAuthTheme"); } catch (e) {}
  var dark = t ? t === "dark" : !(window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches);
  if (dark) o.classList.add("auth-dark");
  var token = false;
  try { token = Boolean(localStorage.getItem("accordAuthToken")); } catch (e) {}
  if (window.voiceDesktop && window.voiceDesktop.getServerToken) token = true;
  if (token) {
    o.classList.add("auth-pending");
    // 런처에서 넘어왔으면 "연결 중…" 대기를 처음부터 다시 세지 않고 페이지를 열기 시작한 때부터 이어서 센다(shell/styles.css 의 .leaving .connecting 과 같은 시각).
    if (m) o.style.setProperty("--wait", 200 - performance.now() + "ms");
    setTimeout(function () { o.classList.remove("auth-pending"); }, 5000);
  }
})();
