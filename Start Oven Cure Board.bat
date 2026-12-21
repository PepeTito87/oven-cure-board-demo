@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "ROOT=%~dp0"
set "NODE=%ROOT%runtime\win-x64\node.exe"
set "APP=%ROOT%app\server.js"
set "HOST=127.0.0.1"
set "PORT=8080"
set "DATA_DIR=%ROOT%data"
set "LISTEN_LAN="

if not exist "%NODE%" (
  echo This folder is missing runtime\win-x64\node.exe.
  echo Keep the whole OvenCureBoard folder together.
  pause
  exit /b 1
)
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"

"%NODE%" -e "fetch('http://127.0.0.1:%PORT%/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 goto browsers

echo Starting Oven Cure Board on this computer only...
start "OvenCureBoard" /MIN "%NODE%" --disable-warning=ExperimentalWarning "%APP%"

set /a TRIES=0
:waitloop
set /a TRIES+=1
if %TRIES% GTR 40 (
  echo The board did not start. Look for an OvenCureBoard window with an error.
  pause
  exit /b 1
)
"%NODE%" -e "fetch('http://127.0.0.1:%PORT%/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 (
  ping -n 2 127.0.0.1 >nul
  goto waitloop
)

:browsers
call :open %PORT%
echo.
echo Oven Cure Board is running on this laptop only.
echo   Station   http://127.0.0.1:%PORT%/
echo   TV board  http://127.0.0.1:%PORT%/board
echo Drag the full-screen board window onto the TV.
echo Use "Stop Oven Cure Board" when the shift is over.
echo.
pause
exit /b 0

:open
set "URLBASE=http://127.0.0.1:%~1"
set "BROWSER="
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "BROWSER=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER (
  start "" "%URLBASE%/"
  start "" "%URLBASE%/board"
  goto :eof
)
start "" "%BROWSER%" --user-data-dir="%LOCALAPPDATA%\OvenCureBoard\station" --new-window "%URLBASE%/"
start "" "%BROWSER%" --user-data-dir="%LOCALAPPDATA%\OvenCureBoard\board" --new-window --start-fullscreen "%URLBASE%/board"
goto :eof
