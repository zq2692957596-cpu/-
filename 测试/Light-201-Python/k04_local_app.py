"""Start the local Light app and verify the actual served files before opening it."""
import re
import socket
import sys
import webbrowser
from pathlib import Path
from threading import Thread
from time import sleep
from urllib.request import ProxyHandler, build_opener

import uvicorn
from fastapi.staticfiles import StaticFiles
from backend.app import app

DIST = Path(__file__).resolve().parent / 'frontend' / 'dist'
BUILD = 'light-201-gold'
app.mount('/', StaticFiles(directory=DIST, html=True), name='frontend')


@app.middleware('http')
async def fresh_page(request, call_next):
    response = await call_next(request)
    if request.url.path in ('/', '/index.html'):
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Light-Build'] = BUILD
    return response


def manifest():
    index = (DIST / 'index.html').read_bytes()
    assets = re.findall(r'"/(assets/[\w.-]+\.(?:js|css))"', index.decode())
    if BUILD.encode() not in index or not any(x.endswith('.js') for x in assets) or not any(x.endswith('.css') for x in assets):
        raise SystemExit('前端版本不符，请完整解压新版压缩包后重试。')
    files = {'/': index, **{'/'+name: (DIST / name).read_bytes() for name in assets}}
    if not any(b'#FFC232' in data and '探索未知'.encode() in data for data in files.values()):
        raise SystemExit('未检测到金色灯泡版本，已停止启动。')
    return files


def verify(url, files):
    opener = build_opener(ProxyHandler({}))
    for path, data in files.items():
        with opener.open(url + path + '?build=' + BUILD, timeout=3) as response:
            if path == '/' and response.headers.get('X-Light-Build') != BUILD:
                return False
            if response.read() != data:
                return False
    with opener.open(url + '/api/health', timeout=3) as response:
        return response.status == 200


def open_home(port, files):
    base = f'http://127.0.0.1:{port}'
    for _ in range(50):
        try:
            if verify(base, files):
                link = base + '/?build=' + BUILD + '#/'
                print(f'\n[Light 2.0.1] 已核对新版 HTML、JS、CSS 和后端。\n请使用此网址：{link}\n', flush=True)
                webbrowser.open(link, new=2)
                return
        except OSError:
            pass
        sleep(.4)
    print('页面版本校验未通过，未打开浏览器。请检查启动窗口中的错误。', flush=True)


if __name__ == '__main__':
    files = manifest()
    print('当前项目目录：', DIST.parent.parent, flush=True)
    for port in (5187, 5197):
        sock = socket.socket()
        try:
            if sys.platform == 'win32':
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            sock.bind(('127.0.0.1', port))
            sock.listen()
        except OSError:
            sock.close()
            print(f'{port} 端口不可用，保留原有服务。', flush=True)
            continue
        with sock:
            Thread(target=open_home, args=(port,files), daemon=True).start()
            uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=port)).run(sockets=[sock])
        break
    else:
        raise SystemExit('5187 和 5197 均不可用。请在旧版启动窗口按 Ctrl+C 后重试。')
