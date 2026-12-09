@echo off
setlocal
cd /d "%~dp0"
set "PY=..\SkyDesk-main\AirDesk-main\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
echo ============================================================
echo   FAIRY SEAL 3D - 60s Official Showcase PV (With BGM ^& Voices)
echo   Starting local server and opening PV player...
echo ============================================================
"%PY%" server.py 8765 --path=/animations/pv_main/
if errorlevel 1 (
  py -3 server.py 8765 --path=/animations/pv_main/
)
pause
