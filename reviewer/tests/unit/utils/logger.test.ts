import assert from "node:assert/strict";
import { test } from "node:test";
import { createStandardErrorLogger } from "../../../utils/logger.ts";

test("a log line holds the time, the level and the message, on standard error", (t) => {
    const written: string[] = [];
    const write = t.mock.method(process.stderr, "write", (line: string) => written.push(line) > 0);
    const logger = createStandardErrorLogger(() => new Date("2026-12-25T12:00:00Z"));

    logger.info("polled");
    logger.error("failed");
    write.mock.restore();

    assert.deepEqual(written, ["2026-12-25T12:00:00.000Z info polled\n", "2026-12-25T12:00:00.000Z error failed\n"]);
});
