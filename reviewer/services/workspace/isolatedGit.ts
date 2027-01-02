import { fail, type Result, succeed } from "../../utils/result.ts";
import type { ProcessOutcome, ProcessRunner } from "../../utils/runProcess.ts";
import { SAFE_PATH } from "../../utils/safePath.ts";

/** How git is run for one job. */
export interface IsolatedGitOptions {
    /** The only transport git may use: "https" for GitHub, "file" for local dry runs. */
    allowedProtocol: "file" | "https";
    /** "Authorization: ..." header for the remote, passed in the environment, never as an argument. */
    authorizationHeader: string | null;
    gitDirectory: string;
    gitPath: string;
    homeDirectory: string;
    runProcess: ProcessRunner;
    timeoutMilliseconds: number;
}

// Every setting that could run code from the fetched repo is turned off here, so
// nothing in the change (hooks, filters, diff drivers, submodules, links) ever runs.
const LOCKED_SETTINGS: readonly string[] = [
    "core.fsmonitor=false",
    "core.hooksPath=/dev/null",
    "core.symlinks=false",
    "fetch.recurseSubmodules=false",
    "protocol.allow=never",
    "submodule.recurse=false",
    "transfer.fsckObjects=true",
];
// An argument that starts with it is an option, such as --work-tree=<folder>, and not the name of a git command.
const OPTION_PREFIX = "-";
// git's output for one diff can be large; past this the job stops reading it.
const OUTPUT_LIMIT_BYTES = 64 * 1024 * 1024;

function buildEnvironment(options: IsolatedGitOptions): Record<string, string> {
    const environment: Record<string, string> = {
        GIT_ALLOW_PROTOCOL: options.allowedProtocol,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_DIR: options.gitDirectory,
        GIT_TERMINAL_PROMPT: "0",
        HOME: options.homeDirectory,
        LANG: "C",
        PATH: SAFE_PATH,
    };
    if (options.authorizationHeader !== null) {
        environment.GIT_CONFIG_COUNT = "1";
        environment.GIT_CONFIG_KEY_0 = "http.extraHeader";
        environment.GIT_CONFIG_VALUE_0 = options.authorizationHeader;
    }
    return environment;
}

function buildSettingArguments(options: IsolatedGitOptions): string[] {
    const settings = [...LOCKED_SETTINGS, `protocol.${options.allowedProtocol}.allow=always`];
    return settings.flatMap((setting) => ["-c", setting]);
}

/** Runs git against one job's git folder with every code-running feature off. */
export class IsolatedGit {
    #options: IsolatedGitOptions;

    /** @param options The git folder, transport, credentials and limits for this job. */
    constructor(options: IsolatedGitOptions) {
        this.#options = options;
    }

    /**
     * Runs one git command.
     * @param commandArguments The git subcommand and its arguments. Before it, only options of the form --name=value may stand.
     * @param workingDirectory Where git runs. Only checkout needs the job folder.
     * @returns The output, or a failure that names the subcommand but never the credentials.
     */
    async run(commandArguments: readonly string[], workingDirectory: string): Promise<Result<ProcessOutcome>> {
        const outcome = await this.#options.runProcess({
            arguments: [...buildSettingArguments(this.#options), ...commandArguments],
            command: this.#options.gitPath,
            environment: buildEnvironment(this.#options),
            outputLimitBytes: OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: this.#options.timeoutMilliseconds,
            workingDirectory,
        });
        const subcommand = commandArguments.find((argument) => !argument.startsWith(OPTION_PREFIX)) ?? "";
        if (outcome.isTimedOut) {
            return fail("timeout", `git ${subcommand} timed out`);
        }
        if (outcome.spawnError !== null || outcome.exitCode !== 0) {
            return fail("unavailable", `git ${subcommand} failed with exit code ${String(outcome.exitCode)}`);
        }
        return succeed(outcome);
    }
}
