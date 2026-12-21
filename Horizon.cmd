@echo off
setlocal
node.exe "%~dp0tools\launch.mjs" %*
if errorlevel 1 pause
