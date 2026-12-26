import { join } from "node:path";
import type { RepositoryIdentity } from "../models/repositoryIdentity.ts";

const APPLICATION_FOLDER = "claude-reviewer";
const LAUNCH_AGENT_LABEL = "com.paramorph.claude-reviewer";

/** Where the reviewer keeps its files on this Mac. None of them is inside a repo. */
export interface ReviewerPaths {
    applicationDirectory: string;
    installDirectory: string;
    launchAgentFile: string;
    launchAgentLabel: string;
    launcherFile: string;
    /** Held by a poll, so only one runs at a time. */
    lockFile: string;
    /** Holds one lock for each pull request at work and one for each head commit at work. */
    locksDirectory: string;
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
        locksDirectory: join(applicationDirectory, "locks"),
        logFile: join(library, "Logs", APPLICATION_FOLDER, "poll.log"),
        settingsFile: join(applicationDirectory, "settings.json"),
        stateFile: join(applicationDirectory, "state.json"),
        stateLockFile: join(applicationDirectory, "state.lock"),
    };
}

/**
 * Works out where one pull request's lock lives. A poll, a review and an accept all take it.
 * @param paths The reviewer's paths.
 * @param repository The repo.
 * @param pullRequestNumber The pull request.
 * @returns The lock's path.
 */
export function pullRequestLockFileFor(paths: ReviewerPaths, repository: RepositoryIdentity, pullRequestNumber: number): string {
    return join(paths.locksDirectory, `${repository.name}-${pullRequestNumber}.lock`);
}

/**
 * Works out where the lock of one head commit lives. Every review and accept takes it, because two pull
 * requests with the same head commit share its check.
 * @param paths The reviewer's paths.
 * @param repository The repo.
 * @param commitId The head commit.
 * @returns The lock's path.
 */
export function commitLockFileFor(paths: ReviewerPaths, repository: RepositoryIdentity, commitId: string): string {
    return join(paths.locksDirectory, `${repository.name}-${commitId}.lock`);
}
