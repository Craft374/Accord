// ===== 메모장 공유 글꼴 관리 =====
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
