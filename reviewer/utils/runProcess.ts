import { spawn } from "node:child_process";
import { constants } from "node:os";

/** What to run. The command gets only the environment given here, never the reviewer's own. */
export interface ProcessRequest {
    arguments: readonly string[];
    command: string;
    environment: Readonly<Record<string, string>>;
    input?: string;
    outputLimitBytes: number;
    timeoutMilliseconds: number;
    workingDirectory: string;
}

/** How a process ended. */
export interface ProcessOutcome {
    exitCode: number | null;
    isOutputTruncated: boolean;
    isTimedOut: boolean;
    spawnError: string | null;
    standardError: string;
    standardOutput: string;
}

/** Runs one process to completion. Passed in to services so tests can use a fake. */
export type ProcessRunner = (request: ProcessRequest) => Promise<ProcessOutcome>;

// macOS answers EPERM instead of ESRCH for a group whose processes have just ended.
const GONE_ERROR_CODES: readonly (string | undefined)[] = ["EPERM", "ESRCH"];
const KILL_SIGNAL = "SIGKILL";
// A shell reports a program that a signal ended as this plus the signal's number.
const SIGNAL_EXIT_CODE_BASE = 128;
// A closed terminal, Ctrl-C, and launchd or a shutdown. By default each ends Node without an exit event.
const STOP_SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"] as const;

const runningProcessIds = new Set<number>();

/** Collects a stream up to a byte limit and keeps draining the rest, so the child never blocks on a full pipe. */
class BoundedBuffer {
    chunks: Buffer[] = [];
    isTruncated = false;
    limitBytes: number;
    sizeBytes = 0;

    constructor(limitBytes: number) {
        this.limitBytes = limitBytes;
    }

    append(chunk: Buffer): void {
        const roomBytes = this.limitBytes - this.sizeBytes;
        if (roomBytes <= 0) {
            this.isTruncated = true;
            return;
        }
        if (chunk.length > roomBytes) {
            this.isTruncated = true;
        }
        const kept = chunk.subarray(0, roomBytes);
        this.chunks.push(kept);
        this.sizeBytes += kept.length;
    }

    readText(): string {
        return Buffer.concat(this.chunks).toString("utf8");
    }
}

// The child leads its own process group, so a timeout kills everything it started too.
function killProcessGroup(processId: number): void {
    try {
        process.kill(-processId, KILL_SIGNAL);
    } catch (error) {
        if (!GONE_ERROR_CODES.includes((error as NodeJS.ErrnoException).code)) {
            throw error;
        }
    }
}

/**
 * Makes sure nothing runProcess started outlives this process when it exits or a signal stops it.
 * Each command leads its own process group, so neither launchd nor the terminal stops it along
 * with the reviewer. SIGKILL cannot be handled.
 */
export function killRunningProcessesOnExit(): void {
    for (const signal of STOP_SIGNALS) {
        process.once(signal, () => process.exit(SIGNAL_EXIT_CODE_BASE + constants.signals[signal]));
    }
    process.once("exit", () => runningProcessIds.forEach(killProcessGroup));
}

/**
 * Runs a command with no shell, a fixed environment, a time limit and a cap on captured output.
 * @param request The command, its arguments, environment, input and limits.
 * @returns How the process ended. A command that cannot start reports spawnError instead of throwing.
 */
export const runProcess: ProcessRunner = (request) =>
    new Promise((resolve) => {
        const output = new BoundedBuffer(request.outputLimitBytes);
        const errors = new BoundedBuffer(request.outputLimitBytes);
        let isTimedOut = false;
        let spawnError: string | null = null;
        const child = spawn(request.command, [...request.arguments], {
            cwd: request.workingDirectory,
            detached: true,
            env: { ...request.environment },
            stdio: ["pipe", "pipe", "pipe"],
        });
        const processId = child.pid;
        const timer = setTimeout(() => {
            isTimedOut = true;
            if (processId !== undefined) {
                killProcessGroup(processId);
            }
        }, request.timeoutMilliseconds);
        if (processId !== undefined) {
            runningProcessIds.add(processId);
            child.on("close", () => runningProcessIds.delete(processId));
        }
        child.stdout.on("data", (chunk: Buffer) => output.append(chunk));
        child.stderr.on("data", (chunk: Buffer) => errors.append(chunk));
        // A child that exits before reading its input breaks the pipe. The close event reports how it ended.
        child.stdin.on("error", () => undefined);
        child.on("error", (error) => {
            spawnError = error.message;
        });
        child.on("close", (exitCode) => {
            clearTimeout(timer);
            resolve({
                exitCode,
                isOutputTruncated: output.isTruncated,
                isTimedOut,
                spawnError,
                standardError: errors.readText(),
                standardOutput: output.readText(),
            });
        });
        child.stdin.end(request.input ?? "");
    });
