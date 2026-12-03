@echo off
chcp 65001 >nul
title MASSCRAFT
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js가 설치되어 있지 않습니다. https://nodejs.org 에서 설치 후 다시 실행하세요.
  pause
  exit /b 1
)
netstat -ano | findstr /c:":4000" | findstr /c:"LISTENING" >nul
if errorlevel 1 (
  echo MASSCRAFT 서버를 시작합니다...
  start "MASSCRAFT 서버" /min cmd /c "node server\index.js"
  timeout /t 3 /nobreak >nul
)
start "" "http://localhost:4000"
