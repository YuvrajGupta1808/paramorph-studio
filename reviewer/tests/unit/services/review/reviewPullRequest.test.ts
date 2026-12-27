import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Finding } from "../../../../models/finding.ts";
import type { PullRequest } from "../../../../models/pullRequest.ts";
import type { PipelineState } from "../../../../models/reviewDecision.ts";
import { attemptKeyOf, isOverloadKey } from "../../../../services/review/failureKeys.ts";
import { writeFinding } from "../../../../services/review/findingText.ts";
import { CLOSED_TITLE } from "../../../../services/review/needsReview.ts";
import { type CommitLocker, reviewPullRequest } from "../../../../services/review/reviewPullRequest.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import {
    aChangedFile,
    aChangeSet,
    aFinding,
    aPullRequest,
    aPullRequestFile,
    BASE_COMMIT,
    HEAD_COMMIT,
    MERGE_BASE_COMMIT,
    NEW_BASE_COMMIT,
    NEW_HEAD_COMMIT,
} from "../../../fakes/builders.ts";
import { aRecordingLock, aReviewWorld, aStateStore, createLocks, FakeClaude, type FakeReviewWorld, takeAnyLock } from "../../../fakes/fakeServices.ts";

const OVERLOAD = fail("overloaded", "Claude Code ended with API status 529");
const PULL_REQUEST_NUMBER = 12;

/** @returns What a change of the state returns while another run holds its lock. */
async function failForLockedState() {
    return fail("unavailable", "the state is locked");
}

function worldWith(pipelineState: PipelineState = "passed"): FakeReviewWorld {
    const world = aReviewWorld();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.branchHeads.set("main", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, pipelineState);
    return world;
}

function review(world: FakeReviewWorld, isDryRun = false, lockCommit: CommitLocker = takeAnyLock) {
    return reviewPullRequest({ isDryRun, lockCommit, pullRequestNumber: PULL_REQUEST_NUMBER }, world.services);
}

function moveHeadDuringReview(world: FakeReviewWorld): void {
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        }
    };
}

function useClaude(world: FakeReviewWorld, claude: FakeClaude): void {
    world.claude = claude;
    world.services.claude = claude;
}

test("the check stays in progress and nothing is reviewed while ci / passed runs", async () => {
    const world = worldWith("pending");

    const outcome = await review(world);

    assert.equal(outcome.kind, "waiting-for-ci");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.equal(world.claude.prompts.length, 0);
});

test("a failed CI requests changes and fails the check without asking Claude", async () => {
    const world = worldWith("failed");

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "REQUEST_CHANGES");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
    assert.equal(world.claude.prompts.length, 0);
});

test("a warning requests changes and fails the check", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "REQUEST_CHANGES");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a warning requests changes even when a protected file also changed", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: ".github/workflows/ci.yml" })] });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a clean change is approved and passes the check", async () => {
    const world = worldWith();

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.postedReviews[0]?.review.event, "APPROVE");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("suggestions alone do not stop an approval", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding({ severity: "suggestion" })], notJudged: [] }));

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("a protected file posts a comment and waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "reviewer/services/review/decideReview.ts" })] });

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "COMMENT");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a change to the Dev Bible without findings is approved", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "standards/dev-bible.md" })] });

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "APPROVE");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("a change over 3,000 lines waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 3001, deletions: 0 })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a change of exactly 3,000 lines is approved", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 3000, deletions: 0 })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("anything Claude could not judge waits for the owner", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [], notJudged: [{ file: "src/volume.ts", reason: "Needs running to judge." }] }));

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a review names what Claude could not judge", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [], notJudged: [{ file: "src/volume.ts", reason: "Needs running to judge." }] }));

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /Needs running to judge\./);
});

test("a binary file waits for the owner even when Claude says nothing about it", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 0, deletions: 0, isBinary: true, path: "docs/logo.png" })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a changed submodule pin waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 1, deletions: 1, isSubmodule: true, path: "vendor/library" })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a diff cut at the size limit waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ isDiffTruncated: true });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("an exact copy of the synced standards passes without Claude", async () => {
    const world = worldWith();
    const workflow = "name: CI\n";
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, workflow);
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", workflow);

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.equal(world.claude.prompts.length, 0);
});

test("a protected file that differs from the standards waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, "name: CI\non: push\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", "name: CI\n");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("an exact copy among other changes is not counted as protected", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: "LICENSE" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:LICENSE`, "MIT License\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/LICENSE", "MIT License\n");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.equal(world.claude.prompts.length, 1);
});

