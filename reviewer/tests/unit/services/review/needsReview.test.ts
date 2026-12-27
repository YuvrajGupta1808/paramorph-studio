import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCheckMarker } from "../../../../services/review/checkMarker.ts";
import { PIPELINE_FAILED_HEADLINE } from "../../../../services/review/decideReview.ts";
import { needsReview } from "../../../../services/review/needsReview.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_BASE_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";

const SNAPSHOT = { baseCommitId: BASE_COMMIT, pullRequest: aPullRequest() };

/** @returns A GitHub whose head commit has a finished check that failed. */
async function aGatewayWithFailedCheck({ externalId = formatCheckMarker({ baseCommitId: BASE_COMMIT, isAccepted: false }), title = "Changes requested" }) {
    const gateway = new FakeGateway();
    await gateway.createFinishedCheck({ commitId: HEAD_COMMIT, conclusion: "failure", detailsUrl: "https://github.invalid", externalId, output: { summary: "", title } });
    return gateway;
}

test("a check that failed is no accept, also with an accept's marker", async () => {
    const gateway = await aGatewayWithFailedCheck({ externalId: formatCheckMarker({ baseCommitId: NEW_BASE_COMMIT, isAccepted: true }) });

    const isNeeded = await needsReview(SNAPSHOT, gateway);

    assert.deepEqual(isNeeded, succeed(true));
});

test("a finished check whose marker cannot be read is reviewed again", async () => {
    const gateway = await aGatewayWithFailedCheck({ externalId: "not a marker" });

    const isNeeded = await needsReview(SNAPSHOT, gateway);

    assert.deepEqual(isNeeded, succeed(true));
});

test("nothing is decided while the CI run after a failed one cannot be read", async () => {
    const gateway = await aGatewayWithFailedCheck({ title: PIPELINE_FAILED_HEADLINE });
    gateway.failures.set("readPipelineState", { category: "unavailable", message: "GitHub is down" });

    const isNeeded = await needsReview(SNAPSHOT, gateway);

    assert.deepEqual(isNeeded, fail("unavailable", "GitHub is down"));
});
