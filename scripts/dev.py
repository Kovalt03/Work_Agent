#!/usr/bin/env python3
"""Start the local MVP; stop all three children with Ctrl+C."""
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / '.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')


def main():
    if not PYTHON.exists() or not (ROOT / 'front/node_modules').exists():
        sys.exit('Install first: python3 -m venv .venv; .venv/bin/python -m pip install -r requirements.txt; npm ci --prefix front')
    for port in (8000, 8001, 5173):
        with socket.socket() as sock:
            # Allow a clean restart while recently closed connections are in TIME_WAIT.
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(('127.0.0.1', port))
            except OSError:
                sys.exit(f'Port {port} is unavailable. Stop the existing service or free this port.')
    commands = [
        [str(PYTHON), '-m', 'uvicorn', 'server.main:app', '--host', '127.0.0.1', '--port', '8001'],
        [str(PYTHON), '-m', 'uvicorn', 'back.main:app', '--host', '127.0.0.1', '--port', '8000'],
        ['npm', 'run', 'dev', '--prefix', 'front'],
    ]
    processes = []
    def stop(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    try:
        for command in commands:
            processes.append(subprocess.Popen(command, cwd=ROOT, start_new_session=True))
        print('\nOrbit → http://127.0.0.1:5173\nAPI docs → http://127.0.0.1:8000/docs\nMock only: no external mail will be sent.\n', flush=True)
        while all(p.poll() is None for p in processes):
            time.sleep(.5)
        print('A service stopped; shutting down the remaining services.', flush=True)
    except KeyboardInterrupt:
        pass
    finally:
        for p in processes:
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGTERM)
        for p in processes:
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGKILL)
                p.wait()


if __name__ == '__main__':
    main()
