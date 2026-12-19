"""Run from the AI virtualenv; starts and stops only this project's test processes."""
import json
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from tempfile import TemporaryFile

ROOT = Path(__file__).resolve().parents[1]
SERVICES = (
    (3000, 'frontend', ['node', 'node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3000'], '/api/health', 'safevision-frontend'),
    (4000, 'backend', ['node', 'dist/main.js'], '/health', 'safevision-backend'),
    (8000, 'ai-service', [sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'], '/health', 'safevision-ai'),
)


def main():
    for port, *_ in SERVICES:
        try:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', port))
        except OSError as error:
            raise SystemExit(f'Port {port} unavailable; no services started: {error}')

    processes = []
    try:
        for port, directory, command, endpoint, service in SERVICES:
            log = TemporaryFile(mode='w+b', dir=ROOT)
            process = subprocess.Popen(command, cwd=ROOT / directory, stdout=log, stderr=subprocess.STDOUT)
            processes.append((process, log))
            for _ in range(100):
                if process.poll() is not None:
                    log.seek(0)
                    raise RuntimeError(log.read().decode())
                try:
                    with urllib.request.urlopen(f'http://127.0.0.1:{port}{endpoint}', timeout=1) as response:
                        result = json.load(response)
                        assert response.status == 200
                        assert result == {'status': 'ok', 'service': service}, result
                        print(f'{service}: HTTP 200 {result}')
                        break
                except (OSError, urllib.error.URLError):
                    time.sleep(0.2)
            else:
                raise RuntimeError(f'{service} health check timed out')
        with urllib.request.urlopen('http://127.0.0.1:3000', timeout=10) as response:
            html = response.read().decode()
            for text in ('Sanitary AI', 'Raw Material Preparation', 'Quality Control', 'CAM ', 'no_hairnet', 'unsupported'):
                assert text in html, f'Missing dashboard content: {text}'
            assert response.status == 200
            print('Dashboard: HTTP 200; rooms, camera placeholders and model limitations present')
    finally:
        for process, log in reversed(processes):
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
            log.close()
        print('Stopped only the verification processes created by this script.')


if __name__ == '__main__':
    main()
