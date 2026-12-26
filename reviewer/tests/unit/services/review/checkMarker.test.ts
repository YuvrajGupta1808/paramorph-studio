import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCheckMarker, parseCheckMarker } from "../../../../services/review/checkMarker.ts";
import { BASE_COMMIT } from "../../../fakes/builders.ts";

test("a check marker reads back what was written", () => {
    const marker = { baseCommitId: BASE_COMMIT, isAccepted: true };

    assert.deepEqual(parseCheckMarker(formatCheckMarker(marker)), marker);
});

test("an external ID the reviewer did not write reads as no marker", () => {
    assert.equal(parseCheckMarker(""), null);
    assert.equal(parseCheckMarker("v2;base=abc"), null);
    assert.equal(parseCheckMarker("v1;head=abc"), null);
});
