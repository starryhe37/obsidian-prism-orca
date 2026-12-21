@echo off
setlocal
where node.exe >nul 2>&1
if errorlevel 1 (
  echo This tool needs Node.js 22 or later. https://nodejs.org/
  pause
  exit /b 1
)
echo Obsidian Prism - Remove native chat effects for the running Orca 1.4.x (314+)
node.exe "%~dp0tools\chat-renderer.mjs" remove --running
if errorlevel 1 (
  echo Operation failed. See details above.
  pause
  exit /b 1
)
echo Done. Save your drafts and press Ctrl+Shift+R in Orca.
pause
