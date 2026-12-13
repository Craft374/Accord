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