test("a develop-to-main pull request of passed work is approved without Claude", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.equal(world.claude.prompts.length, 0);
    assert.equal(world.workspaces.openCount, 0);
});

test("a develop-to-main pull request with one unreviewed commit gets a normal review", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });

    await review(world);

    assert.equal(world.claude.prompts.length, 1);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a head that moves before posting starts the review again on the new head", async () => {
    const world = worldWith();
    moveHeadDuringReview(world);

    await review(world);

    assert.equal(world.gateway.postedReviews.length, 1);
    assert.equal(world.gateway.postedReviews[0]?.review.commitId, NEW_HEAD_COMMIT);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.conclusion, "success");
});

test("a review that starts again says so in the log, with the repo and the number", async () => {
    const world = worldWith();
    moveHeadDuringReview(world);

    await review(world);

    assert.ok(world.logger.lines.includes("info paramorph-core#12: moved during the review; starting again"));
});

test("a target branch that moves before posting starts the review again", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
        }
    };

    await review(world);

    assert.equal(world.claude.prompts.length, 2);
    assert.equal(world.gateway.postedReviews.length, 1);
    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.externalId ?? "", new RegExp(NEW_BASE_COMMIT));
});

/** @returns The fakes after a review that has to wait for Claude, while the state cannot be changed. */
async function reviewWithoutSavedWait(category: "overloaded" | "plan-limit"): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = fail(category, "no answer");
    world.ledger.backOffUntil = failForLockedState;
    await review(world);
    return world;
}

for (const [category, cause] of [["overloaded", "overload"], ["plan-limit", "plan limit"]] as const) {
    test(`a wait for Claude's ${cause} that cannot be recorded leaves the check waiting`, async () => {
        const { gateway } = await reviewWithoutSavedWait(category);

        const check = gateway.latestCheckOn(HEAD_COMMIT);
        assert.deepEqual([check?.status, check?.output.title], ["in_progress", "Waiting for Claude"]);
    });

    test(`a wait for Claude's ${cause} that cannot be recorded is logged`, async () => {
        const { logger } = await reviewWithoutSavedWait(category);

        assert.ok(logger.lines.includes(`error paramorph-core#12: could not record the wait for Claude's ${cause}: the state is locked`));
    });
}

for (const [category, action] of [["plan-limit", "mark the check as waiting for Claude"], ["timeout", "mark the check as retrying"]] as const) {
    test(`a check that cannot be changed after a ${category} is logged`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");
        world.gateway.failures.set("updateCheck", { category: "unavailable", message: "GitHub is down" });

        await review(world);

        assert.equal(world.logger.lines.at(-1), `error paramorph-core#12: could not ${action}: GitHub is down`);
    });
}

/** @returns The outcome and the fakes of a review that is posted while the state cannot be changed. */
async function reviewWithoutClearedFailures() {
    const world = worldWith();
    world.ledger.clearFailures = failForLockedState;
    const outcome = await review(world);
    return { ...world, outcome };
}

test("a posted review is decided when its failures cannot be cleared", async () => {
    const { outcome } = await reviewWithoutClearedFailures();

    assert.equal(outcome.kind, "decided");
});

test("a posted review passes the check when its failures cannot be cleared", async () => {
    const { gateway } = await reviewWithoutClearedFailures();

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

for (const failures of ["failed attempts", "overloads"]) {
    test(`a posted review whose ${failures} cannot be cleared says so in the log`, async () => {
        const { logger } = await reviewWithoutClearedFailures();

        assert.ok(logger.lines.includes(`error paramorph-core#12: could not clear the ${failures}: the state is locked`));
    });
}

/** @returns The outcome and the fakes of a review that fails while the state cannot be changed. */
async function reviewWithoutCount(category: "overloaded" | "timeout") {
    const world = worldWith();
    world.claude.answer = fail(category, "no answer");
    world.ledger.recordFailure = failForLockedState;
    const outcome = await review(world);
    return { ...world, outcome };
}

for (const [category, failure, action] of [["overloaded", "an overload", "count the overload"], ["timeout", "a failed attempt", "record the failed attempt"]] as const) {
    test(`${failure} that cannot be counted ends the review, so it does not repeat for ever`, async () => {
        const { outcome } = await reviewWithoutCount(category);

        assert.ok(outcome.kind === "failed" && outcome.hasGivenUp);
    });

    test(`${failure} that cannot be counted fails the check`, async () => {
        const { gateway } = await reviewWithoutCount(category);

        const check = gateway.latestCheckOn(HEAD_COMMIT);
        assert.deepEqual([check?.conclusion, check?.output.title], ["failure", "The review could not finish"]);
    });

    test(`the check says that ${failure} could not be counted`, async () => {
        const { gateway } = await reviewWithoutCount(category);

        const summary = `The review failed and its attempts cannot be counted (${category}: no answer). Run \`review\` on this pull request to try again.`;
        assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.output.summary, summary);
    });

    test(`${failure} that cannot be counted posts a review that only comments`, async () => {
        const { gateway } = await reviewWithoutCount(category);

        assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["COMMENT"]);
    });

    test(`${failure} that cannot be counted is logged`, async () => {
        const { logger } = await reviewWithoutCount(category);

        assert.ok(logger.lines.includes(`error paramorph-core#12: could not ${action}: the state is locked`));
    });
}

