@echo off
setlocal
cd /d "%~dp0"
for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":8765 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1

set "PYW=..\SkyDesk-main\AirDesk-main\.venv\Scripts\pythonw.exe"
if exist "%PYW%" (
  start "" /B "%PYW%" server.py 8765 --path=/showcase.html?v=20261209_v13
  exit /b 0
)

where pythonw >nul 2>&1
if not errorlevel 1 (
  start "" /B pythonw server.py 8765 --path=/showcase.html?v=20261209_v13
  exit /b 0
)

where pyw >nul 2>&1
if not errorlevel 1 (
  start "" /B pyw -3 server.py 8765 --path=/showcase.html?v=20261209_v13
  exit /b 0
)

powershell -NoProfile -WindowStyle Hidden -Command "Start-Process python -ArgumentList 'server.py','8765','--path=/showcase.html?v=20261209_v13' -WindowStyle Hidden" >nul 2>&1
exit /b 0
