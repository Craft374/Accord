// 파일 분리(SPLIT_PLAN.md) 검사.
//   node scripts/check-split.js                 로드 순서: index.html 태그대로 가짜 브라우저에 올리고 init() 을 부른다
//   node scripts/check-split.js --moved <묶음>   줄 보존: HEAD 와 비교해 옮기다 사라진 줄이 없는지 (app|css|server|store)
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
process.chdir(ROOT);

function fail(message) {
  console.error(`check-split 실패: ${message}`);
  process.exit(1);
}

const listJs = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort().map((f) => `${dir}/${f}`) : []);

// ===== 줄 보존 =====
const BUNDLES = { app: ["public/app.js", "public/app"], server: ["server.js", "server"], store: ["data-store.js", "store"] };

function headFiles(dir) {
  try {
    return execFileSync("git", ["ls-tree", "--name-only", "HEAD", `${dir}/`], { encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}
const headText = (file) => execFileSync("git", ["show", `HEAD:${file}`], { encoding: "utf8", maxBuffer: 64 << 20 });

function checkMoved(name) {
  if (name === "css") {
    // 캐스케이드 순서가 그대로여야 하므로 조각을 번호 순으로 이어 붙인 것이 HEAD 와 바이트 단위로 같아야 한다.
    const join = (files, read) => files.map(read).join("");
    const head = join(["public/styles.css", ...headFiles("public/css").filter((f) => f.endsWith(".css")).sort()], headText);
    const css = fs.existsSync("public/css") ? fs.readdirSync("public/css").filter((f) => f.endsWith(".css")).sort().map((f) => `public/css/${f}`) : [];
    const now = join(["public/styles.css", ...css], (f) => fs.readFileSync(f, "utf8"));
    if (head !== now) fail("css 조각을 이어 붙인 것이 HEAD 와 다릅니다");
    console.log("check-split: css 줄 보존 통과");
    return;
  }
  if (!BUNDLES[name]) fail(`--moved 묶음은 app|css|server|store 중 하나입니다: ${name}`);
  const [root, dir] = BUNDLES[name];
  // 배너·빈 줄·__dirname 줄(SPLIT_PLAN 6.1 의 허용된 수정)은 비교에서 뺀다. 같은 줄이 여러 번이면 개수까지 맞아야 한다.
  const count = (texts) => {
    const map = new Map();
    for (const line of texts.join("\n").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("// =====") || line.includes("__dirname")) continue;
      map.set(line, (map.get(line) || 0) + 1);
    }
    return map;
  };
  const head = count([root, ...headFiles(dir).filter((f) => f.endsWith(".js"))].map(headText));
  const now = count([root, ...listJs(dir)].map((f) => fs.readFileSync(f, "utf8")));
  const diff = (a, b) => [...a].flatMap(([line, n]) => Array(Math.max(0, n - (b.get(line) || 0))).fill(line));
  const lost = diff(head, now);
  const added = diff(now, head);
  for (const line of added) console.log(`  늘어난 줄: ${line}`);
  if (lost.length) {
    for (const line of lost.slice(0, 20)) console.error(`  사라진 줄: ${line}`);
    fail(`${name} 에서 ${lost.length}줄이 사라졌거나 바뀌었습니다`);
  }
  console.log(`check-split: ${name} 줄 보존 통과 (늘어난 줄 ${added.length})`);
}

// ===== 로드 순서 =====
function scriptTags() {
  const html = fs.readFileSync("public/index.html", "utf8");
  return [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
}

async function checkLoadOrder() {
  const tags = scriptTags();
  for (const file of listJs("public/app")) {
    if (!tags.includes(file.slice("public/".length))) fail(`index.html 에 <script src="${file.slice("public/".length)}"> 태그가 없습니다`);
  }
  if (tags[tags.length - 1] !== "app/start.js") fail("app/start.js 가 index.html 의 마지막 스크립트가 아닙니다");
  // css 조각은 번호 순서가 곧 캐스케이드 순서다: styles.css 다음에 css/*.css 전부가 번호 순으로 달려 있어야 한다.
  const links = [...fs.readFileSync("public/index.html", "utf8").matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+)"/g)].map((m) => m[1]);
  const wantLinks = ["styles.css", ...fs.readdirSync("public/css").filter((f) => f.endsWith(".css")).sort().map((f) => `css/${f}`)];
  if (links.join("\n") !== wantLinks.join("\n")) fail(`index.html 의 stylesheet <link> 가 styles.css + css/*.css 번호 순과 다릅니다: ${links.join(", ")}`);

  // 무엇을 읽든 부르든 자기 자신을 돌려주는 가짜 DOM. 이터레이터는 원소 하나를 준다(메모 창 초기화가 [0]을 읽는다).
  const stub = new Proxy(function () {}, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined; // await 가 멈추지 않게
      if (k === Symbol.iterator) return function* () { yield stub; };
      if (k === "length") return 0;
      return stub;
    },
    apply: () => stub,
    construct: () => stub,
    has: () => true,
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
    fetch: () => new Promise(() => {}), // connect() 에서 멈춘다
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    addEventListener() {}, removeEventListener() {}, getComputedStyle: () => stub,
    URL, URLSearchParams, TextEncoder, TextDecoder, Intl, Blob, performance, queueMicrotask, structuredClone,
    WebSocket: stub, Image: stub, Audio: stub, AudioContext: stub, MutationObserver: stub, ResizeObserver: stub,
    IntersectionObserver: stub, FontFace: stub, File: stub, FileReader: stub, RTCPeerConnection: stub, MediaStream: stub, CSS: stub,
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  };
  sb.window = sb;
  sb.self = sb;
  sb.globalThis = sb;
  vm.createContext(sb);

  // 태그 순서대로, 번들(실제 DOM 이 필요한 CodeMirror)과 start.js 는 빼고 올린다.
  const declaredIn = new Map(); // 최상위 function 이름 → 파일. 같은 이름이 두 번이면 뒤 것이 조용히 이기므로(원본을 안 지운 이동) 실패로 본다.
  for (const src of tags) {
    if (src.endsWith(".bundle.js") || src === "app/start.js") continue;
    const file = `public/${src}`;
    for (const [, name] of fs.readFileSync(file, "utf8").matchAll(/^(?:async )?function\*? ?([\w$]+)/gm)) {
      if (declaredIn.has(name)) fail(`function ${name} 이 ${declaredIn.get(name)} 와 ${file} 에 두 번 선언돼 있습니다`);
      declaredIn.set(name, file);
    }
    try {
      vm.runInContext(fs.readFileSync(file, "utf8"), sb, { filename: file });
    } catch (error) {
      fail(`${file} 로드 중 ${error.name}: ${error.message}`);
    }
  }
  // start.js 대신 init() 을 직접 불러 실패를 본다(start.js 의 .catch 는 오류를 화면 메시지로 삼킨다).
  let result;
  try {
    result = await Promise.race([
      vm.runInContext("init()", sb).then(() => "ok", (e) => `init 실패: ${e.name}: ${e.message}`),
      new Promise((r) => setTimeout(() => r("ok"), 50)),
    ]);
  } catch (error) {
    result = `init 실패: ${error.name}: ${error.message}`;
  }
  if (result !== "ok") fail(result);
  console.log(`check-split: 로드 순서 통과 (${tags.length}개 태그)`);
}

const movedAt = process.argv.indexOf("--moved");
if (movedAt >= 0) {
  checkMoved(process.argv[movedAt + 1] || "");
} else {
  checkLoadOrder().then(() => process.exit(0), (error) => fail(error.stack || String(error)));
}