test("polls also wait after an overload that ends the review", async () => {
    const { ledger } = await reviewWithoutCount("overloaded");

    assert.equal(ledger.limitedUntil?.toISOString(), "2026-12-25T12:10:00.000Z");
});

test("a state file that the disk refuses fails the check of a failed review", async (t) => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    t.after(() => rm(stateDirectory, { force: true, recursive: true }));
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code took too long");
    // A folder in place of the file, so the disk refuses to read it.
    world.services.ledger = aStateStore(stateDirectory, `${stateDirectory}.lock`);

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a check that cannot be opened ends the review as a failure", async () => {
    const world = worldWith();
    const error = { category: "unavailable", message: "GitHub is down" } as const;
    world.gateway.failures.set("createCheck", error);

    const outcome = await review(world);

    assert.deepEqual(outcome, { error, hasGivenUp: false, kind: "failed" });
});

test("a check that cannot be opened counts no attempt", async () => {
    const world = worldWith();
    world.gateway.failures.set("createCheck", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

test("nothing is reviewed or written while another run holds the head commit's lock", async () => {
    const world = worldWith();
    const lockCommit = createLocks();
    await lockCommit(HEAD_COMMIT);

    const outcome = await review(world, false, lockCommit);

    assert.equal(outcome.kind, "locked");
    assert.deepEqual([world.claude.prompts.length, world.gateway.checks.length], [0, 0]);
});

test("a dry run does not start while another run holds the head commit's lock", async () => {
    const world = worldWith();
    const lockCommit = createLocks();
    await lockCommit(HEAD_COMMIT);

    const outcome = await review(world, true, lockCommit);

    assert.deepEqual([outcome.kind, world.claude.prompts.length], ["locked", 0]);
});

test("a finished review gives its head commit's lock back", async () => {
    const world = worldWith();
    const lockCommit = createLocks();

    await review(world, false, lockCommit);

    const lock = await lockCommit(HEAD_COMMIT);
    assert.equal(lock.isOk, true);
});

test("a review that starts again on a head commit another run holds writes nothing there", async () => {
    const world = worldWith();
    const lockCommit = createLocks();
    await lockCommit(NEW_HEAD_COMMIT);
    moveHeadDuringReview(world);

    const outcome = await review(world, false, lockCommit);

    assert.equal(outcome.kind, "locked");
    assert.deepEqual([world.gateway.postedReviews.length, world.gateway.latestCheckOn(NEW_HEAD_COMMIT)], [0, undefined]);
});

test("a review that starts again gives back its old head commit's lock before it takes the new one's", async () => {
    const world = worldWith();
    moveHeadDuringReview(world);
    const { events, lockCommit } = aRecordingLock();

    await review(world, false, lockCommit);

    assert.deepEqual(events, [`take ${HEAD_COMMIT}`, `release ${HEAD_COMMIT}`, `take ${NEW_HEAD_COMMIT}`, `release ${NEW_HEAD_COMMIT}`]);
});

test("a pull request closed during its review ends it after one Claude run, with no review and a failed check", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
        }
    };

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.equal(world.claude.prompts.length, 1);
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a pull request that is already closed gets no check, no Claude run and no review", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.equal(world.gateway.checks.length, 0);
    assert.equal(world.claude.prompts.length, 0);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a pull request closed while its check waits for CI gets that check failed, and no other one", async () => {
    const world = worldWith("pending");
    await review(world);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.deepEqual(world.gateway.checks.map(({ conclusion, output }) => [conclusion, output.title]), [["failure", CLOSED_TITLE]]);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a finished check stays as it is when its pull request is closed", async () => {
    const world = worldWith();
    await review(world);
    const finished = structuredClone(world.gateway.checks);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.equal(finished[0]?.conclusion, "success");
    assert.deepEqual(world.gateway.checks, finished);
});

