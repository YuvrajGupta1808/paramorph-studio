// Claude reviewer's entry point. It only wires the parts together; see README.md.
import { randomBytes } from "node:crypto";
import { homedir, tmpdir, uptime } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import type { RepositoryIdentity } from "./models/repositoryIdentity.ts";
import type { ReviewerSettings } from "./models/reviewerSettings.ts";
import type { ReviewGateway } from "./models/reviewGateway.ts";
import type { CommandContext, ConnectedServices } from "./routes/commandContext.ts";
import { runCommand } from "./routes/commandTable.ts";
import { ClaudeCodeReviewer } from "./services/claude/claudeCodeReviewer.ts";
import { GitHubApiClient } from "./services/github/githubApiClient.ts";
import { GitHubReviewGateway } from "./services/github/githubReviewGateway.ts";
import { InstallationTokens } from "./services/github/installationTokens.ts";
import { AppKeyStore } from "./services/install/keychain.ts";
import { LaunchAgentControl } from "./services/install/launchAgent.ts";
import type { ReviewServices } from "./services/review/reviewPullRequest.ts";
import { loadSettings } from "./services/state/settingsStore.ts";
import { StateStore } from "./services/state/stateStore.ts";
import { createWorkspaceOpener } from "./services/workspace/jobWorkspace.ts";
import { systemClock } from "./utils/clock.ts";
import { acquireFileLock, calculateLastStartMilliseconds, type FileLocker, waitForFileLock } from "./utils/fileLock.ts";
import { createStandardErrorLogger } from "./utils/logger.ts";
import { commitLockFileFor, reviewerPathsFor } from "./utils/reviewerPaths.ts";
import { type Result, succeed } from "./utils/result.ts";
import { killRunningProcessesOnExit, runProcess } from "./utils/runProcess.ts";
import { processTerminal } from "./utils/terminal.ts";

const API_ATTEMPT_LIMIT = 4;
const API_BASE_URL = "https://api.github.com";
const API_RETRY_DELAY_MILLISECONDS = 2000;
const API_TIMEOUT_MILLISECONDS = 30_000;
// Dry runs at max effort took up to 21 seconds a turn. The 60-turn limit at that pace is 21
// minutes, so the timeout stops a run only after the turn limit would have. The longest review
// of a real pull request took 801 seconds, measured under the old limit of 15 minutes.
const CLAUDE_TIMEOUT_MILLISECONDS = 25 * 60 * 1000;
const FENCE_BYTES = 12;
const GIT_TIMEOUT_MILLISECONDS = 10 * 60 * 1000;
// security needs these to find the login Keychain.
const KEYCHAIN_ENVIRONMENT_NAMES: readonly string[] = ["HOME", "LOGNAME", "USER"];

const userId = process.getuid?.();
if (userId === undefined) {
    throw new Error("Claude reviewer runs on macOS only");
}
const paths = reviewerPathsFor(homedir());
const logger = createStandardErrorLogger(() => systemClock.now());
const takeFileLock: FileLocker = (lockFile) => acquireFileLock(lockFile, calculateLastStartMilliseconds(systemClock.now(), uptime()), logger);
const stateStore = new StateStore(paths.stateFile, systemClock, () => waitForFileLock(() => takeFileLock(paths.stateLockFile), pause));
const keyStore = new AppKeyStore(
    runProcess,
    Object.fromEntries(KEYCHAIN_ENVIRONMENT_NAMES.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]))),
);
const api = new GitHubApiClient({
    attemptLimit: API_ATTEMPT_LIMIT,
    baseUrl: API_BASE_URL,
    fetchFunction: fetch,
    retryDelayMilliseconds: API_RETRY_DELAY_MILLISECONDS,
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    timeoutMilliseconds: API_TIMEOUT_MILLISECONDS,
});

function gatewayFactory(settings: ReviewerSettings): (repository: RepositoryIdentity) => ReviewGateway {
    const tokens = new InstallationTokens({ api, appId: settings.appId, clock: systemClock, readPrivateKey: () => keyStore.readKey() });
    return (repository) => new GitHubReviewGateway({ api, appId: settings.appId, clock: systemClock, repository, tokens });
}

function reviewServicesFactory(settings: ReviewerSettings): (gateway: ReviewGateway) => ReviewServices {
    const claude = new ClaudeCodeReviewer({ claudePath: settings.claudePath, parentEnvironment: process.env, runProcess, timeoutMilliseconds: CLAUDE_TIMEOUT_MILLISECONDS });
    const openWorkspace = createWorkspaceOpener({ allowedProtocol: "https", gitPath: settings.gitPath, rootDirectory: tmpdir(), runProcess, timeoutMilliseconds: GIT_TIMEOUT_MILLISECONDS });
    return (gateway) => ({
        claude,
        clock: systemClock,
        createFence: () => randomBytes(FENCE_BYTES).toString("hex"),
        gateway,
        ledger: stateStore,
        lockCommit: (commitId) => takeFileLock(commitLockFileFor(paths, gateway.repository, commitId)),
        logger,
        openWorkspace,
    });
}

async function connect(): Promise<Result<ConnectedServices>> {
    const settings = await loadSettings(paths.settingsFile);
    if (!settings.isOk) {
        return settings;
    }
    return succeed({ gatewayFor: gatewayFactory(settings.value), reviewServicesFor: reviewServicesFactory(settings.value), settings: settings.value });
}

const context: CommandContext = {
    clock: systemClock,
    connect,
    environment: process.env,
    gatewayForSettings: (settings, repository) => gatewayFactory(settings)(repository),
    keyStore,
    launchAgent: new LaunchAgentControl(runProcess, userId),
    logger,
    paths,
    runProcess,
    sourceDirectory: import.meta.dirname,
    stateStore,
    takeFileLock,
    terminal: processTerminal,
};

killRunningProcessesOnExit();
process.exitCode = await runCommand(process.argv.slice(2), context);
