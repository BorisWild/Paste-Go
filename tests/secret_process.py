"""Run from test_desktop.sh with a private login1 service and display."""
import os
from pathlib import Path
import select
import subprocess
import sys
import time

if os.environ['DBUS_SYSTEM_BUS_ADDRESS'] != os.environ['DBUS_SESSION_BUS_ADDRESS']:
    raise SystemExit('Requires the private test bus')

binary = sys.argv[1]
released = Path('inhibitor-released')


def launch():
    return subprocess.Popen([binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)


def receive(proc, expected):
    assert select.select([proc.stdout], [], [], 5)[0]
    assert proc.stdout.read(1) == bytes([expected])


def editor():
    proc = launch()
    proc.stdin.write(b'?')
    receive(proc, 252)
    proc.stdin.write(b'S')
    receive(proc, 253)
    assert not released.exists()
    return proc


def stopped(proc):
    assert proc.wait(timeout=4) == 0
    for _ in range(100):
        if released.exists():
            return
        time.sleep(0.01)
    raise AssertionError('Inhibitor still held')


with editor() as proc:
    with launch() as duplicate:
        assert duplicate.wait(timeout=3) != 0
    proc.stdin.write(b'X')
    stopped(proc)
with editor() as proc:
    proc.stdin.close()
    stopped(proc)
with editor() as proc:
    proc.stdout.close()
    stopped(proc)
for signal in ['PrepareForSleep', 'PrepareForShutdown']:
    with editor() as proc:
        Path('login-signal').write_text(signal)
        stopped(proc)
print('Secret process lifecycle OK', flush=True)
