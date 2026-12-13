// 파일 분리 검사.
//   node scripts/check-split.js                 로드 순서: index.html 태그대로 가짜 브라우저에 올리고 init() 을 부른다(css 조각 순서·클라 선언 안 된 이름도 본다)
//   node scripts/check-split.js --moved <묶음>   줄 보존: HEAD 와 비교해 옮기다 사라진 줄이 없는지 (app|css|server|store)
//   node scripts/check-split.js --imports <파일>  서버 조각에 필요한 require 머리말 출력
// 기본 모드는 로드 순서 다음에 서버 모듈 검사(선언 안 된 이름·가져오기 규칙·부팅 순서·__dirname 기본 경로·store.x 내보내기)와 서버 스모크도 돌린다.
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
  // 배너·빈 줄·__dirname 줄(분리 때 허용된 수정)은 비교에서 뺀다. 같은 줄이 여러 번이면 개수까지 맞아야 한다.
  const count = (texts) => {
    const map = new Map();
    for (const line of texts.join("\n").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("// =====") || line.includes("__dirname")) continue;
      // 서버·저장소 조각의 머리말(module.exports·require 줄)은 단계마다 바뀌는 배선이라 본문 비교에서 뺀다.
      if (name !== "app" && /^(module\.exports = |const (\{[^}]*\}|[\w$]+) = require\()/.test(line)) continue;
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

// ===== 서버 모듈 =====
// Node 모듈은 전역을 공유하지 않는다. 옮기다 require 를 빠뜨린 이름은 호출될 때에야 ReferenceError 가 나고,
// 메시지 처리 중이면 서버가 삼켜 "잘못된 메시지입니다." 로만 보인다. 그래서 TypeScript 로 "선언 안 된 이름"을 미리 뽑는다.
const SERVER_DIRS = ["server", "store"];
// 값(함수가 아닌 이름)을 내보내도 되는 맨 아래층. 나머지 파일에서는 함수만 가져온다.
const VALUE_MODULES = new Set(["server/state.js", "server/env.js", "store/base.js"]);
// Node 가 주는 전역. crypto 는 일부러 뺐다: 전역 crypto(webcrypto)에는 randomBytes·createHash 가 없어서
// require("node:crypto") 를 빠뜨려도 이름은 있고 호출만 TypeError 로 죽는다.
const NODE_GLOBALS = new Set([
  "require", "module", "exports", "__dirname", "__filename", "process", "console", "Buffer", "global",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask",
  "URL", "URLSearchParams", "fetch", "AbortController", "AbortSignal", "TextEncoder", "TextDecoder", "WebSocket",
  "structuredClone", "performance", "Headers", "Request", "Response", "FormData", "Blob",
]);
const serverFiles = () => ["server.js", ...listJs("server"), "data-store.js", ...listJs("store")];

// 파일마다 선언 안 된 이름(Node 전역 제외) → Set.
function undeclaredNames(files) {
  let ts;
  try {
    ts = require("typescript");
  } catch {
    // 이 검사가 빠지면 require 누락이 그 메시지를 받을 때까지 안 보인다 — 조용히 건너뛰지 않는다.
    fail("typescript 가 없습니다(electron-builder 의존성으로 설치됨). npm install 뒤 다시 돌려 주세요");
  }
  // DOM 타입을 넣지 않는다(lib.es2022 만): DOM 에 있는 crypto 같은 이름이 빠뜨린 require 를 가리지 않게.
  const program = ts.createProgram(files, {
    allowJs: true, checkJs: true, noEmit: true, types: [], lib: ["lib.es2022.d.ts"],
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, skipLibCheck: true,
    moduleDetection: ts.ModuleDetectionKind.Force, // 머리말이 아직 없는 새 조각도 전역을 공유하는 스크립트가 아니라 모듈로 본다
  });
  const result = new Map(files.map((f) => [f, new Set()]));
  for (const file of files) {
    const source = program.getSourceFile(path.resolve(file));
    for (const d of ts.getPreEmitDiagnostics(program, source)) {
      const text = ts.flattenDiagnosticMessageText(d.messageText, "\n");
      // module.exports = { a, b } 같은 축약 속성은 "Cannot find name" 이 아니라 18004 로 나온다.
      const name = /^(?:Cannot find name|No value exists in scope for the shorthand property) '([^']+)'/.exec(text)?.[1];
      if (name && !NODE_GLOBALS.has(name)) result.get(file).add(name);
    }
  }
  return result;
}

