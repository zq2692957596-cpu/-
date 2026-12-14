from pathlib import Path
from threading import Thread
from time import sleep
from urllib.request import ProxyHandler, build_opener
import webbrowser

from fastapi.staticfiles import StaticFiles
import uvicorn

from backend.app import app

app.mount("/", StaticFiles(directory=Path(__file__).resolve().parent / "frontend" / "dist", html=True), name="frontend")


def open_home():
    opener = build_opener(ProxyHandler({}))
    for _ in range(60):
        try:
            with opener.open("http://127.0.0.1:5187/api/health", timeout=1):
                pass
        except OSError:
            sleep(0.5)
        else:
            webbrowser.open("http://127.0.0.1:5187/#/")
            return


if __name__ == "__main__":
    from socket import socket
    try:
        with socket() as probe:
            probe.bind(("127.0.0.1", 5187))
    except OSError:
        raise SystemExit("Port 5187 is in use. Close the previous K04 server and retry.")
    Thread(target=open_home, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=5187)
