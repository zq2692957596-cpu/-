@echo off
cd /d "%~dp0.."
start "K04 Backend" py -m uvicorn backend.app:app --host 0.0.0.0 --port 5174
set "PATH=%PATH%;D:\Software\python\Lib\site-packages\nodejs"
start "K04 Frontend" cmd /k "cd /d "%~dp0..\frontend" && npm run dev"
echo K04 starting. Open http://localhost:5173 after both services are ready.
