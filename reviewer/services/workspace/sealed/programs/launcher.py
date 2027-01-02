"""Starts a command that can open no vsock socket and no io_uring. Runs inside the sealed machine only.

Usage: launcher.py <start word> <command> [<argument> ...]

A virtual machine reaches its host over vsock, also without a network, and the container tool
carries the output of every command there. So the kernel gets a filter that refuses such sockets,
and io_uring, which could open one past the filter. Neither the command nor its children can
remove the filter. The start word goes to standard error, so that the reviewer can tell a command
that failed from one that never started.
"""

import ctypes
import os
import struct
import sys

# The numbers come from Linux: linux/audit.h, linux/filter.h, linux/seccomp.h, sys/prctl.h and
# asm-generic/unistd.h for arm64.
AF_VSOCK = 40
ALLOW = 0x7FFF0000
ARCHITECTURE_ARM64 = 0xC00000B7
ERROR_FAMILY_UNSUPPORTED = 97
ERROR_NO_SYSTEM_CALL = 38
IS_EQUAL = 0x15
KILL_PROCESS = 0x80000000
LOAD_WORD = 0x20
OFFSET_ARCHITECTURE = 4
OFFSET_FIRST_ARGUMENT = 16
OFFSET_SYSTEM_CALL = 0
RETURN = 0x06
RETURN_ERROR = 0x00050000
SECCOMP_MODE_FILTER = 2
SET_NO_NEW_PRIVILEGES = 38
SET_SECCOMP = 22
SYSTEM_CALL_IO_URING_SETUP = 425
SYSTEM_CALL_SOCKET = 198


class FilterProgram(ctypes.Structure):
    """The kernel's struct sock_fprog."""

    _fields_ = [("length", ctypes.c_ushort), ("steps", ctypes.c_char_p)]


def encode_step(code, skip_if_true, skip_if_false, value):
    """Encodes one step of the filter, the kernel's struct sock_filter."""
    return struct.pack("=HBBI", code, skip_if_true, skip_if_false, value)


def build_filter():
    """Builds the filter. The order of the steps is the order in which the kernel runs them."""
    return b"".join(
        [
            # Another system call table, such as the 32-bit one, has other numbers.
            encode_step(LOAD_WORD, 0, 0, OFFSET_ARCHITECTURE),
            encode_step(IS_EQUAL, 1, 0, ARCHITECTURE_ARM64),
            encode_step(RETURN, 0, 0, KILL_PROCESS),
            encode_step(LOAD_WORD, 0, 0, OFFSET_SYSTEM_CALL),
            encode_step(IS_EQUAL, 0, 1, SYSTEM_CALL_IO_URING_SETUP),
            encode_step(RETURN, 0, 0, RETURN_ERROR | ERROR_NO_SYSTEM_CALL),
            encode_step(IS_EQUAL, 1, 0, SYSTEM_CALL_SOCKET),
            encode_step(RETURN, 0, 0, ALLOW),
            encode_step(LOAD_WORD, 0, 0, OFFSET_FIRST_ARGUMENT),
            encode_step(IS_EQUAL, 0, 1, AF_VSOCK),
            encode_step(RETURN, 0, 0, RETURN_ERROR | ERROR_FAMILY_UNSUPPORTED),
            encode_step(RETURN, 0, 0, ALLOW),
        ]
    )


def set_filter():
    """Sets the filter for this process and everything it starts. Ends the program if the kernel refuses."""
    steps = build_filter()
    program = FilterProgram(len(steps) // len(encode_step(0, 0, 0, 0)), steps)
    library = ctypes.CDLL(None, use_errno=True)
    is_set = library.prctl(SET_NO_NEW_PRIVILEGES, 1, 0, 0, 0) == 0
    is_set = is_set and library.prctl(SET_SECCOMP, SECCOMP_MODE_FILTER, ctypes.byref(program), 0, 0) == 0
    if not is_set:
        sys.exit("the filter could not be set: " + os.strerror(ctypes.get_errno()))


def main():
    """Sets the filter, says that the command starts, and becomes the command."""
    start_word, *command = sys.argv[1:]
    set_filter()
    os.write(sys.stderr.fileno(), (start_word + "\n").encode())
    os.execv(command[0], command)


main()
