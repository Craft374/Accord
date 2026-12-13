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

// groupId 가 속한 최상위(맨 바깥) 그룹 id. 그룹 밖(채널 루트)이면 "". server/ai.js topRoomGroupId 와 동일 규칙.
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
