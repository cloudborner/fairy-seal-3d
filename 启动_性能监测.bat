@echo off
setlocal
cd /d "%~dp0"
set "PY=..\SkyDesk-main\AirDesk-main\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
echo ============================================================
echo   FAIRY SEAL 3D - Performance Monitor
echo   Start this FIRST, then start/refresh the game (Ctrl+F5).
echo   Press Ctrl+C here to stop and write the summary.
echo ============================================================
"%PY%" tools\perf_monitor.py %*
if errorlevel 1 (
  py -3 tools\perf_monitor.py %*
)
pause
