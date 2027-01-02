import assert from "node:assert/strict";
import { test } from "node:test";
import { DIFF_LIMIT_BYTES, truncateDiff } from "../../../../services/workspace/jobWorkspace.ts";

test("a diff at the limit is kept whole", () => {
    const diff = "x".repeat(DIFF_LIMIT_BYTES);

    assert.deepEqual(truncateDiff(diff), { diff, isTruncated: false });
});

test("a diff one byte past the limit is cut and marked as cut", () => {
    const cut = truncateDiff("x".repeat(DIFF_LIMIT_BYTES + 1));

    assert.deepEqual([cut.diff.length, cut.isTruncated], [DIFF_LIMIT_BYTES, true]);
});
