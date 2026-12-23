@echo off
chcp 65001 >nul
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0"
node "%~dp0desktop\write-paths.cjs"
if not exist "%~dp0frontend\dist\index.html" (
  call npm.cmd --prefix "%~dp0frontend" run build
)
start "" "%~dp0desktop\node_modules\electron\dist\electron.exe" "%~dp0desktop"
