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
