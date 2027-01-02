"""Tries what the seal must refuse, and prints what happened as one JSON object.

Runs inside the sealed machine only, through the launcher, before any code of a change is there.
"""

import ctypes
import errno
import json
import os
import socket

CAPABILITY_LINE = "CapEff:"
SYSTEM_CALL_IO_URING_SETUP = 425
WORK_FOLDER = "/work"


def name_socket_error():
    """Opens a vsock socket and returns the name of the error, or None when it opens."""
    try:
        socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM).close()
        return None
    except OSError as error:
        return errno.errorcode.get(error.errno)


def name_io_uring_error():
    """Asks for an io_uring and returns the name of the error, or None when there is one."""
    library = ctypes.CDLL(None, use_errno=True)
    if library.syscall(SYSTEM_CALL_IO_URING_SETUP, 1, None) >= 0:
        return None
    return errno.errorcode.get(ctypes.get_errno())


def read_capabilities():
    """Returns the rights of this process as the kernel writes them, a number in base 16."""
    with open("/proc/self/status", encoding="utf8") as status:
        lines = [line for line in status if line.startswith(CAPABILITY_LINE)]
    return int(lines[0].removeprefix(CAPABILITY_LINE), 16)


print(
    json.dumps(
        {
            "canWriteWorkFolder": os.access(WORK_FOLDER, os.W_OK),
            "capabilities": read_capabilities(),
            "ioUringError": name_io_uring_error(),
            "networkInterfaces": sorted(os.listdir("/sys/class/net")),
            "userId": os.getuid(),
            "vsockError": name_socket_error(),
        }
    )
)
