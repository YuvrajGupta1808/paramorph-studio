import { homedir } from "node:os";
import { join } from "node:path";
import { PARAMORPH_REPOSITORIES } from "../models/paramorphRepositories.ts";
import { setupReviewer } from "../services/install/setupReviewer.ts";
import { findExecutable } from "../utils/findExecutable.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";

/** setup: creates or updates everything the reviewer needs on this Mac. Run it from the repo. */
export const setupCommand: Command = {
    run: async (_commandArguments, context) => {
        const outcome = await setupReviewer({
            appIdFromEnvironment: context.environment.PARAMORPH_REVIEWER_APP_ID,
            claudeSettingsFile: join(homedir(), ".claude", "settings.json"),
            findCommand: (name) => findExecutable(name, context.environment.PATH ?? ""),
            gatewayFor: (settings, repository) => context.gatewayForSettings(settings, repository),
            keyStore: context.keyStore,
            launchAgent: context.launchAgent,
            nodePath: process.execPath,
            nodeVersion: process.versions.node,
            paths: context.paths,
            repositories: PARAMORPH_REPOSITORIES,
            sourceDirectory: context.sourceDirectory,
            terminal: context.terminal,
        });
        if (!outcome.isOk) {
            context.terminal.print(`Setup stopped: ${outcome.error.message}.`);
            return EXIT_CODES.failure;
        }
        context.terminal.print("Setup finished.");
        return EXIT_CODES.success;
    },
    usage: "setup",
};
