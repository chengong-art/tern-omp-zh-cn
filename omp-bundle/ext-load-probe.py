"""PTY startup capture: count extension-load failures for an omp binary.

Usage: python3 ext-load-probe.py <binary> [seconds] [outfile]
Prints: bytes, failure_count, module_error_count, and the matched warning lines.
"""
import os
import pty
import re
import select
import signal
import sys
import time

BIN = sys.argv[1]
SECS = float(sys.argv[2]) if len(sys.argv) > 2 else 20.0
OUT = sys.argv[3] if len(sys.argv) > 3 else None

pid, fd = pty.fork()
if pid == 0:
    os.environ.setdefault("TERM", "xterm-256color")
    os.environ["COLUMNS"] = "140"
    os.environ["LINES"] = "50"
    os.execv(BIN, [BIN])
    os._exit(127)

buf = bytearray()
deadline = time.time() + SECS
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.25)
    if r:
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            break
        if not chunk:
            break
        buf += chunk
try:
    os.kill(pid, signal.SIGKILL)
except OSError:
    pass
try:
    os.waitpid(pid, 0)
except OSError:
    pass

raw = bytes(buf)
text = raw.decode("utf8", "replace")
# strip ANSI SGR
plain = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
if OUT:
    with open(OUT, "wb") as f:
        f.write(raw)

fail_lines = [l for l in plain.splitlines() if "扩展加载失败" in l]
mod_errs = re.findall(r"Cannot find module '([^']+)'", plain)
exts = sorted(set(re.findall(r"extensions/([A-Za-z0-9_.-]+\.ts)", plain)))

print(f"binary: {BIN}")
print(f"bytes: {len(raw)}")
print(f"failure_lines: {len(fail_lines)}")
print(f"missing_modules: {len(mod_errs)} {sorted(set(mod_errs))}")
print(f"extension_paths_seen: {exts}")
for l in fail_lines[:10]:
    print("  FAIL:", l.strip()[:200])
