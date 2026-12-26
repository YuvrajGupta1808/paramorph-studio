import { acquireFileLock } from "../utils/fileLock.ts";
import { type CommandContext, EXIT_CODES } from "./commandContext.ts";

/**
 * Runs a command body while holding a lock, so two runs never do the same work at once.
 * @param context The command context, for the terminal.
 * @param lockFile The run lock for a poll, or the pull request's lock for a review or an accept.
 * @param body The work to do.
 * @returns The body's exit code, or failure when the lock cannot be taken.
 */
export async function withFileLock(context: CommandContext, lockFile: string, body: () => Promise<number>): Promise<number> {
    const lock = await acquireFileLock(lockFile);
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
