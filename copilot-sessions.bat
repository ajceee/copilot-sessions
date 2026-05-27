@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  if exist "%ProgramFiles%\nodejs\node.exe" (
    set "PATH=%ProgramFiles%\nodejs;%PATH%"
  ) else (
    echo Node.js not found. Install from https://nodejs.org/
    pause
    exit /b 1
  )
)
if not exist node_modules (
  echo Installing dependencies...
  call npm install
)
node server.js
