@echo off
title Schneefinder
cd /d "%~dp0"
start "" /b cmd /c "timeout /t 2 >nul & start http://localhost:5173"
node server.mjs
pause
