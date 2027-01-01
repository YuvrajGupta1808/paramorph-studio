import assert from "node:assert/strict";
import { test } from "node:test";
import { shortenCommitId } from "../../../utils/commitId.ts";

test("a short commit ID is its first seven characters", () => {
    const commitId = "0123456789abcdef0123456789abcdef01234567";

    const shortId = shortenCommitId(commitId);

    assert.equal(shortId, "0123456");
});
