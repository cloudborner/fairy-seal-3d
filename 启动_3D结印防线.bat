@echo off
setlocal
cd /d "%~dp0"
set "PY=python"
echo ============================================================
echo   FAIRY SEAL 3D - Spatial Rift ^& AI Agent
echo   Starting local server and opening browser...
echo   Close this window to stop.
echo ============================================================
"%PY%" server.py 8765 --path=/
if errorlevel 1 (
  echo [ERROR] Failed to start server. Trying py -3...
  py -3 server.py 8765 --path=/
)
pause
