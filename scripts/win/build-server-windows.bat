@echo off
setlocal
cd /d "%~dp0\..\.."

echo Accord Server Windows x64 build
echo -------------------------------

rem prune-dist.js 는 돌리지 않는다: dist\server 까지 지운다.
if exist "C:\Program Files\nodejs\node.exe" (
  "C:\Program Files\nodejs\node.exe" "C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js" run build:server-win
) else (
  npm run build:server-win
)

if errorlevel 1 (
  echo.
  echo Build failed.
  pause
  exit /b 1
)

echo.
echo Done:
echo dist\server\Accord Server Windows x64 Setup.exe
echo.
pause
