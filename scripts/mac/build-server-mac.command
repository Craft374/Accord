#!/bin/zsh
set -euo pipefail

cd "${0:A:h}/../.."

pause() {
  echo ""
  read -k 1 "?Press any key to close..."
  echo ""
}

on_error() {
  local code=$?
  echo ""
  echo "Build failed. exit code: $code"
  echo "Check the message above."
  pause
  exit "$code"
}

trap on_error ERR

echo "Accord Server Mac arm64 build"
echo "-----------------------------"

if [[ ! -f package.json ]]; then
  echo "package.json not found."
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "node_modules not found. Run npm install first."
  exit 1
fi

# prune-dist.js 는 돌리지 않는다: dist/server 까지 지워서 바로 실행하던 서버 앱이 사라진다.
npm run build:server-mac

if [[ ! -f "dist/server/Accord Server Mac arm64.zip" ]]; then
  echo "Build output not found: dist/server/Accord Server Mac arm64.zip"
  exit 1
fi

echo ""
echo "Done:"
echo "dist/server/Accord Server Mac arm64.zip"
echo "dist/server/mac-arm64/Accord Server.app"
echo "If Accord Server is running, quit it and open it again."
pause
