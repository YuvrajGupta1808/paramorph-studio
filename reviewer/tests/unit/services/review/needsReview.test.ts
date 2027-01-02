import assert from "node:assert/strict";
import { test } from "node:test";
import { needsReview } from "../../../../services/review/needsReview.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { buildPullRequest, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";

for (const [event, meaning] of [["APPROVE", "approves"], ["COMMENT", "comments"], ["REQUEST_CHANGES", "requests changes"]] as const) {
    test(`a head commit whose review ${meaning} needs no other one`, async () => {
        const gateway = new FakeGateway();
        await gateway.postReview(12, { body: "text", commitId: HEAD_COMMIT, event });

        const isNeeded = await needsReview(buildPullRequest(), gateway);

        assert.deepEqual(isNeeded, succeed(false));
    });
}

for (const [situation, pullRequestNumber, commitId] of [["an older commit", 12, NEW_HEAD_COMMIT], ["another pull request with the same head commit", 13, HEAD_COMMIT]] as const) {
    test(`a review of ${situation} does not count`, async () => {
        const gateway = new FakeGateway();
        await gateway.postReview(pullRequestNumber, { body: "text", commitId, event: "APPROVE" });

        const isNeeded = await needsReview(buildPullRequest(), gateway);

        assert.deepEqual(isNeeded, succeed(true));
    });
}

test("nothing is decided while the reviews cannot be read", async () => {
    const gateway = new FakeGateway();
    gateway.failures.set("readLatestReview", { category: "unavailable", message: "GitHub is down" });

    const isNeeded = await needsReview(buildPullRequest(), gateway);

    assert.deepEqual(isNeeded, fail("unavailable", "GitHub is down"));
});
