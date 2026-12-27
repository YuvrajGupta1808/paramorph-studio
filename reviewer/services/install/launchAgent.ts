import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ProcessRunner } from "../../utils/runProcess.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

/** What the LaunchAgent runs. Every path is in the installed copy, never a repo. */
export interface LaunchAgentDefinition {
    entryFile: string;
    label: string;
    logFile: string;
    nodePath: string;
    path: string;
    workingDirectory: string;
}

const LAUNCHCTL_PATH = "/bin/launchctl";
// Exit codes launchctl bootout gives when the job is not loaded (seen on macOS 13 to 15). That is fine before a first install.
const NOT_LOADED_EXIT_CODES: readonly number[] = [3, 5, 36, 113];
const OUTPUT_LIMIT_BYTES = 64 * 1024;
/**
 * How often the LaunchAgent starts a poll. launchd never starts a job while its last run is still going,
 * and run.lock keeps a poll started by hand from running beside it.
 */
export const POLL_INTERVAL_SECONDS = 120;
const TIMEOUT_MILLISECONDS = 30_000;

function escapeXml(text: string): string {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function plistString(text: string): string {
    return `<string>${escapeXml(text)}</string>`;
}

/**
 * Writes the LaunchAgent's property list.
 * @param definition The installed entry file, Node's path and the log file.
 * @returns The plist XML. It polls every 2 minutes and runs the command "poll".
 */
export function renderLaunchAgent(definition: LaunchAgentDefinition): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        ${plistString(definition.path)}
    </dict>
    <key>Label</key>
    ${plistString(definition.label)}
    <key>ProcessType</key>
    <string>Background</string>
    <key>ProgramArguments</key>
    <array>
        ${plistString(definition.nodePath)}
        ${plistString(definition.entryFile)}
        <string>poll</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardErrorPath</key>
    ${plistString(definition.logFile)}
    <key>StandardOutPath</key>
    ${plistString(definition.logFile)}
    <key>StartInterval</key>
    <integer>${POLL_INTERVAL_SECONDS}</integer>
    <key>WorkingDirectory</key>
    ${plistString(definition.workingDirectory)}
</dict>
</plist>
`;
}

/** Installs, replaces and inspects the LaunchAgent with launchctl. */
export class LaunchAgentControl {
    #runProcess: ProcessRunner;
    #userId: number;

    /**
     * @param runProcess Runs launchctl.
     * @param userId The user's numeric ID, for the gui/<uid> domain.
     */
    constructor(runProcess: ProcessRunner, userId: number) {
        this.#runProcess = runProcess;
        this.#userId = userId;
    }

    /**
     * Writes the plist and loads it, replacing any older one.
     * @param plistFile Where the plist goes, in ~/Library/LaunchAgents.
     * @param definition What it runs.
     * @returns Success, or a failure when launchctl refused.
     */
    async install(plistFile: string, definition: LaunchAgentDefinition): Promise<Result<void>> {
        await mkdir(dirname(plistFile), { recursive: true });
        await mkdir(dirname(definition.logFile), { recursive: true });
        await writeFile(plistFile, renderLaunchAgent(definition));
        const removed = await this.#launchctl(["bootout", `gui/${this.#userId}/${definition.label}`]);
        if (removed.exitCode !== 0 && !NOT_LOADED_EXIT_CODES.includes(removed.exitCode ?? -1)) {
            return fail("rejected", `launchctl bootout failed with exit code ${String(removed.exitCode)}`);
        }
        const loaded = await this.#launchctl(["bootstrap", `gui/${this.#userId}`, plistFile]);
        return loaded.exitCode === 0 ? succeed(undefined) : fail("rejected", `launchctl bootstrap failed with exit code ${String(loaded.exitCode)}`);
    }

    /**
     * @param label The LaunchAgent's label.
     * @returns True when launchd has the job loaded.
     */
    async isLoaded(label: string): Promise<boolean> {
        const outcome = await this.#launchctl(["print", `gui/${this.#userId}/${label}`]);
        return outcome.exitCode === 0;
    }

    async #launchctl(commandArguments: string[]) {
        return this.#runProcess({
            arguments: commandArguments,
            command: LAUNCHCTL_PATH,
            environment: {},
            outputLimitBytes: OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: TIMEOUT_MILLISECONDS,
            workingDirectory: "/",
        });
    }
}
