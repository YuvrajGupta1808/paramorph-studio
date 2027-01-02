"""First process of a command's own process space. Runs inside the sealed machine only.

Usage: collector.py <command> [<argument> ...]

It starts the command, collects every process that ends, and ends with the command's exit code.
The kernel then ends everything that is left in the space. Without it, processes that ended stay
listed, and a program that waits for them to go waits for ever.
"""

import os
import signal
import sys

# A shell reports a program that a signal ended as this plus the signal's number.
SIGNAL_EXIT_CODE_BASE = 128


def start_command(command):
    """Starts the command and returns its process ID."""
    process_id = os.fork()
    if process_id == 0:
        # Python ignores these two, and a program that it starts would too.
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
        signal.signal(signal.SIGXFSZ, signal.SIG_DFL)
        os.execv(command[0], command)
    return process_id


def collect_until_end(command_id):
    """Collects every process that ends until the command does, and returns the command's exit code."""
    while True:
        ended_id, status = os.wait()
        if ended_id == command_id:
            exit_code = os.waitstatus_to_exitcode(status)
            return exit_code if exit_code >= 0 else SIGNAL_EXIT_CODE_BASE - exit_code


os._exit(collect_until_end(start_command(sys.argv[1:])))
