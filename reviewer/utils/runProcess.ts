import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { constants } from "node:os";
import { FileOutput, type KeptPart, MemoryOutput, type OutputStore } from "./outputStore.ts";

/** What to run. The command gets only the environment given here, never the reviewer's own. */
export interface ProcessRequest {
    arguments: readonly string[];
    command: string;
    environment: Readonly<Record<string, string>>;
    input?: string;
    /** A file that the process reads as its input, in place of the text above. */
    inputFile?: string;
    /** Which part of a standard output past the limit to keep. The first, when nothing is given. */
    keptOutput?: KeptPart;
    /** A new file that gets the standard output, up to the same limit. The outcome then holds no text of it. */
    outputFile?: string;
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

function createOutputStore({ keptOutput = "first", outputFile, outputLimitBytes }: ProcessRequest): OutputStore {
    return outputFile === undefined ? new MemoryOutput(outputLimitBytes, keptOutput) : new FileOutput(outputFile, outputLimitBytes);
}

// The child gets the file itself, so a large one never goes through this process.
function startChild(request: ProcessRequest): ChildProcess {
    const inputDescriptor = request.inputFile === undefined ? null : openSync(request.inputFile, "r");
    try {
        return spawn(request.command, [...request.arguments], {
            cwd: request.workingDirectory,
            detached: true,
            env: { ...request.environment },
            stdio: [inputDescriptor ?? "pipe", "pipe", "pipe"],
        });
    } finally {
        if (inputDescriptor !== null) {
            closeSync(inputDescriptor);
        }
    }
}

function startChildOrClose(request: ProcessRequest, output: OutputStore): ChildProcess {
    try {
        return startChild(request);
    } catch (error) {
        output.close();
        throw error;
    }
}

function giveInput(child: ChildProcess, input: string): void {
    // A child that exits before reading its input breaks the pipe. The close event reports how it ended.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
}

/**
 * Runs a command with no shell, a fixed environment, a time limit and a cap on captured output.
 * @param request The command, its arguments, environment, input and limits.
 * @returns How the process ended. A command that cannot start reports spawnError instead of throwing. An input or output file that cannot be opened or written throws the disk's error.
 */
export const runProcess: ProcessRunner = (request) =>
    new Promise((resolve, reject) => {
        const output = createOutputStore(request);
        const errors = new MemoryOutput(request.outputLimitBytes, "first");
        let isTimedOut = false;
        let spawnError: string | null = null;
        const child = startChildOrClose(request, output);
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
        child.stdout?.on("data", (chunk: Buffer) => output.append(chunk));
        child.stderr?.on("data", (chunk: Buffer) => errors.append(chunk));
        child.on("error", (error) => {
            spawnError = error.message;
        });
        child.on("close", (exitCode) => {
            clearTimeout(timer);
            output.close();
            if (output.diskError !== null) {
                reject(output.diskError);
                return;
            }
            resolve({
                exitCode,
                isOutputTruncated: output.isTruncated,
                isTimedOut,
                spawnError,
                standardError: errors.readText(),
                standardOutput: output.readText(),
            });
        });
        giveInput(child, request.input ?? "");
    });
