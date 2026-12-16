@echo off
setlocal
title Light 2.0.1 GOLD
set PYTHONUTF8=1
echo Light 2.0.1 GOLD - checking local installation...
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  where py.exe >nul 2>&1
  if errorlevel 1 (
    python -m venv .venv || goto failed
  ) else (
    py -3 -m venv .venv || goto failed
  )
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r backend\requirements.txt || goto failed
".venv\Scripts\python.exe" k04_local_app.py
if errorlevel 1 goto failed
exit /b 0
:failed
echo Startup failed. Review the error above. Python 3.10 or later is required.
pause
exit /b 1
