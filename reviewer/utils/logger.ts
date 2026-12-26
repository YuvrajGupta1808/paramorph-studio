import type { Result, ReviewerError } from "./result.ts";

/**
 * Writes one line per event. Callers pass IDs, never tokens, keys, request bodies,
 * file contents or review text.
 */
export interface Logger {
    error(message: string): void;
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
 * Logs an update that failed. What was not updated stays as it was, which never passes a check.
 * @param logger Where the line goes.
 * @param result How the update ended.
 * @param action What was tried, for example "fail the check".
 */
export function logIfFailed(logger: Logger, result: Result<unknown>, action: string): void {
    if (!result.isOk) {
        logger.error(`could not ${action}: ${result.error.message}`);
    }
}

/**
 * Logs a lock that was not taken: as info while another run holds it, which is no error, and as an
 * error when its file cannot be used.
 * @param logger Where the line goes.
 * @param consequence What is not done without the lock.
 * @param error Why the lock was not taken.
 */
export function logUntakenLock(logger: Logger, consequence: string, error: ReviewerError): void {
    const level = error.category === "held" ? "info" : "error";
    logger[level](`${consequence}: ${error.message}`);
}
