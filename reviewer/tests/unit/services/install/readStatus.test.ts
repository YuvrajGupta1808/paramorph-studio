import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { LaunchAgentControl } from "../../../../services/install/launchAgent.ts";
import { readStatus } from "../../../../services/install/readStatus.ts";
import { buildAttemptKey, buildOverloadKey } from "../../../../services/review/failureKeys.ts";
import { succeed } from "../../../../utils/result.ts";
import { buildReviewerPaths } from "../../../../utils/reviewerPaths.ts";
import type { ProcessOutcome } from "../../../../utils/runProcess.ts";
import { buildProcessOutcome, buildPullRequest, buildRepository, IDLE_STATE, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { fixedClock } from "../../../fakes/fakeServices.ts";

const MISSING_ITEM = { exitCode: 44 };
const MOVED_PULL_REQUEST = buildPullRequest({ headCommitId: NEW_HEAD_COMMIT });
const PULL_REQUEST = buildPullRequest();
const REPOSITORY = buildRepository();

/** @returns The lines of status for this state, on a Mac without the reviewer's other files. */
function readStatusLines(changes: Partial<ReviewerState>, processOutcome: Partial<ProcessOutcome> = MISSING_ITEM): Promise<string[]> {
    const runProcess = async () => buildProcessOutcome(processOutcome);
    return readStatus({
        clock: fixedClock,
        keyStore: new AppKeyStore(runProcess, {}),
        launchAgent: new LaunchAgentControl(runProcess, 0, async () => {}),
        loadState: async () => succeed({ ...IDLE_STATE, ...changes }),
        paths: buildReviewerPaths("/nonexistent/ada"),
    });
}

test("status counts reviews with failed attempts apart from head commits with overloads", async () => {
    const attempts = { [buildAttemptKey(REPOSITORY, PULL_REQUEST)]: 2, [buildOverloadKey(REPOSITORY, MOVED_PULL_REQUEST)]: 3, [buildOverloadKey(REPOSITORY, PULL_REQUEST)]: 11 };

    const lines = await readStatusLines({ attempts });

    assert.deepEqual(lines.slice(-2), ["Reviews with failed attempts: 1", "Head commits with overloads: 2"]);
});

test("status shows no folder of the owner", async () => {
    const lines = await readStatusLines({});

    assert.doesNotMatch(lines.join("\n"), /ada|Library/);
});

for (const [situation, processOutcome, shown] of [
    ["is there", {}, "yes"],
    ["is not there", MISSING_ITEM, "no"],
    ["could not be looked for in time", { exitCode: null, isTimedOut: true }, "unknown, the Keychain did not answer within 30 seconds"],
] as const) {
    test(`status says "${shown}" for an App key that ${situation}`, async () => {
        const lines = await readStatusLines({}, processOutcome);

        assert.ok(lines.includes(`App key in the Keychain: ${shown}`));
    });
}

for (const [situation, processOutcome, shown] of [
    ["is loaded", {}, "loaded"],
    ["is not loaded", { exitCode: 113 }, "not loaded"],
    ["could not be looked for in time", { exitCode: null, isTimedOut: true }, "unknown, launchctl print did not answer within 30 seconds"],
] as const) {
    test(`status says "${shown}" for a LaunchAgent that ${situation}`, async () => {
        const lines = await readStatusLines({}, processOutcome);

        assert.ok(lines.includes(`LaunchAgent: ${shown}`));
    });
}

for (const [situation, limitedUntil, shown] of [
    ["ends later", "2026-12-25T12:10:00.000Z", "2026-12-25T12:10:00.000Z"],
    ["ends now", "2026-12-25T12:00:00.000Z", "not waiting"],
    ["was never set", null, "not waiting"],
] as const) {
    test(`status says "${shown}" for a wait that ${situation}`, async () => {
        const lines = await readStatusLines({ limitedUntil });

        assert.ok(lines.includes(`Waiting for Claude until: ${shown}`));
    });
}

for (const [isPaused, shown] of [[false, "no"], [true, "yes"]] as const) {
    test(`status says "${shown}" for a pause when isPaused is ${isPaused}`, async () => {
        const lines = await readStatusLines({ isPaused });

        assert.ok(lines.includes(`Paused: ${shown}`));
    });
}