// 최상위 선언 이름 → 종류("function" | "value"). require 로 받은 이름은 따로 표시한다.
function topLevelDecls(file) {
  const decls = new Map();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    let m = /^(?:async )?function\*? ?([\w$]+)/.exec(line);
    if (m) { decls.set(m[1], { kind: "function", line }); continue; }
    m = /^(?:const|let|var|class) ([\w$]+)/.exec(line);
    if (m) decls.set(m[1], { kind: /= require\(/.test(line) ? "require" : "value", line });
  }
  return decls;
}

const exportsOf = (file) => {
  const m = /^module\.exports = \{([^}]*)\}/m.exec(fs.readFileSync(file, "utf8"));
  return m ? new Set(m[1].replace(/\/\/[^\n]*/g, "").split(",").map((s) => s.split(":")[0].trim()).filter(Boolean)) : null;
};
const resolveLocal = (from, spec) => {
  const p = path.relative(ROOT, path.resolve(path.dirname(from), spec)).split(path.sep).join("/");
  return p.endsWith(".js") ? p : `${p}.js`;
};

function checkServerModules() {
  const files = serverFiles();
  for (const dir of SERVER_DIRS) {
    if (!fs.existsSync(dir)) continue;
    const builder = JSON.parse(fs.readFileSync("server-app/electron-builder.json", "utf8"));
    if (!builder.files.includes(`${dir}/**/*`)) fail(`server-app/electron-builder.json 의 files 에 "${dir}/**/*" 가 없습니다(패키징된 서버 앱만 죽습니다)`);
  }
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const inSub = file.includes("/");
    if (inSub && /__dirname(?!, "\.\.")/.test(text)) fail(`${file}: 하위 폴더의 __dirname 은 바로 뒤에 , ".." 를 붙여 저장소 루트를 가리켜야 합니다`);
    if (file.startsWith("store/") && /require\("\.\.\/data-store(\.js)?"\)/.test(text)) fail(`${file}: store 조각은 data-store.js 를 require 하지 않습니다(로드 중에는 빈 객체)`);
    if (file.startsWith("server/") && /require\("\.\.\/server(\.js)?"\)/.test(text) && !/^module\.exports = /m.test(fs.readFileSync("server.js", "utf8"))) {
      fail(`${file}: server.js 는 더 이상 아무것도 내보내지 않습니다`);
    }
    // 맨 위의 module.exports 가 아래에서 선언되는 const 를 내보내면 로드하자마자 TDZ 오류로 서버가 안 뜬다.
    const exportAt = text.search(/^module\.exports = /m);
    if (exportAt >= 0) {
      for (const name of exportsOf(file)) {
        const declAt = text.search(new RegExp(`^(?:const|let|var|class) ${name.replace(/\$/g, "\\$")}\\b`, "m"));
        if (declAt > exportAt) fail(`${file}: module.exports 가 아래에서 선언되는 값 ${name} 을 먼저 읽습니다(TDZ). 값은 맨 아래에서 내보내거나 빼야 합니다`);
      }
    }
    for (const [, names, spec] of text.matchAll(/^const \{([^}]+)\} = require\("(\.{1,2}\/[^"]+)"\);/gm)) {
      const target = resolveLocal(file, spec);
      if (!fs.existsSync(target)) fail(`${file}: ${spec} 파일이 없습니다`);
      const exported = exportsOf(target);
      const decls = topLevelDecls(target);
      for (const raw of names.split(",")) {
        const name = raw.split(":")[0].trim();
        if (!name) continue;
        if (!exported?.has(name)) fail(`${file}: ${target} 의 module.exports 에 ${name} 이 없습니다`);
        if (!VALUE_MODULES.has(target) && decls.get(name)?.kind !== "function") fail(`${file}: ${target} 에서 함수가 아닌 ${name} 을 가져옵니다(값은 state.js·env.js·base.js 에서만)`);
      }
    }
  }
  // 부팅 순서: loadServerEnvFiles() 전에는 server/env.js 말고 server/ 아래 파일을 require 하지 않는다(state.js 상수가 process.env 를 읽는다).
  const serverText = fs.readFileSync("server.js", "utf8");
  const bootAt = serverText.search(/^loadServerEnvFiles\(\);/m);
  if (bootAt < 0) fail("server.js 최상위에서 loadServerEnvFiles() 를 부르지 않습니다");
  for (const [, spec] of serverText.slice(0, bootAt).matchAll(/require\("\.\/server\/([^"]+)"\)/g)) {
    if (!/^env(\.js)?$/.test(spec)) fail(`server.js: loadServerEnvFiles() 전에 server/${spec} 를 require 합니다(환경 변수를 읽기 전에 상수가 평가됩니다)`);
  }
  // __dirname 기본 경로: 환경 변수 없이 띄우면 저장소 루트의 public·.cert·server-data 를 가리켜야 한다(검사·스모크는 다 덮어써서 못 본다).
  const defaults = [
    ["server/state.js", { PUBLIC_DIR: "public", CERT_FILE: ".cert/cert.pem", KEY_FILE: ".cert/key.pem" }],
    ["store/base.js", { DATA_DIR: "server-data" }],
  ];
  for (const [file, want] of defaults) {
    if (!fs.existsSync(file)) continue;
    const env = { ...process.env };
    for (const key of ["SSL_CERT_FILE", "SSL_KEY_FILE", "ACCORD_DATA_DIR"]) delete env[key];
    const got = JSON.parse(execFileSync(process.execPath, ["-e", `const m = require("./${file}"); console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(Object.keys(want))}.map((k) => [k, m[k]]))))`], { env, encoding: "utf8" }));
    for (const [key, rel] of Object.entries(want)) {
      if (got[key] !== path.join(ROOT, rel)) fail(`${file}: 기본 ${key} 가 ${got[key]} 입니다(저장소 루트의 ${rel} 이어야 합니다)`);
    }
  }
  // store.x 는 속성이라 아래 이름 검사가 못 본다: data-store.js 내보내기에서 빠지면 그 메시지만 TypeError 로 죽는다.
  const storeExports = exportsOf("data-store.js");
  for (const file of ["server.js", ...listJs("server")]) {
    for (const [, name] of fs.readFileSync(file, "utf8").matchAll(/\bstore\.([A-Za-z_$][\w$]*)/g)) {
      if (!storeExports.has(name)) fail(`${file}: store.${name} 이 data-store.js 의 module.exports 에 없습니다`);
    }
  }
  for (const [file, names] of undeclaredNames(files)) if (names.size) fail(`${file}: 선언 안 된 이름 ${[...names].join(", ")} (require 머리말 누락)`);
  console.log(`check-split: 서버 모듈 통과 (${files.length}개 파일)`);
}

