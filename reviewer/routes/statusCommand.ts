import { readStatus } from "../services/install/readStatus.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";

/** status: how the reviewer stands. Never prints the key. */
export const statusCommand: Command = {
    run: async (_commandArguments, context) => {
        const lines = await readStatus({
            clock: context.clock,
            keyStore: context.keyStore,
            launchAgent: context.launchAgent,
            loadState: () => context.stateStore.load(),
            paths: context.paths,
        });
        context.terminal.print(lines.join("\n"));
        return EXIT_CODES.success;
    },
    usage: "status",
};