test("a closed pull request whose check cannot be read ends as a failure and passes nothing", async () => {
    const world = worldWith("pending");
    await review(world);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
    world.gateway.failures.set("readLatestReviewerCheck", { category: "unavailable", message: "GET /check-runs returned 502" });

    const outcome = await review(world);

    assert.equal(outcome.kind, "failed");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

test("a closed pull request whose check cannot be read counts no attempt", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
    world.gateway.failures.set("readLatestReviewerCheck", { category: "unavailable", message: "GET /check-runs returned 502" });

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

test("a pull request that cannot be read again before posting counts as a failed attempt", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.delete(PULL_REQUEST_NUMBER);
        }
    };

    await review(world);

    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", /^Attempt 1 failed \(not-found: /);
});

test("every log line about a review names its pull request", async () => {
    const world = worldWith();
    moveHeadDuringReview(world);
    world.gateway.failures.set("completeCheck", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.deepEqual(world.logger.lines, [
        "info paramorph-core#12: review started",
        "info paramorph-core#12: looked at head aaaaaaa, target develop at bbbbbbb: Claude took 90 s, 8 turns, 40000 input and 3000 output tokens",
        "info paramorph-core#12: moved during the review; starting again",
        "info paramorph-core#12: review started",
        "info paramorph-core#12: looked at head ddddddd, target develop at bbbbbbb: Claude took 90 s, 8 turns, 40000 input and 3000 output tokens",
        "error paramorph-core#12: review failed: unavailable: GitHub is down",
    ]);
});

test("a pull request that keeps moving is never posted and its check stays in progress", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        world.gateway.branchHeads.set("develop", readCount % 2 === 0 ? NEW_BASE_COMMIT : BASE_COMMIT);
    };

    const outcome = await review(world);

    assert.equal(outcome.kind, "kept-changing");
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.ok(world.gateway.checks.every((check) => check.status === "in_progress"));
});

test("an error keeps the check in progress and never approves", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code ended with error_during_execution");

    const outcome = await review(world);

    assert.equal(outcome.kind, "failed");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
});

async function reviewRepeatedly(world: FakeReviewWorld, reviewCount: number): Promise<void> {
    for (let count = 0; count < reviewCount; count += 1) {
        await review(world);
    }
}

/** @returns The fakes after three failed attempts at one head commit. */
async function worldOutOfAttempts(): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = fail("timeout", "an-internal-detail");
    await reviewRepeatedly(world, 3);
    return world;
}

test("the third failed attempt fails the check", async () => {
    const { gateway } = await worldOutOfAttempts();

    const check = gateway.latestCheckOn(HEAD_COMMIT);
    assert.deepEqual([check?.conclusion, check?.output.title], ["failure", "The review could not finish"]);
});

test("three failed attempts share one check", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.equal(gateway.checks.length, 1);
});

test("the third failed attempt posts a review that only comments on the head commit", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.deepEqual(gateway.postedReviews.map((posted) => [posted.review.commitId, posted.review.event]), [[HEAD_COMMIT, "COMMENT"]]);
});

test("the review after the third failed attempt says that it ended without a decision, without counts and without a last line", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.equal(
        gateway.postedReviews[0]?.review.body,
        "## Paramorph Code Reviewer: the review could not finish\n\nThis review ended without a decision. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.",
    );
});

test("the review that could not finish opens no thread", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.equal(gateway.postedReviews[0]?.review.comments, undefined);
});

test("the review that could not finish leaves the error out", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.doesNotMatch(gateway.postedReviews[0]?.review.body ?? "", /an-internal-detail/);
});

/** @returns The fakes after a review by hand that succeeds, once three attempts have failed. */
async function reviewByHandAfterFailures(): Promise<FakeReviewWorld> {
    const world = await worldOutOfAttempts();
    world.claude.answer = new FakeClaude().answer;
    await review(world);
    return world;
}

