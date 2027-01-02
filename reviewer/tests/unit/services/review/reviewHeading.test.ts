import assert from "node:assert/strict";
import { test } from "node:test";
import { formatReviewHeading, readReviewHeadline } from "../../../../services/review/reviewHeading.ts";

for (const [description, lineEnd] of [["as it was written", "\n"], ["with the line ends that GitHub may use", "\r\n"]] as const) {
    test(`a headline with a colon is read back from a review ${description}`, () => {
        const body = [formatReviewHeading("waiting: 2 parts"), "", "## Paramorph Code Reviewer: a later line"].join(lineEnd);

        assert.equal(readReviewHeadline(body), "waiting: 2 parts");
    });
}

test("a headline starts with a small letter after the reviewer's name", () => {
    assert.equal(formatReviewHeading("Accepted by the owner"), "## Paramorph Code Reviewer: accepted by the owner");
});

test("a headline is read back from a review from before the rename", () => {
    assert.equal(readReviewHeadline("## Claude reviewer: Waiting for the owner\n\n- A reason."), "Waiting for the owner");
});

for (const body of ["", "Some text\n## Paramorph Code Reviewer: approved"]) {
    test(`a review that starts with ${body === "" ? "nothing" : "other text"} has no headline`, () => {
        assert.equal(readReviewHeadline(body), "a review without a headline");
    });
}
