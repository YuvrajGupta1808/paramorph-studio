import { spawn } from "node:child_process";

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

const KILL_SIGNAL = "SIGKILL";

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

    text(): string {
        return Buffer.concat(this.chunks).toString("utf8");
    }
}

// The child leads its own process group, so a timeout kills everything it started too.
function killProcessGroup(processId: number | undefined): void {
    if (processId === undefined) {
        return;
    }
    try {
        process.kill(-processId, KILL_SIGNAL);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
            throw error;
        }
    }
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
        const timer = setTimeout(() => {
            isTimedOut = true;
            killProcessGroup(child.pid);
        }, request.timeoutMilliseconds);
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
                standardError: errors.text(),
                standardOutput: output.text(),
            });
        });
        child.stdin.end(request.input ?? "");
    });
