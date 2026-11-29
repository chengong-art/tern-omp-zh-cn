import errno, os, pty, re, select, signal, sys, time, unicodedata

BIN = sys.argv[1]
TIMEOUT = float(sys.argv[2]) if len(sys.argv) > 2 else 25.0

pid, fd = pty.fork()
if pid == 0:
    os.environ.setdefault("TERM", "xterm-256color")
    os.environ["COLUMNS"] = "120"
    os.environ["LINES"] = "40"
    os.execv(BIN, [BIN])
    os._exit(127)

buf = bytearray()
sent_slash = False
start = time.time()
deadline = start + TIMEOUT
try:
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
        if not sent_slash and len(buf) > 1500:
            os.write(fd, b"/")
            time.sleep(0.4)
            os.write(fd, b"\x1b")
            sent_slash = True
finally:
    try:
        os.kill(pid, signal.SIGKILL)
    except OSError:
        pass
    try:
        os.waitpid(pid, 0)
    except OSError:
        pass

text = buf.decode("utf8", "replace")
cjk = re.findall(r"[\u4e00-\u9fff]{4,}", text)
print("bytes:", len(buf), "sent_slash:", sent_slash)
print("cjk_groups:", len(cjk))
for g in dict.fromkeys(cjk):
    print("  ", g)
