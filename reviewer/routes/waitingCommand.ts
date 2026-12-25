import { PARAMORPH_REPOSITORIES } from "../models/paramorphRepositories.ts";
import { listWaiting } from "../services/review/listWaiting.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";

/** waiting: the pull requests whose check waits for the owner, and approved ones an open thread holds. */
export const waitingCommand: Command = {
    run: async (_commandArguments, context) => {
        const connected = await context.connect();
        if (!connected.isOk) {
            context.terminal.print(connected.error.message);
            return EXIT_CODES.failure;
        }
        const list = await listWaiting(PARAMORPH_REPOSITORIES, connected.value.gatewayFor);
        context.terminal.print(list.waiting.length === 0 ? "No check waits for you." : `Waiting for you:\n${list.waiting.join("\n")}`);
        if (list.heldByThreads.length > 0) {
            context.terminal.print(`\nApproved, but an open comment thread holds the merge:\n${list.heldByThreads.join("\n")}`);
        }
        for (const error of list.errors) {
            context.terminal.print(`Could not read ${error}`);
        }
        return list.errors.length === 0 ? EXIT_CODES.success : EXIT_CODES.failure;
    },
    usage: "waiting",
};
