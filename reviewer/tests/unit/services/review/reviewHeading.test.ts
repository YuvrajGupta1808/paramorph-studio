import assert from "node:assert/strict";
import { test } from "node:test";
import { formatReviewHeading, readReviewHeadline } from "../../../../services/review/reviewHeading.ts";

for (const [description, lineEnd] of [["as it was written", "\n"], ["with the line ends that GitHub may use", "\r\n"]] as const) {
    test(`a headline with a colon is read back from a review ${description}`, () => {
        const body = [formatReviewHeading("Changes requested: 2 findings"), "", "## Paramorph Code Reviewer: a later line"].join(lineEnd);

        assert.equal(readReviewHeadline(body), "Changes requested: 2 findings");
    });
}

for (const body of ["", "Some text\n## Paramorph Code Reviewer: Approved"]) {
    test(`a review that starts with ${body === "" ? "nothing" : "other text"} has no headline`, () => {
        assert.equal(readReviewHeadline(body), "a review without a headline");
    });
}
