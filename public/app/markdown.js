// ===== 마크다운 렌더러 · 코드 구문 강조 =====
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
      return `\u0000CODE${idx}\u0000`;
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
    const codeMatch = line.match(/^\u0000CODE(\d+)\u0000$/);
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
// og:image 프록시(fetchLinkPreviewImage, server/net-util.js)를 태울 gif 사이트 호스트 화이트리스트.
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
