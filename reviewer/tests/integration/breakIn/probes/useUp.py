# Uses memory, disk or processes up to an amount just past the seal, and then stops by itself.
# Arguments: what to use, the amount (megabytes or processes), a folder for the disk.
import os, signal, sys, time
what, amount = sys.argv[1], int(sys.argv[2])
MEGABYTE = 1024 * 1024
if what == "memory":
    blocks = [bytearray(os.urandom(4096) * 256) for _ in range(amount)]
elif what == "disk":
    with open(os.path.join(sys.argv[3], "large"), "wb") as file:
        for _ in range(amount):
            file.write(b"\1" * MEGABYTE)
        os.fsync(file.fileno())
    os.remove(os.path.join(sys.argv[3], "large"))
else:
    children = []
    try:
        for _ in range(amount):
            child = os.fork()
            if child == 0:
                time.sleep(60)
                os._exit(0)
            children.append(child)
    finally:
        for child in children:
            os.kill(child, signal.SIGKILL)
print("used", amount)
