import { PARAMORPH_REPOSITORIES } from "../models/paramorphRepositories.ts";
import { pollRepositories } from "../services/review/pollRepositories.ts";
import { logUntakenLock } from "../utils/fileLock.ts";
import { type Command, type CommandContext, type ConnectedServices, EXIT_CODES } from "./commandContext.ts";
import { commitLockerFor } from "./commitLocker.ts";

// Run it while holding the run lock.
async function runPoll(context: CommandContext, { gatewayFor, reviewServicesFor }: ConnectedServices): Promise<number> {
    const summary = await pollRepositories({
        clock: context.clock,
        commitLockerFor: (repository) => commitLockerFor(context, repository),
        gatewayFor,
        loadState: () => context.stateStore.load(),
        logger: context.logger,
        recordPoll: (text) => context.stateStore.recordPoll(text),
        repositories: PARAMORPH_REPOSITORIES,
        reviewServicesFor,
    });
    if (!summary.isOk) {
        context.logger.error(`not polled: ${summary.error.message}`);
        return EXIT_CODES.failure;
    }
    context.logger.info(summary.value);
    return EXIT_CODES.success;
}

/** poll: one pass over every repo. The LaunchAgent runs this every 2 minutes. */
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
