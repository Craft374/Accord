// 개발 커밋 표시: 정식 릴리스가 아닌 커밋에서 돌리거나 빌드하면 버전 뒤에 짧은 커밋 id 를 붙인다(예: 3.6.0(8e2bac1)).
// 릴리스 커밋 = HEAD 에 v 태그가 있거나, HEAD 가 서버(VERSION)·클라(CLIENT_VERSION) 버전 줄을 바꾼 커밋.
// 태그는 릴리스를 만들 때 붙으므로, 그 전에 버전 커밋에서 빌드한 것도 릴리스로 본다.
// 빌드한 앱에는 깃이 없어서 scripts/electron-builder.js 가 빌드할 때 앱의 package.json 에 accordCommit 으로 적어 둔다.
const { execFile, execFileSync } = require("node:child_process");

const GIT_ARGS = [
  ["rev-parse", "--short", "HEAD"],
  ["tag", "--points-at", "HEAD"],
  ["show", "--format=", "--unified=0", "HEAD", "--", "server.js", "public/app.js"],
];

function pickCommit(head, tags, diff) {
  if (String(tags).split("\n").some((tag) => /^v\d/.test(tag.trim()))) return "";
  if (/^\+const (CLIENT_)?VERSION = /m.test(String(diff))) return "";
  return String(head).trim();
}

function gitOptions(dir) {
  return { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000, windowsHide: true };
}

// 깃이 없거나 저장소가 아니면 "" (버전만 표시).
function readGitCommit(dir) {
  try {
    return pickCommit(...GIT_ARGS.map((args) => execFileSync("git", args, gitOptions(dir))));
  } catch {
    return "";
  }
}

// 메인 스레드를 막으면 안 되는 곳(서버 앱 main)용.
async function readGitCommitAsync(dir) {
  const run = (args) => new Promise((resolve, reject) => {
    execFile("git", args, gitOptions(dir), (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  try {
    return pickCommit(...await Promise.all(GIT_ARGS.map(run)));
  } catch {
    return "";
  }
}

// 빌드한 앱이면 package.json 에 적힌 값("" = 릴리스), 아니면 null(깃을 봐야 함).
function commitFromPackage(pkg) {
  return typeof pkg?.accordCommit === "string" ? pkg.accordCommit : null;
}

module.exports = { pickCommit, readGitCommit, readGitCommitAsync, commitFromPackage };
