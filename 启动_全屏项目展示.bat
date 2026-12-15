@echo off
setlocal
cd /d "%~dp0"
where pythonw.exe >nul 2>&1
if not errorlevel 1 (
  start "" pythonw.exe server.py 8765 --quiet-launch --path=/showcase.html
  exit /b
)
where pyw.exe >nul 2>&1
if not errorlevel 1 (
  start "" pyw.exe -3 server.py 8765 --quiet-launch --path=/showcase.html
  exit /b
)
echo Python 3 with pythonw.exe or pyw.exe is required.
pause
