import { acquireFileLock } from "../utils/fileLock.ts";
import { type CommandContext, EXIT_CODES } from "./commandContext.ts";

/**
 * Runs a command body while holding the one run lock, so a poll, a review and an accept never overlap.
 * @param context The command context, for the lock's path and the terminal.
 * @param body The work to do.
 * @returns The body's exit code, or failure when another run holds the lock.
 */
export async function withRunLock(context: CommandContext, body: () => Promise<number>): Promise<number> {
    const lock = await acquireFileLock(context.paths.lockFile);
    if (!lock.isOk) {
        context.terminal.print(`Not started: ${lock.error.message}.`);
        return EXIT_CODES.failure;
    }
    try {
        return await body();
    } finally {
        await lock.value();
    }
}
