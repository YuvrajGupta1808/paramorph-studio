import { acceptPullRequest } from "../services/review/acceptPullRequest.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { parsePullRequestTarget } from "./parsePullRequestTarget.ts";
import { pullRequestLockerFor } from "./pullRequestLocker.ts";

/** accept <repo> <number>: the owner approves a pull request by hand, in an interactive terminal only. */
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
        const acceptResult = await acceptPullRequest(pullRequestNumber, connected.value.gatewayFor(repository), context.terminal, pullRequestLockerFor(context, repository));
        context.terminal.print(acceptResult.isOk ? "Accepted by the owner: the approving review is posted." : acceptResult.error.message);
        return acceptResult.isOk ? EXIT_CODES.success : EXIT_CODES.failure;
    },
    usage: "accept <repo> <number>",
};
