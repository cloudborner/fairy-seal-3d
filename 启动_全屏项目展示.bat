@echo off
setlocal
cd /d "%~dp0"
set "PY=..\SkyDesk-main\AirDesk-main\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
echo ============================================================
echo   FAIRY SEAL 3D - Fullscreen Interactive Project Showcase
echo   Starting showcase server on port 8765...
echo ============================================================
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8765 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
"%PY%" server.py 8765 --path=/showcase.html?v=20261209_v12
if errorlevel 1 (
  echo [ERROR] Failed to start server. Trying py -3...
  py -3 server.py 8765 --path=/showcase.html?v=20261209_v12
)
pause
