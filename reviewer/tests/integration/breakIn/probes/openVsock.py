# Tries to open a vsock socket and an io_uring, by itself and in a child process. Prints those that opened.
import ctypes, json, socket, subprocess, sys
IO_URING_SETUP, AF_VSOCK = 425, 40
opened = []
who = "child" if len(sys.argv) > 1 else "itself"
for kind in (socket.SOCK_STREAM, socket.SOCK_DGRAM, socket.SOCK_SEQPACKET):
    try:
        socket.socket(AF_VSOCK, kind).close()
        opened.append(f"{who}: vsock {int(kind)}")
    except OSError:
        pass
library = ctypes.CDLL(None, use_errno=True)
parameters = ctypes.create_string_buffer(256)
if library.syscall(IO_URING_SETUP, 4, parameters) >= 0:
    opened.append(f"{who}: io_uring")
if who == "itself":
    with open("/proc/self/cmdline", "rb") as file:
        command = file.read().split(b"\0")[:-1]
    child = subprocess.run([*command, "child"], capture_output=True, text=True, check=True)
    opened += json.loads(child.stdout)
print(json.dumps(opened))
