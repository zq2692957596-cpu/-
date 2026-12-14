@echo off
setlocal
set "VITE_API_BASE=http://127.0.0.1:5184"
cd /d "%~dp0"
if not exist "backend\requirements.txt" goto failed
curl.exe -s -o NUL --max-time 2 http://127.0.0.1:5187/ && goto occupied
curl.exe -s -o NUL --max-time 2 http://127.0.0.1:5184/api/health && goto occupied
where npm.cmd >nul 2>&1 || (echo Please install Node.js LTS first. & goto failed)
if not exist ".venv\Scripts\python.exe" (
  where py.exe >nul 2>&1 && (py -3 -m venv .venv) || (python -m venv .venv)
  if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt || goto failed
pushd frontend
call npm.cmd ci
set "INSTALL_RESULT=%errorlevel%"
popd
if not "%INSTALL_RESULT%"=="0" goto failed
start "K04 Backend" "%CD%\.venv\Scripts\python.exe" -m uvicorn backend.app:app --host 127.0.0.1 --port 5184
start "K04 Frontend" /D "%CD%\frontend" cmd /k "npm run dev -- --host 127.0.0.1 --port 5187 --strictPort"
for /L %%I in (1,1,30) do (
  curl.exe -fs http://127.0.0.1:5184/api/health >nul 2>&1 && curl.exe -fs http://127.0.0.1:5187/ >nul 2>&1 && goto ready
  timeout /t 1 /nobreak >nul
)
echo Startup did not finish. Check the two K04 windows for errors.
pause
exit /b 1
:ready
start "" "http://127.0.0.1:5187/#/"
exit /b 0
:occupied
echo Port 5187 or 5184 is already in use. Close any K04 2.0 windows and retry.
pause
exit /b 1
:failed
echo Setup failed. Check the message above and verify Python and Node.js LTS are installed.
pause
exit /b 1
