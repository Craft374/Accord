// electron-builder 를 그대로 돌리되, 빌드한 커밋을 앱의 package.json(accordCommit)에 적는다 — 빌드한 앱에는 깃이 없다.
// 정식 릴리스 커밋이면 "", 개발 커밋이면 짧은 커밋 id(build-info.js). 나머지 인자는 electron-builder 에 그대로 넘긴다.
// 설정(--config 파일 또는 package.json 의 build)에 extraMetadata 만 더한 임시 설정 파일로 돌린다.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { readGitCommit } = require("../build-info.js");

const root = path.join(__dirname, "..");
const args = process.argv.slice(2);
const at = args.indexOf("--config");
const base = at >= 0
  ? JSON.parse(fs.readFileSync(path.resolve(root, args[at + 1]), "utf8"))
  : JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).build;
if (at >= 0) args.splice(at, 2);

const accordCommit = readGitCommit(root);
const config = { ...base, extraMetadata: { ...base.extraMetadata, accordCommit } };
const file = path.join(os.tmpdir(), `accord-builder-${process.pid}.json`);
fs.writeFileSync(file, JSON.stringify(config));
console.log(`build commit: ${accordCommit || "release"}`);

const result = spawnSync(process.execPath, [path.join(root, "node_modules/electron-builder/cli.js"), "--config", file, ...args], {
  cwd: root,
  stdio: "inherit",
});
fs.rmSync(file, { force: true });
process.exit(result.status ?? 1);