test("a review by hand can still pass the check after three failed attempts", async () => {
    const { gateway } = await reviewByHandAfterFailures();

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("a finished review forgets the failed attempts", async () => {
    const { ledger } = await reviewByHandAfterFailures();

    assert.equal(ledger.attempts.size, 0);
});

test("a review by hand that fails again starts Claude", async () => {
    const world = await worldOutOfAttempts();

    await review(world);

    assert.equal(world.claude.prompts.length, 4);
});

test("a review by hand that fails again does not say a second time that it could not finish", async () => {
    const world = await worldOutOfAttempts();

    await review(world);

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a review by hand that fails again fails the check", async () => {
    const world = await worldOutOfAttempts();

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

for (const method of ["postReview", "readLatestReview"]) {
    /** Fails three attempts while GitHub refuses this call, and returns the last outcome with the fakes. */
    const reviewWithoutPost = async () => {
        const world = worldWith();
        world.claude.answer = fail("timeout", "no answer");
        world.gateway.failures.set(method, { category: "unavailable", message: "GitHub is down" });
        await reviewRepeatedly(world, 2);
        const outcome = await review(world);
        return { ...world, outcome };
    };

    test(`the reviewer has not given up when ${method} fails after the third failed attempt`, async () => {
        const { outcome } = await reviewWithoutPost();

        assert.deepEqual(outcome, { error: { category: "timeout", message: "no answer" }, hasGivenUp: false, kind: "failed" });
    });

    test(`the check stays in progress when ${method} fails after the third failed attempt`, async () => {
        const { gateway } = await reviewWithoutPost();

        assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    });
}

function reviewInPoll(world: FakeReviewWorld) {
    return reviewPullRequest({ isAttemptLimited: true, isDryRun: false, lockCommit: takeAnyLock, pullRequestNumber: PULL_REQUEST_NUMBER }, world.services);
}

test("a poll does not start Claude after a fourth failed attempt, by hand, either", async () => {
    const world = await worldOutOfAttempts();
    await review(world);

    await reviewInPoll(world);

    assert.equal(world.claude.prompts.length, 4);
});

/** @returns The outcome and the fakes of a poll at a commit whose attempts are used up, after its target branch moved. */
async function pollAfterMovedTarget(category: "overloaded" | "timeout", failureCount: number) {
    const world = worldWith();
    world.claude.answer = fail(category, "no answer");
    await reviewRepeatedly(world, failureCount);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
    const outcome = await reviewInPoll(world);
    return { ...world, outcome };
}

for (const [category, failureCount, description] of [["overloaded", 12, "Claude was overloaded 12 times"], ["timeout", 3, "The review failed 3 times"]] as const) {
    test(`a poll whose attempts are used up by ${category} says how many there were on the new check`, async () => {
        const { gateway } = await pollAfterMovedTarget(category, failureCount);

        assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.output.summary, `${description}. Run \`review\` on this pull request to try again.`);
    });

    test(`a poll whose attempts are used up by ${category} has given up`, async () => {
        const { outcome } = await pollAfterMovedTarget(category, failureCount);

        assert.deepEqual(outcome, { error: { category: "rejected", message: `${description} on this commit` }, hasGivenUp: true, kind: "failed" });
    });
}

/** @returns The fakes after a finished review with these findings, and then three failed attempts at the same commit. */
async function failAfterReview(findings: Finding[]): Promise<FakeReviewWorld> {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings, notJudged: [] }));
    await review(world);
    world.claude.answer = fail("timeout", "no answer");
    await reviewRepeatedly(world, 3);
    return world;
}

test("a review that requested changes stays the newest when a later one could not finish", async () => {
    const { gateway } = await failAfterReview([aFinding({ severity: "critical" })]);

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["REQUEST_CHANGES"]);
});

test("a review posted by the third attempt stays the newest when its check cannot be completed", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await reviewRepeatedly(world, 2);
    useClaude(world, new FakeClaude({ findings: [aFinding({ severity: "critical" })], notJudged: [] }));
    world.gateway.failures.set("completeCheck", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.review.event), ["REQUEST_CHANGES"]);
});

test("an approval stays the newest review when a later one could not finish", async () => {
    const { gateway } = await failAfterReview([]);

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["APPROVE"]);
});

test("the check of an approved commit fails when a later review could not finish", async () => {
    const { gateway } = await failAfterReview([]);

    const check = gateway.latestCheckOn(HEAD_COMMIT);
    assert.deepEqual([check?.conclusion, check?.output.title], ["failure", "The review could not finish"]);
});

/** @returns The fakes after three failed attempts, with this change to the open pull requests during the last one. */
async function changeDuringThirdAttempt(change: (pullRequests: Map<number, PullRequest>) => void): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await reviewRepeatedly(world, 2);
    useClaude(world, Object.assign(new FakeClaude(), { answer: world.claude.answer, onFirstReview: async () => change(world.gateway.pullRequests) }));
    await review(world);
    return world;
}

