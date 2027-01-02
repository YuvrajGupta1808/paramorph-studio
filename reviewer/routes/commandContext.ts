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
    /** Builds the access to one repo on GitHub. */
    createGateway: (repository: RepositoryIdentity) => ReviewGateway;
    /** Builds what one review needs, around the repo's gateway. */
    createReviewServices: (gateway: ReviewGateway) => ReviewServices;
    settings: ReviewerSettings;
}

/** Everything a command can use. main.ts builds it. */
export interface CommandContext {
    clock: Clock;
    /** Reads the saved settings and builds the parts that need them. Fails when setup has not run, or when the settings file is damaged or cannot be read. */
    connect: () => Promise<Result<ConnectedServices>>;
    /** Builds a gateway from the settings passed in, for setup's installation check. */
    createGatewayFromSettings: (settings: ReviewerSettings, repository: RepositoryIdentity) => ReviewGateway;
    environment: Readonly<Record<string, string | undefined>>;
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
    /** Runs the command with the words typed after its name, and returns the exit code. */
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
