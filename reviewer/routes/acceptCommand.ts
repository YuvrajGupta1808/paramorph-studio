import { acceptPullRequest } from "../services/review/acceptPullRequest.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { commitLockerFor } from "./commitLocker.ts";
import { parsePullRequestTarget } from "./parsePullRequestTarget.ts";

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
        const { pullRequestNumber, repository } = target.value;
        const accepted = await acceptPullRequest(pullRequestNumber, connected.value.gatewayFor(repository), context.terminal, commitLockerFor(context, repository));
        context.terminal.print(accepted.isOk ? "Accepted by the owner: the check passed and a comment says so." : accepted.error.message);
        return accepted.isOk ? EXIT_CODES.success : EXIT_CODES.failure;
    },
    usage: "accept <repo> <number>",
};
