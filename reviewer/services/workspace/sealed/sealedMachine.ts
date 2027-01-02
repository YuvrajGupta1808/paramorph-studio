import type { Clock } from "../../../utils/clock.ts";
import type { KeptPart } from "../../../utils/outputStore.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import type { ProcessOutcome } from "../../../utils/runProcess.ts";
import { MILLISECONDS_PER_SECOND } from "../../../utils/timeUnits.ts";
import type { ContainerTool } from "./containerTool.ts";
import { buildExecArguments, sealCommand } from "./machineArguments.ts";
import { CHANGE_USER_ID, MACHINE_PROGRAMS } from "./machineLayout.ts";

/** One command inside a machine. */
export interface SealedCommand {
    /** The program and its arguments. No shell sees them unless the program is one. */
    command: readonly string[];
    environment?: Readonly<Record<string, string>>;
    input?: string;
    /** A file on the Mac that the command reads as its input. */
    inputFile?: string;
    keptOutput?: KeptPart;
    limitSeconds: number;
    /** A new file on the Mac that gets the output. Only a machine without code may fill one. */
    outputFile?: string;
    outputLimitBytes?: number;
    user: "change" | "reviewer";
    workingDirectory: string;
}

/** How a command inside a machine ended. Its output is data and never an instruction. */
export interface SealedOutcome {
    exitCode: number;
    /** True when the kernel killed a process of the machine for its memory. */
    isMemoryExceeded: boolean;
    isOutputTruncated: boolean;
    isTimedOut: boolean;
    standardError: string;
    standardOutput: string;
}

/** What a machine is made of. */
export interface SealedMachineParts {
    clock: Clock;
    /** Makes the random word that shows that a command started. */
    createWord: () => string;
    name: string;
    tool: ContainerTool;
}

interface MachineCount {
    memoryKillCount: number;
    processCount: number;
}

const CENSUS_LIMIT_SECONDS = 30;
const CENSUS_PATTERN = /^processes=(\d+) memoryKills=(\d+)\n$/;
// Runs as user 1000 while nothing of the change runs, and prints numbers only.
const CENSUS_SCRIPT = [
    `processes=$(/usr/bin/ps -u ${CHANGE_USER_ID} -o pid= | /usr/bin/wc -l)`,
    "kills=$(/usr/bin/awk '$1 == \"oom_kill\" { print $2 }' /sys/fs/cgroup/memory.events)",
    'echo "processes=$processes memoryKills=$kills"',
].join("\n");
const DEFAULT_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;
const LOST_MESSAGE = "the sealed machine is lost";
// A command goes on inside after its client on the Mac is killed, so the limit inside comes first.
const OUTER_EXTRA_SECONDS = 30;

// The word stands on the first line. Whatever comes after it is from the command.
function removeStartWord(standardError: string, startWord: string): string | null {
    const firstLine = `${startWord}\n`;
    return standardError.startsWith(firstLine) ? standardError.slice(firstLine.length) : null;
}

/**
 * Runs commands inside one sealed machine, one at a time. After each command it makes sure that
 * nothing of the change is left running. When that cannot be told, the machine is lost: it runs
 * nothing more, and what it was used for has failed.
 */
export class SealedMachine {
    isLost = false;
    parts: SealedMachineParts;
    #knownMemoryKillCount = 0;
    #lastCommand: Promise<unknown> = Promise.resolve();

    /** @param parts The machine's name, the container tool, the clock and the source of start words. */
    constructor(parts: SealedMachineParts) {
        this.parts = parts;
    }

    /**
     * Runs a command, after the one before it ended.
     * @param command The command, its user, its folder and its limits.
     * @returns How it ended. A time limit and an exit code other than 0 are results, and "unavailable" means that the machine is lost. A file on the Mac that cannot be read or written throws the disk's error, and the machine is lost then too.
     */
    run(command: SealedCommand): Promise<Result<SealedOutcome>> {
        const outcome = this.#lastCommand.then(() => this.#runNow(command));
        // A command that threw must not keep the next one waiting. Its own caller still gets the error.
        this.#lastCommand = outcome.catch(() => undefined);
        return outcome;
    }

    async #runNow(command: SealedCommand): Promise<Result<SealedOutcome>> {
        if (this.isLost) {
            return fail("unavailable", LOST_MESSAGE);
        }
        const startWord = this.parts.createWord();
        const startedMilliseconds = this.parts.clock.now().getTime();
        const outcome = await this.#executeOrLose(command, startWord);
        const elapsedSeconds = (this.parts.clock.now().getTime() - startedMilliseconds) / MILLISECONDS_PER_SECOND;
        const standardError = removeStartWord(outcome.standardError, startWord);
        if (outcome.isTimedOut || outcome.exitCode === null || standardError === null) {
            return this.#lose();
        }
        const count = await this.#countLeftovers();
        if (count === null || count.processCount > 0) {
            return this.#lose();
        }
        const isMemoryExceeded = count.memoryKillCount > this.#knownMemoryKillCount;
        this.#knownMemoryKillCount = count.memoryKillCount;
        return succeed({
            exitCode: outcome.exitCode,
            isMemoryExceeded,
            isOutputTruncated: outcome.isOutputTruncated,
            isTimedOut: elapsedSeconds >= command.limitSeconds,
            standardError,
            standardOutput: outcome.standardOutput,
        });
    }

    // Without an outcome nobody can tell what still runs, for example after the Mac's disk filled up.
    async #executeOrLose(command: SealedCommand, startWord: string): Promise<ProcessOutcome> {
        try {
            return await this.#execute(command, startWord);
        } catch (error) {
            this.isLost = true;
            throw error;
        }
    }

    #execute(command: SealedCommand, startWord: string): Promise<ProcessOutcome> {
        return this.parts.tool.run({
            arguments: buildExecArguments({
                command: sealCommand(command.command, startWord, command.limitSeconds),
                environment: command.environment ?? {},
                hasInput: command.input !== undefined || command.inputFile !== undefined,
                machineName: this.parts.name,
                user: command.user,
                workingDirectory: command.workingDirectory,
            }),
            input: command.input,
            inputFile: command.inputFile,
            keptOutput: command.keptOutput,
            outputFile: command.outputFile,
            outputLimitBytes: command.outputLimitBytes ?? DEFAULT_OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: (command.limitSeconds + OUTER_EXTRA_SECONDS) * MILLISECONDS_PER_SECOND,
        });
    }

    async #countLeftovers(): Promise<MachineCount | null> {
        const outcome = await this.parts.tool.run({
            arguments: buildExecArguments({
                command: [MACHINE_PROGRAMS.shell, "-c", CENSUS_SCRIPT],
                environment: {},
                hasInput: false,
                machineName: this.parts.name,
                user: "reviewer",
                workingDirectory: "/",
            }),
            outputLimitBytes: DEFAULT_OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: CENSUS_LIMIT_SECONDS * MILLISECONDS_PER_SECOND,
        });
        const match = outcome.exitCode === 0 ? CENSUS_PATTERN.exec(outcome.standardOutput) : null;
        return match === null ? null : { memoryKillCount: Number(match[2]), processCount: Number(match[1]) };
    }

    #lose(): Result<never> {
        this.isLost = true;
        return fail("unavailable", LOST_MESSAGE);
    }
}
