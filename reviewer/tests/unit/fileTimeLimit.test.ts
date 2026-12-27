import assert from "node:assert/strict";
import { test } from "node:test";
import { startFileTimeLimit } from "../fileTimeLimit.ts";

test("a test file that something holds open is ended after 120 seconds, and not before", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let endCount = 0;
    startFileTimeLimit(() => {
        endCount += 1;
    });

    t.mock.timers.tick(119_999);
    const earlyEndCount = endCount;
    t.mock.timers.tick(1);

    assert.deepEqual([earlyEndCount, endCount], [0, 1]);
});
