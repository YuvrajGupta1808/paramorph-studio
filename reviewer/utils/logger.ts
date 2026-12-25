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

/** A logger that drops everything, for commands whose output goes to a person. */
export const silentLogger: Logger = {
    error: () => undefined,
    info: () => undefined,
};
