@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo   FAIRY SEAL 3D - Fullscreen Showcase
echo   Close this window to stop the local server.
echo ============================================================
python server.py 8765 --path=/showcase.html
if errorlevel 1 py -3 server.py 8765 --path=/showcase.html
pause