for (const [change, changes, checkTitle] of [
    ["is closed", { isOpen: false }, CLOSED_TITLE],
    ["gets a new head commit", { headCommitId: NEW_HEAD_COMMIT }, "The review could not finish"],
    ["gets another target branch", { baseBranch: "main" }, "The review could not finish"],
] as const) {
    const failDuringChange = () => changeDuringThirdAttempt((pullRequests) => pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest(changes)));

    test(`a pull request that ${change} during the third attempt gets no review`, async () => {
        const { gateway } = await failDuringChange();

        assert.equal(gateway.postedReviews.length, 0);
    });

    test(`the check of a pull request that ${change} during the third attempt fails`, async () => {
        const { gateway } = await failDuringChange();

        const check = gateway.latestCheckOn(HEAD_COMMIT);
        assert.deepEqual([check?.conclusion, check?.output.title, check?.detailsUrl], ["failure", checkTitle, aPullRequest().url]);
    });
}

test("the check stays in progress when the pull request cannot be read after the third failed attempt", async () => {
    const { gateway } = await changeDuringThirdAttempt((pullRequests) => pullRequests.delete(PULL_REQUEST_NUMBER));

    assert.deepEqual([gateway.latestCheckOn(HEAD_COMMIT)?.status, gateway.postedReviews.length], ["in_progress", 0]);
});

test("a pull request that cannot be read after the third failed attempt is logged", async () => {
    const { logger } = await changeDuringThirdAttempt((pullRequests) => pullRequests.delete(PULL_REQUEST_NUMBER));

    assert.equal(logger.lines.at(-1), "error paramorph-core#12: could not end the unfinished review: no such pull request");
});

test("no attempt counts while CI runs, also when its result can be read only once", async () => {
    const world = worldWith("pending");
    let readCount = 0;
    world.gateway.readPipelineState = async () => {
        readCount += 1;
        return readCount === 1 ? succeed("pending") : fail("unavailable", "GET /check-runs returned 502");
    };

    const outcome = await review(world);

    assert.deepEqual([outcome.kind, world.ledger.attempts.size], ["waiting-for-ci", 0]);
});

/** @returns The fakes after this many reviews in a row in which a bug threw. Claude answers again after them. */
async function reviewWithExceptions(reviewCount: number): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.services.claude = {
        review: async () => {
            throw new Error("a bug");
        },
    };
    for (let count = 0; count < reviewCount; count += 1) {
        await assert.rejects(review(world), /a bug/);
    }
    world.services.claude = world.claude;
    return world;
}

test("a review that ends in an exception counts as a failed attempt", async () => {
    const { gateway } = await reviewWithExceptions(1);

    const summary = "Attempt 1 failed (unavailable: an exception ended it). The next poll tries again.";
    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.output.summary, summary);
});

for (const [description, exceptionCount, promptCount] of [["after two exceptions", 2, 1], ["no more after three exceptions", 3, 0]] as const) {
    test(`a poll starts Claude ${description} at one head commit`, async () => {
        const world = await reviewWithExceptions(exceptionCount);

        await reviewInPoll(world);

        assert.equal(world.claude.prompts.length, promptCount);
    });
}

test("the third exception posts a review that only comments", async () => {
    const { gateway } = await reviewWithExceptions(3);

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["COMMENT"]);
});

test("a fourth failed attempt, by hand, fails the check too", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    for (let count = 0; count < 4; count += 1) {
        await review(world);
    }

    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", /^The review failed 4 times /);
});

test("the check of a first failed attempt says that the review is tried again", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.title, "Retrying the review");
});

for (const category of ["overloaded", "plan-limit", "timeout"] as const) {
    test(`a first review that ends as ${category} has not given up`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        const outcome = await review(world);

        assert.ok(outcome.kind === "failed" && !outcome.hasGivenUp);
    });

    test(`a dry run that ends as ${category} sets no wait`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world, true);

        assert.equal(world.ledger.limitedUntil, null);
    });

    test(`a dry run that ends as ${category} counts nothing`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world, true);

        assert.equal(world.ledger.attempts.size, 0);
    });
}

test("the check of a review that gave up links to its pull request", async () => {
    const { gateway } = await reviewWithoutCount("timeout");

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.detailsUrl, aPullRequest().url);
});

test("a check that cannot be failed after the review gave up is logged", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    world.ledger.recordFailure = failForLockedState;
    world.gateway.failures.set("completeCheck", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.equal(world.logger.lines.at(-1), "error paramorph-core#12: could not end the unfinished review: GitHub is down");
});

test("a secret in a failure message is masked whole on the check, also around a character of HTML", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "password: not-real&not-real-either");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary, "Attempt 1 failed (unavailable: password: [masked secret]). The next poll tries again.");
});

