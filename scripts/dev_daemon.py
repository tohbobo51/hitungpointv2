#!/usr/bin/env python3
"""Daemonize Next.js dev server (double-fork) agar bertahan antar sesi tool."""
import os
import sys
import time

DEVLOG = '/home/z/my-project/dev.log'


def is_port_up(port: int) -> bool:
    import socket
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(('127.0.0.1', port)) == 0


pid = os.fork()
if pid == 0:
    # Anak pertama: sesi baru lalu fork lagi
    os.setsid()
    try:
        pid2 = os.fork()
    except OSError:
        os._exit(1)
    if pid2 == 0:
        # Cucu: lepas dari parent, re-parent ke init
        os.chdir('/home/z/my-project')
        devnull = os.open(os.devnull, os.O_RDWR)
        os.dup2(devnull, 0)
        log = os.open(DEVLOG, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
        os.dup2(log, 1)
        os.dup2(log, 2)
        os.execvp('bun', ['bun', 'run', 'dev'])
        os._exit(1)
    os._exit(0)

os.waitpid(pid, 0)

# Tunggu port siap lalu laporkan
for _ in range(60):
    if is_port_up(3000):
        print('READY')
        sys.exit(0)
    time.sleep(1)
print('TIMEOUT')
sys.exit(1)
