import { join } from "node:path";
import type { RepositoryIdentity } from "../models/repositoryIdentity.ts";

const APPLICATION_FOLDER = "claude-reviewer";
/** The folder of the short command, inside the home folder. */
export const COMMAND_FOLDER = ".local/bin";
/** What the owner types to run the reviewer. The Claude Code deny rules are built from it. */
export const COMMAND_NAME = "claude-reviewer";
const LAUNCH_AGENT_LABEL = "com.paramorph.claude-reviewer";

/** Where the reviewer keeps its files on this Mac. None of them is inside a repo. */
export interface ReviewerPaths {
    /** The short command, a link to the launcher. */
    commandFile: string;
    installDirectory: string;
    launchAgentFile: string;
    launchAgentLabel: string;
    launcherFile: string;
    /** Held by a poll, so only one runs at a time. */
    lockFile: string;
    /** Holds the locks of pull requests and the one of the sealed machine. */
    locksDirectory: string;
    logFile: string;
    /** Holds the Linux programs that a sealed machine gets. The Mac never runs them. */
    machineProgramsDirectory: string;
    /** Held while a sealed machine is open, because the Mac has room for one. */
    sealedMachineLockFile: string;
    settingsFile: string;
    stateFile: string;
    /** Held for a moment by each change of the state. */
    stateLockFile: string;
}

/**
 * Works out every path the reviewer uses.
 * @param homeDirectory The user's home folder.
 * @returns The reviewer's paths under ~/Library, and the short command in ~/.local/bin.
 */
export function buildReviewerPaths(homeDirectory: string): ReviewerPaths {
    const library = join(homeDirectory, "Library");
    const applicationDirectory = join(library, "Application Support", APPLICATION_FOLDER);
    return {
        commandFile: join(homeDirectory, COMMAND_FOLDER, COMMAND_NAME),
        installDirectory: join(applicationDirectory, "app"),
        launchAgentFile: join(library, "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`),
        launchAgentLabel: LAUNCH_AGENT_LABEL,
        launcherFile: join(applicationDirectory, "bin", COMMAND_NAME),
        lockFile: join(applicationDirectory, "run.lock"),
        locksDirectory: join(applicationDirectory, "locks"),
        logFile: join(library, "Logs", APPLICATION_FOLDER, "poll.log"),
        machineProgramsDirectory: join(applicationDirectory, "machine"),
        sealedMachineLockFile: join(applicationDirectory, "locks", "sealed-machine.lock"),
        settingsFile: join(applicationDirectory, "settings.json"),
        stateFile: join(applicationDirectory, "state.json"),
        stateLockFile: join(applicationDirectory, "state.lock"),
    };
}

/**
 * Works out where the lock of one pull request lives. A poll, a review and an accept all take it.
 * @param paths The reviewer's paths.
 * @param repository The repo.
 * @param pullRequestNumber The pull request.
 * @returns The lock's path.
 */
export function buildPullRequestLockPath(paths: ReviewerPaths, repository: RepositoryIdentity, pullRequestNumber: number): string {
    return join(paths.locksDirectory, `${repository.name}-${pullRequestNumber}.lock`);
}