// --imports <파일>: 그 파일에 필요한 require 머리말을 선언한 파일별로 묶어 출력한다.
function printImports(target) {
  if (!target || !fs.existsSync(target)) fail(`--imports 대상 파일이 없습니다: ${target}`);
  const files = [...new Set([...serverFiles(), target])];
  const missing = undeclaredNames(files);
  const byFile = new Map();
  const lines = [];
  const unknown = [];
  for (const name of [...missing.get(target)].sort()) {
    const owner = files.find((f) => f !== target && topLevelDecls(f).has(name));
    if (!owner) { unknown.push(name); continue; }
    const decl = topLevelDecls(owner).get(name);
    if (decl.kind === "require") {
      // 모듈 require 줄은 그대로 옮긴다(상대 경로만 대상 파일 기준으로).
      lines.push(decl.line.replace(/require\("(\.{1,2}\/[^"]+)"\)/, (all, spec) => {
        let rel = path.relative(path.dirname(target), resolveLocal(owner, spec)).split(path.sep).join("/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return `require("${rel.replace(/\.js$/, "")}${spec.endsWith(".js") ? ".js" : ""}")`;
      }));
      continue;
    }
    if (!byFile.has(owner)) byFile.set(owner, []);
    byFile.get(owner).push(name);
  }
  for (const [owner, names] of byFile) {
    let rel = path.relative(path.dirname(target), owner).split(path.sep).join("/").replace(/\.js$/, owner === "server.js" || owner === "data-store.js" ? ".js" : "");
    if (!rel.startsWith(".")) rel = `./${rel}`;
    lines.push(`const { ${names.join(", ")} } = require("${rel}");`);
  }
  console.log(lines.join("\n"));
  if (unknown.length) console.error(`어디에도 선언되지 않은 이름: ${unknown.join(", ")}`);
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
  checkClientNames(tags.filter((src) => !src.endsWith(".bundle.js")).map((src) => `public/${src}`));
  console.log(`check-split: 로드 순서 통과 (${tags.length}개 태그)`);
}

