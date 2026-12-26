import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { LaunchAgentControl } from "../../../../services/install/launchAgent.ts";
import { readStatus } from "../../../../services/install/readStatus.ts";
import { attemptKeyOf, overloadKeyOf } from "../../../../services/review/failureKeys.ts";
import { succeed } from "../../../../utils/result.ts";
import { reviewerPathsFor } from "../../../../utils/reviewerPaths.ts";
import { aProcessOutcome, aPullRequest, aRepository, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { fixedClock } from "../../../fakes/fakeServices.ts";

const MOVED_PULL_REQUEST = aPullRequest({ headCommitId: NEW_HEAD_COMMIT });
const PULL_REQUEST = aPullRequest();
const REPOSITORY = aRepository();

/** @returns What status prints for this state, on a Mac without the reviewer's other files. */
function printStatus(changes: Partial<ReviewerState>): Promise<string[]> {
    const runProcess = async () => aProcessOutcome({ exitCode: 1 });
    return readStatus({
        clock: fixedClock,
        keyStore: new AppKeyStore(runProcess, {}),
        launchAgent: new LaunchAgentControl(runProcess, 0),
        loadState: async () => succeed({ attempts: {}, lastPollFinishedAt: null, lastPollSummary: null, limitedUntil: null, paused: false, ...changes }),
        paths: reviewerPathsFor("/nonexistent/ada"),
    });
}

test("status counts reviews with failed attempts apart from head commits with overloads", async () => {
    const attempts = { [attemptKeyOf(REPOSITORY, PULL_REQUEST)]: 2, [overloadKeyOf(REPOSITORY, MOVED_PULL_REQUEST)]: 3, [overloadKeyOf(REPOSITORY, PULL_REQUEST)]: 11 };

    const lines = await printStatus({ attempts });

    assert.deepEqual(lines.slice(-2), ["Reviews with failed attempts: 1", "Head commits with overloads: 2"]);
});

for (const [situation, limitedUntil, shown] of [
    ["ends later", "2026-12-25T12:10:00.000Z", "2026-12-25T12:10:00.000Z"],
    ["ends now", "2026-12-25T12:00:00.000Z", "not waiting"],
    ["was never set", null, "not waiting"],
] as const) {
    test(`status says "${shown}" for a wait that ${situation}`, async () => {
        const lines = await printStatus({ limitedUntil });

        assert.ok(lines.includes(`Waiting for Claude until: ${shown}`));
    });
}
