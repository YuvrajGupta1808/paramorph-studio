import { acceptPullRequest } from "../services/review/acceptPullRequest.ts";
import { pullRequestLockFileFor } from "../utils/reviewerPaths.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { parsePullRequestTarget } from "./parsePullRequestTarget.ts";
import { withFileLock } from "./withFileLock.ts";

/** accept <repo> <number>: the owner passes the check by hand, in an interactive terminal only. */
export const acceptCommand: Command = {
    run: async (commandArguments, context) => {
        if (!context.terminal.isInteractive()) {
            context.terminal.print("accept works only in an interactive terminal.");
            return EXIT_CODES.failure;
        }
        const target = parsePullRequestTarget(commandArguments[0], commandArguments[1]);
        if (!target.isOk) {
            context.terminal.print(`${target.error.message}. Usage: ${acceptCommand.usage}`);
            return EXIT_CODES.usage;
        }
        const connected = await context.connect();
        if (!connected.isOk) {
            context.terminal.print(connected.error.message);
            return EXIT_CODES.failure;
        }
        return withFileLock(context, pullRequestLockFileFor(context.paths, target.value.repository, target.value.pullRequestNumber), async () => {
            const gateway = connected.value.gatewayFor(target.value.repository);
            const { lockCommit } = connected.value.reviewServicesFor(gateway);
            const accepted = await acceptPullRequest(target.value.pullRequestNumber, gateway, context.terminal, lockCommit);
            context.terminal.print(accepted.isOk ? "Accepted by the owner: the check passed and a comment says so." : accepted.error.message);
            return accepted.isOk ? EXIT_CODES.success : EXIT_CODES.failure;
        });
    },
    usage: "accept <repo> <number>",
};
