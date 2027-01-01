import type { RepositoryIdentity } from "../models/repositoryIdentity.ts";
import type { ReviewerSettings } from "../models/reviewerSettings.ts";
import type { ReviewGateway } from "../models/reviewGateway.ts";
import type { AppKeyStore } from "../services/install/keychain.ts";
import type { LaunchAgentControl } from "../services/install/launchAgent.ts";
import type { PollServices } from "../services/review/pollRepositories.ts";
import type { ReviewServices } from "../services/review/reviewPullRequest.ts";
import type { StateStore } from "../services/state/stateStore.ts";
import type { Clock } from "../utils/clock.ts";
import type { FileLocker } from "../utils/fileLock.ts";
import type { Logger } from "../utils/logger.ts";
import type { Result } from "../utils/result.ts";
import type { ReviewerPaths } from "../utils/reviewerPaths.ts";
import type { ProcessRunner } from "../utils/runProcess.ts";
import type { Terminal } from "../utils/terminal.ts";

/** The parts that need the saved settings and the App key, built once setup has run. */
export interface ConnectedServices {
    gatewayFor: (repository: RepositoryIdentity) => ReviewGateway;
    reviewServicesFor: (gateway: ReviewGateway) => ReviewServices;
    settings: ReviewerSettings;
}

/** Everything a command can use. main.ts builds it. */
export interface CommandContext {
    clock: Clock;
    connect: () => Promise<Result<ConnectedServices>>;
    environment: Readonly<Record<string, string | undefined>>;
    /** Builds a gateway from settings that are not saved yet, for setup's installation check. */
    gatewayForSettings: (settings: ReviewerSettings, repository: RepositoryIdentity) => ReviewGateway;
    keyStore: AppKeyStore;
    launchAgent: LaunchAgentControl;
    logger: Logger;
    paths: ReviewerPaths;
    runProcess: ProcessRunner;
    /** The wait between two rounds of a poll. */
    sleep: PollServices["sleep"];
    /** The folder main.ts runs from: the repo's reviewer/ for setup, the installed copy otherwise. */
    sourceDirectory: string;
    stateStore: StateStore;
    takeFileLock: FileLocker;
    terminal: Terminal;
}

/** One command: it reads its arguments, calls one service and prints the result. */
export interface Command {
    run: (commandArguments: readonly string[], context: CommandContext) => Promise<number>;
    /** How the command is typed. Only its name means that it takes no arguments, and then every argument is refused. */
    usage: string;
}

/** Exit codes every command uses. */
export const EXIT_CODES = {
    failure: 1,
    success: 0,
    usage: 2,
} as const;
