import { setTimeout as sleep } from "node:timers/promises";
import { PARAMORPH_REPOSITORIES } from "../models/paramorphRepositories.ts";
import { pollRepositories } from "../services/review/pollRepositories.ts";
import { logUntakenLock } from "../utils/fileLock.ts";
import { type Command, type CommandContext, type ConnectedServices, EXIT_CODES } from "./commandContext.ts";
import { pullRequestLockerFor } from "./pullRequestLocker.ts";

// Run it while holding the run lock.
async function runPoll(context: CommandContext, { gatewayFor, reviewServicesFor }: ConnectedServices): Promise<number> {
    const { hasFailed, summary } = await pollRepositories({
        clock: context.clock,
        gatewayFor,
        loadState: () => context.stateStore.load(),
        logger: context.logger,
        pullRequestLockerFor: (repository) => pullRequestLockerFor(context, repository),
        recordPoll: (text) => context.stateStore.recordPoll(text),
        repositories: PARAMORPH_REPOSITORIES,
        reviewServicesFor,
        sleep: (milliseconds, signal) => sleep(milliseconds, undefined, { signal }),
    });
    context.logger[hasFailed ? "error" : "info"](summary);
    return hasFailed ? EXIT_CODES.failure : EXIT_CODES.success;
}

/** poll: reviews what waits in every repo, until no review runs. The LaunchAgent starts it every 2 minutes unless it still runs. */
export const pollCommand: Command = {
    run: async (_commandArguments, context) => {
        const connected = await context.connect();
        if (!connected.isOk) {
            context.logger.error(`poll skipped: ${connected.error.message}`);
            return EXIT_CODES.failure;
        }
        const lock = await context.takeFileLock(context.paths.lockFile);
        if (!lock.isOk) {
            logUntakenLock(context.logger, lock.error, "poll not started");
            return EXIT_CODES.failure;
        }
        return runPoll(context, connected.value).finally(lock.value);
    },
    usage: "poll",
};
