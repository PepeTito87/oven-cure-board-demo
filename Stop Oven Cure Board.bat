@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "PIDFILE=%~dp0data\server.pid"
if not exist "%PIDFILE%" (
  echo Oven Cure Board is not running.
  pause
  exit /b 0
)
set /p PID=<"%PIDFILE%"
taskkill /PID %PID% /T /F >nul 2>&1
del "%PIDFILE%" >nul 2>&1
echo Oven Cure Board stopped. The data folder was not deleted.
pause
exit /b 0