test("a plan limit keeps the check in progress, waits, and counts no attempt", async () => {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.notEqual(world.ledger.limitedUntil, null);
    assert.equal(world.ledger.attempts.size, 0);
});

/** @returns The fakes after this many reviews in a row that Claude was too busy for. */
async function reviewUnderOverload(reviewCount: number): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = OVERLOAD;
    await reviewRepeatedly(world, reviewCount);
    return world;
}

test("the eleventh overload keeps the check waiting", async () => {
    const { gateway } = await reviewUnderOverload(11);

    const check = gateway.latestCheckOn(HEAD_COMMIT);
    assert.deepEqual([check?.status, check?.output.title], ["in_progress", "Waiting for Claude"]);
});

test("the check of a review under overload says how many overloads there were", async () => {
    const { gateway } = await reviewUnderOverload(11);

    const summary = "Claude is overloaded or limits requests for a moment (11 of 12 times). The review resumes later.";
    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.output.summary, summary);
});

for (const overloadCount of [12, 13]) {
    test(`overload number ${overloadCount} fails the check the way a third failed attempt does`, async () => {
        const { gateway } = await reviewUnderOverload(overloadCount);

        const check = gateway.latestCheckOn(HEAD_COMMIT);
        assert.deepEqual([check?.conclusion, check?.output.title], ["failure", "The review could not finish"]);
    });

    test(`a check that overload number ${overloadCount} failed says how many there were`, async () => {
        const { gateway } = await reviewUnderOverload(overloadCount);

        assert.match(gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", new RegExp(`^The review failed ${overloadCount} times \\(overloaded: `));
    });
}

for (const [description, overloadCount, promptCount] of [["after eleven overloads", 11, 12], ["no more after twelve overloads", 12, 12]] as const) {
    test(`a poll starts Claude ${description} at one head commit`, async () => {
        const world = await reviewUnderOverload(overloadCount);

        await reviewInPoll(world);

        assert.equal(world.claude.prompts.length, promptCount);
    });
}

test("twelve overloads are said once on the pull request", async () => {
    const world = await reviewUnderOverload(12);

    await review(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.review.event), ["COMMENT"]);
});

test("overloads count for the head commit, also when the target branch moves", async () => {
    const world = await reviewUnderOverload(11);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a new head commit starts with no overloads", async () => {
    const world = await reviewUnderOverload(11);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));

    await review(world);

    assert.match(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.summary ?? "", /\(1 of 12 times\)/);
});

test("overloads do not add to the failed attempts", async () => {
    const world = await reviewUnderOverload(11);
    world.claude.answer = fail("timeout", "no answer");

    await review(world);

    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", /^Attempt 1 failed/);
});

test("failed attempts do not add to the overloads", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await review(world);
    await review(world);
    world.claude.answer = OVERLOAD;

    await review(world);

    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", /\(1 of 12 times\)/);
});

