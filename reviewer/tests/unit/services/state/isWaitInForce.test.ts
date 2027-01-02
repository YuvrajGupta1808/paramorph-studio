import assert from "node:assert/strict";
import { test } from "node:test";
import { isWaitInForce } from "../../../../services/state/isWaitInForce.ts";

for (const [situation, limitedUntil, expected] of [
    ["cannot be read", "not a date", false],
    ["ends a moment later", "2026-12-25T12:00:00.001Z", true],
    ["ends exactly now", "2026-12-25T12:00:00.000Z", false],
    ["ended a moment ago", "2026-12-25T11:59:59.999Z", false],
    ["was never set", null, false],
] as const) {
    test(`a wait that ${situation} is ${expected ? "" : "not "}in force`, () => {
        const isInForce = isWaitInForce(limitedUntil, new Date("2026-12-25T12:00:00.000Z"));

        assert.equal(isInForce, expected);
    });
}