// 가짜 브라우저는 init() 까지만 돌아서 핸들러 안에서만 부르는 이름은 못 본다. 태그 전부를 전역을 공유하는
// 스크립트 하나로 보고 "선언 안 된 이름"을 찾는다(옮기다 빠진 함수, 오타).
const BROWSER_EXTRA_GLOBALS = new Set(["MediaStreamTrackGenerator", "module"]); // TS DOM 타입에 아직 없는 것, ot-text.js 의 Node 겸용 분기
function checkClientNames(files) {
  let ts;
  try {
    ts = require("typescript");
  } catch {
    fail("typescript 가 없습니다(electron-builder 의존성으로 설치됨). npm install 뒤 다시 돌려 주세요");
  }
  const program = ts.createProgram(files, {
    allowJs: true, checkJs: true, noEmit: true, types: [], lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    target: ts.ScriptTarget.ES2022, skipLibCheck: true,
  });
  const found = [];
  for (const file of files) {
    for (const d of ts.getPreEmitDiagnostics(program, program.getSourceFile(path.resolve(file)))) {
      const name = /^Cannot find name '([^']+)'/.exec(ts.flattenDiagnosticMessageText(d.messageText, "\n"))?.[1];
      if (!name || BROWSER_EXTRA_GLOBALS.has(name)) continue;
      const line = d.file ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      found.push(`${file}:${line} ${name}`);
    }
  }
  if (found.length) fail(`클라이언트에 선언 안 된 이름이 있습니다:\n  ${found.join("\n  ")}`);
}

const movedAt = process.argv.indexOf("--moved");
const importsAt = process.argv.indexOf("--imports");
if (movedAt >= 0) {
  checkMoved(process.argv[movedAt + 1] || "");
} else if (importsAt >= 0) {
  printImports(process.argv[importsAt + 1] || "");
} else {
  checkLoadOrder().then(() => {
    checkServerModules();
    // 서버를 임시 데이터로 띄워 한 바퀴 돌린다(scripts/smoke-server.js). 실패하면 그 출력이 그대로 보인다.
    execFileSync(process.execPath, ["scripts/smoke-server.js"], { stdio: "inherit" });
    process.exit(0);
  }, (error) => fail(error.stack || String(error))).catch(() => fail("서버 스모크 실패"));
}
