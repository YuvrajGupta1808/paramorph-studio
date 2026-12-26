import { PARAMORPH_REPOSITORIES } from "../models/paramorphRepositories.ts";
import { pollRepositories } from "../services/review/pollRepositories.ts";
import { acquireFileLock } from "../utils/fileLock.ts";
import { pullRequestLockFileFor } from "../utils/reviewerPaths.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { withFileLock } from "./withFileLock.ts";

/** poll: one pass over every repo. The LaunchAgent runs this every 2 minutes. */
export const pollCommand: Command = {
    run: async (_commandArguments, context) => {
        const connected = await context.connect();
        if (!connected.isOk) {
            context.logger.error(`poll skipped: ${connected.error.message}`);
            return EXIT_CODES.failure;
        }
        return withFileLock(context, context.paths.lockFile, async () => {
            const summary = await pollRepositories({
                clock: context.clock,
                gatewayFor: connected.value.gatewayFor,
                loadState: () => context.stateStore.load(),
                lockPullRequest: (repository, number) => acquireFileLock(pullRequestLockFileFor(context.paths, repository, number)),
                logger: context.logger,
                recordPoll: (text) => context.stateStore.recordPoll(text),
                repositories: PARAMORPH_REPOSITORIES,
                reviewServicesFor: connected.value.reviewServicesFor,
            });
            context.logger.info(summary);
            return EXIT_CODES.success;
        });
    },
    usage: "poll",
};
