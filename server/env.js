// ===== 서버 환경 변수 (server.env 읽기 · 호스트 주소 정리) =====
module.exports = { loadServerEnvFiles, unquoteEnvValue, cleanHost, cleanPublicUrl };
const fs = require("node:fs");
const path = require("node:path");

function loadServerEnvFiles() {
  for (const fileName of ["server.env", ".env"]) {
    const filePath = path.join(__dirname, "..", fileName);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!match || Object.prototype.hasOwnProperty.call(process.env, match[1])) continue;
      process.env[match[1]] = unquoteEnvValue(match[2].trim());
    }
  }
}

function unquoteEnvValue(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function cleanHost(value) {
  return String(value || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
}

function cleanPublicUrl(value, host, port) {
  const raw = String(value || "").trim();
  if (raw) return raw.replace(/\/$/, "");
  if (!host) return "";
  return `https://${host.replace(/:\d+$/, "")}:${port}`;
}
