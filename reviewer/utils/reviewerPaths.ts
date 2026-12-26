import { join } from "node:path";

const APPLICATION_FOLDER = "claude-reviewer";
const LAUNCH_AGENT_LABEL = "com.paramorph.claude-reviewer";

/** Where the reviewer keeps its files on this Mac. None of them is inside a repo. */
export interface ReviewerPaths {
    applicationDirectory: string;
    installDirectory: string;
    launchAgentFile: string;
    launchAgentLabel: string;
    launcherFile: string;
    lockFile: string;
    logFile: string;
    settingsFile: string;
    stateFile: string;
    /** Held for a moment by each change of the state. */
    stateLockFile: string;
}

/**
 * Works out every path the reviewer uses.
 * @param homeDirectory The user's home folder.
 * @returns The reviewer's paths under ~/Library.
 */
export function reviewerPathsFor(homeDirectory: string): ReviewerPaths {
    const library = join(homeDirectory, "Library");
    const applicationDirectory = join(library, "Application Support", APPLICATION_FOLDER);
    return {
        applicationDirectory,
        installDirectory: join(applicationDirectory, "app"),
        launchAgentFile: join(library, "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
        launchAgentLabel: LAUNCH_AGENT_LABEL,
        launcherFile: join(applicationDirectory, "bin", APPLICATION_FOLDER),
        lockFile: join(applicationDirectory, "run.lock"),
        logFile: join(library, "Logs", APPLICATION_FOLDER, "poll.log"),
        settingsFile: join(applicationDirectory, "settings.json"),
        stateFile: join(applicationDirectory, "state.json"),
        stateLockFile: join(applicationDirectory, "state.lock"),
    };
}
