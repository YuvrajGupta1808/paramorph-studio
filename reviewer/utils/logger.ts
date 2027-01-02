import type { Result } from "./result.ts";

/**
 * Writes one line per event. Callers pass IDs, never tokens, keys, request bodies,
 * file contents or review text.
 */
export interface Logger {
    /**
     * Writes a line about something that went wrong.
     * @param message What went wrong.
     */
    error(message: string): void;
    /**
     * Writes a line about a normal event.
     * @param message What happened.
     */
    info(message: string): void;
}

/**
 * Builds a logger that writes time-stamped lines to standard error, which the LaunchAgent sends to its log file.
 * @param now Tells the time for each line.
 * @returns The logger.
 */
export function createStandardErrorLogger(now: () => Date): Logger {
    const write = (level: string, message: string) => {
        process.stderr.write(`${now().toISOString()} ${level} ${message}\n`);
    };
    return {
        error: (message) => write("error", message),
        info: (message) => write("info", message),
    };
}

/**
 * Builds a logger that starts every line with a name.
 * @param logger Writes the lines.
 * @param name What the lines are about, for example paramorph-core#12.
 * @returns The logger.
 */
export function createNamedLogger(logger: Logger, name: string): Logger {
    return {
        error: (message) => logger.error(`${name}: ${message}`),
        info: (message) => logger.info(`${name}: ${message}`),
    };
}

/**
 * Logs a step that failed and that the caller goes on without. What was not updated stays as it
 * was, which never approves anything. What could not be read is left out of the work that follows.
 * @param logger Where the line goes.
 * @param result How the step ended.
 * @param action What was tried, for example "clear the overloads".
 */
export function logIfFailed(logger: Logger, result: Result<unknown>, action: string): void {
    if (!result.isOk) {
        logger.error(`could not ${action}: ${result.error.message}`);
    }
}