test("a finished review forgets the overloads", async () => {
    const world = worldWith();
    const { answer } = world.claude;
    world.claude.answer = OVERLOAD;
    await review(world);
    world.claude.answer = answer;

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

test("a posted review whose check cannot be completed keeps the overloads", async () => {
    const world = worldWith();
    const { answer } = world.claude;
    world.claude.answer = OVERLOAD;
    await review(world);
    world.claude.answer = answer;
    world.gateway.failures.set("completeCheck", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.equal([...world.ledger.attempts.keys()].filter(isOverloadKey).length, 1);
});

for (const [category, resumeAt] of [["overloaded", "2026-12-25T12:10:00.000Z"], ["plan-limit", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a review that ends as ${category} keeps polls from starting reviews until ${resumeAt}`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world);

        assert.equal(world.ledger.limitedUntil?.toISOString(), resumeAt);
    });
}

test("the check of a review that reaches the plan limit says why it waits", async () => {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "no answer");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary, "Claude's plan limit was reached. The review resumes later.");
});

test("an answer that fails the schema never passes", async () => {
    const world = worldWith();
    world.claude.answer = fail("invalid-output", "a finding names a file that is not in the change");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a failed post leaves the check unpassed", async () => {
    const world = worldWith();
    world.gateway.failures.set("postReview", { category: "unavailable", message: "POST /reviews returned 502" });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

test("each finding is posted as a thread on its line, in one review", async () => {
    const world = worldWith();
    world.gateway.changedFiles.set(PULL_REQUEST_NUMBER, [aPullRequestFile()]);
    const [first, second] = [aFinding(), aFinding({ line: 5, title: "Another problem" })];
    useClaude(world, new FakeClaude({ findings: [first, second], notJudged: [] }));

    await review(world);

    const threads = world.gateway.postedReviews.map((posted) => posted.review.comments);
    assert.deepEqual(threads, [[
        { body: writeFinding(first), line: 3, path: "src/volume.ts", side: "RIGHT" },
        { body: writeFinding(second), line: 5, path: "src/volume.ts", side: "RIGHT" },
    ]]);
});

test("a finished review that cannot be posted counts as a failed attempt", async () => {
    const world = worldWith();
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.deepEqual([...world.ledger.attempts], [[attemptKeyOf(world.gateway.repository, aPullRequest()), 1]]);
});

/** @returns The fakes after a review with one finding, for which GitHub's file list could not be read. */
async function reviewWithoutFileList() {
    const world = worldWith();
    world.gateway.failures.set("listChangedFiles", { category: "unavailable", message: "GitHub is down" });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));
    await review(world);
    return world;
}

test("nothing is posted when GitHub's file list cannot be read", async () => {
    const world = await reviewWithoutFileList();

    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a review whose file list cannot be read is tried again by the next poll", async () => {
    const world = await reviewWithoutFileList();

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.title, "Retrying the review");
});

test("a review whose file list cannot be read counts as a failed attempt at its head commit", async () => {
    const world = await reviewWithoutFileList();

    assert.deepEqual([...world.ledger.attempts], [[attemptKeyOf(world.gateway.repository, aPullRequest()), 1]]);
});

test("a head that moves while the file list is read gets the only review", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));
    world.gateway.listChangedFiles = async () => {
        world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        return succeed([aPullRequestFile()]);
    };

    await review(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.review.commitId), [NEW_HEAD_COMMIT]);
});

test("a review without findings does not ask for the file list", async () => {
    const world = worldWith();
    let isListRead = false;
    world.gateway.listChangedFiles = async () => {
        isListRead = true;
        return succeed([]);
    };

    await review(world);

    assert.equal(isListRead, false);
});

test("a secret quoted in a finding is masked before posting", async () => {
    const world = worldWith();
    world.gateway.changedFiles.set(PULL_REQUEST_NUMBER, [aPullRequestFile()]);
    const fakeKey = `AIza${"Q".repeat(35)}`;
    useClaude(world, new FakeClaude({ findings: [aFinding({ issue: `const key = "${fakeKey}";` })], notJudged: [] }));

    await review(world);

    assert.doesNotMatch(world.gateway.postedReviews[0]?.review.comments?.[0]?.body ?? fakeKey, new RegExp(fakeKey));
    assert.doesNotMatch(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", new RegExp(fakeKey));
});

test("a dry run posts nothing and opens no check", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    const outcome = await review(world, true);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.checks.length, 0);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a dry run reviews a closed pull request and leaves its waiting check alone", async () => {
    const world = worldWith("pending");
    await review(world);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");

    const outcome = await review(world, true);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

test("the job folder is removed even when Claude fails", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code could not start");

    await review(world);

    assert.equal(world.workspaces.removedCount, world.workspaces.openCount);
});

test("a review waiting on CI reuses its check instead of opening another", async () => {
    const world = worldWith("pending");

    await review(world);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    await review(world);

    assert.equal(world.gateway.checks.length, 1);
    assert.equal(world.gateway.checks[0]?.conclusion, "success");
});

test("the job folder is fetched from the merge base, the head and the target branch's tip", async () => {
    const world = worldWith();

    await review(world);

    assert.deepEqual(world.workspaces.requests[0], {
        baseCommitId: BASE_COMMIT,
        fetchSource: { authorizationHeader: null, remoteUrl: "https://github.invalid/fake.git" },
        headCommitId: HEAD_COMMIT,
        mergeBaseCommitId: MERGE_BASE_COMMIT,
    });
});

test("a target branch with no Dev Bible waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ devBible: null });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a CI result that cannot be read never passes", async () => {
    const world = worldWith();
    world.gateway.failures.set("readPipelineState", { category: "unavailable", message: "GET /check-runs returned 502" });

    const outcome = await review(world);

    assert.equal(outcome.kind, "failed");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a CI result that cannot be read counts no attempt", async () => {
    const world = worldWith();
    world.gateway.failures.set("readPipelineState", { category: "unavailable", message: "GET /check-runs returned 502" });

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

test("a failure message that holds HTML cannot open it on the check", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "GET /repos/a/b/git/ref/heads/<details> returned 502");

    await review(world);

    const summary = world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "";
    assert.doesNotMatch(summary, /<details>/);
    assert.match(summary, /&lt;details&gt;/);
});
