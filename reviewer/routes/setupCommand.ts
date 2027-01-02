import { homedir } from "node:os";
import { join } from "node:path";
import { PARAMORPH_REPOSITORIES } from "../models/paramorphRepositories.ts";
import { setupReviewer, type SetupServices } from "../services/install/setupReviewer.ts";
import { failOnDiskError } from "../utils/diskError.ts";
import { findExecutable } from "../utils/findExecutable.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";

/** setup: creates or updates everything the reviewer needs on this Mac. Run it from the repo. */
export const setupCommand: Command = {
    run: async (_commandArguments, context) => {
        const services: SetupServices = {
            appIdFromEnvironment: context.environment.PARAMORPH_REVIEWER_APP_ID,
            claudeSettingsFile: join(homedir(), ".claude", "settings.json"),
            createGateway: (settings, repository) => context.createGatewayFromSettings(settings, repository),
            findCommand: (name) => findExecutable(name, context.environment.PATH ?? ""),
            keyStore: context.keyStore,
            launchAgent: context.launchAgent,
            nodePath: process.execPath,
            nodeVersion: process.versions.node,
            paths: context.paths,
            repositories: PARAMORPH_REPOSITORIES,
            sourceDirectory: context.sourceDirectory,
            terminal: context.terminal,
        };
        // The error itself would show the whole path of the file, with the owner's home folder.
        const outcome = await failOnDiskError(() => setupReviewer(services), "a file or folder that setup needs");
        if (!outcome.isOk) {
            context.terminal.print(`Setup stopped: ${outcome.error.message}.`);
            return EXIT_CODES.failure;
        }
        context.terminal.print("Setup finished.");
        return EXIT_CODES.success;
    },
    usage: "setup",
};
