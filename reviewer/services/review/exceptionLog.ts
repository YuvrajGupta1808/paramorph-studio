import type { Logger } from "../../utils/logger.ts";
import { maskSecrets, maskSecretsInName } from "../../utils/maskSecrets.ts";
import { toPrintableLine } from "../../utils/printableText.ts";

// How V8 names the reviewer's own files in a stack.
const REVIEWER_URL = new URL("../../", import.meta.url).href;

// How V8 starts each line of a stack that names a place in the code.
const STACK_FRAME_PREFIX = "    at ";

// An error thrown inside Node has Node's own frames first, and those do not say where the reviewer went wrong.
function findRevealingFrame(stack: string): string | undefined {
    const frames = stack.split("\n").filter((line) => line.startsWith(STACK_FRAME_PREFIX));
    return (frames.find((frame) => frame.includes(REVIEWER_URL)) ?? frames[0])?.trim();
}

// One stack frame says where the bug is. The log holds one line per event.
// The message can quote what the code was working on, so it is masked.
function describeException(exception: unknown): string {
    if (!(exception instanceof Error)) {
        return "unknown";
    }
    const frame = findRevealingFrame(exception.stack ?? "");
    const message = maskSecrets(exception.message);
    return toPrintableLine(frame === undefined ? message : `${message} (${maskSecretsInName(frame)})`);
}

/** Records the exceptions that a poll survives. Each one is a bug. */
export class ExceptionLog {
    #hasExceptions = false;
    #logger: Logger;

    /** @param logger Where the lines go. */
    constructor(logger: Logger) {
        this.#logger = logger;
    }

    /** True once an exception was recorded. */
    get hasExceptions(): boolean {
        return this.#hasExceptions;
    }

    /**
     * Logs an exception with its place in the code.
     * @param event What ended, for example "the start of reviews".
     * @param exception What was thrown.
     */
    record(event: string, exception: unknown): void {
        this.#hasExceptions = true;
        this.#logger.error(`${event} ended in an exception: ${describeException(exception)}`);
    }
}
