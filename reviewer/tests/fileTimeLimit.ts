// Ends the process of a test file that something still holds open, such as the timer of a test that
// ran into its own time limit. `npm test` loads this file into every process. Node's --test-force-exit
// is no way to do that: it exits while results still wait to be written, and those are lost.
import { MILLISECONDS_PER_SECOND } from "../utils/timeUnits.ts";

// Four times the limit of one test in package.json, so that a file can go on after a test that hangs.
const FILE_LIMIT_SECONDS = 120;

/**
 * Starts the time limit of this process. It does not hold a process open that is done.
 * @param endProcess Called when the process still runs at the limit.
 */
export function startFileTimeLimit(endProcess: () => void): void {
    setTimeout(endProcess, FILE_LIMIT_SECONDS * MILLISECONDS_PER_SECOND).unref();
}

/** Says which file ran too long and ends its process with a failure, once its results so far are written. */
export function failFile(): void {
    process.stderr.write(`${process.argv[1]} did not end within ${FILE_LIMIT_SECONDS} seconds\n`, () => {
        // The results go to standard output, and an empty write calls back once all of them are out.
        process.stdout.write("", () => process.exit(1));
    });
}

// Node sets this variable in the process of each file, but not in the one that waits for them all.
if (process.env.NODE_TEST_CONTEXT !== undefined) {
    startFileTimeLimit(failFile);
}
