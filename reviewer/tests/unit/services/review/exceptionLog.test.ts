import assert from "node:assert/strict";
import { test } from "node:test";
import { ExceptionLog } from "../../../../services/review/exceptionLog.ts";
import { RecordingLogger } from "../../../fakes/fakeServices.ts";

// A stack frame in one of the reviewer's own files.
const OWN_FRAME = `at readState (${new URL("../../../../services/state/stateStore.ts", import.meta.url).href}:1:2)`;

/** @returns An error with this stack. */
function createErrorWithStack(message: string, stack: string | undefined): Error {
    return Object.assign(new Error(message), { stack });
}

for (const [kind, exception, message] of [
    ["an error, with its first stack frame,", createErrorWithStack("a bug", "Error: a bug\n    at first (a.ts:1:2)\n    at second (b.ts:3:4)"), "a bug (at first (a.ts:1:2))"],
    ["an error from Node, with the first stack frame of the reviewer,", createErrorWithStack("a bug", `SyntaxError: a bug\n    at JSON.parse (<anonymous>)\n    ${OWN_FRAME}`), `a bug (${OWN_FRAME})`],
    ["an error of two lines, on one line,", createErrorWithStack("a bug\n  in two lines", "Error: a bug\n  in two lines\n    at first (a.ts:1:2)"), "a bug?  in two lines (at first (a.ts:1:2))"],
    ["an error with an escape sequence, as a plain mark,", createErrorWithStack("a\u001b[2Kbug", undefined), "a?[2Kbug"],
    ["an error, with its secrets masked,", createErrorWithStack("PASSWORD=correct-horse is wrong", "Error\n    at PASSWORD=correct-horse (a.ts:1:2)"), "PASSWORD=[masked secret] is wrong (at PASSWORD=[masked secret] (a.ts:1:2))"],
    ["an error without a stack", createErrorWithStack("a bug", undefined), "a bug"],
    ["something else", null, "unknown"],
] as const) {
    test(`${kind} is logged`, () => {
        const logger = new RecordingLogger();

        new ExceptionLog(logger).record("the review", exception);

        assert.deepEqual(logger.lines, [`error the review ended in an exception: ${message}`]);
    });
}

test("a log has exceptions once one was recorded", () => {
    const exceptionLog = new ExceptionLog(new RecordingLogger());
    const hadExceptions = exceptionLog.hasExceptions;

    exceptionLog.record("the review", new Error("a bug"));

    assert.deepEqual([hadExceptions, exceptionLog.hasExceptions], [false, true]);
});
