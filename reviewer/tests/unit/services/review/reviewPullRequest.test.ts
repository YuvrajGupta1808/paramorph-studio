import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PipelineState } from "../../../../models/reviewDecision.ts";
import { reviewPullRequest, type ReviewRequest } from "../../../../services/review/reviewPullRequest.ts";
import { toInlineCode } from "../../../../utils/markdownText.ts";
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

const COULD_NOT_FINISH = /^## Paramorph Code Reviewer: The review could not finish\n\nNothing was decided/;
const OVERLOADED = fail("overloaded", "Claude Code ended with API status 529");
const PULL_REQUEST_NUMBER = 12;

function worldWith(pipelineState: PipelineState = "passed"): FakeReviewWorld {
    const world = aReviewWorld();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.branchHeads.set("main", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, pipelineState);
    return world;
}

function review(world: FakeReviewWorld, request: Partial<ReviewRequest> = {}) {
    return reviewPullRequest({ isDryRun: false, lockPullRequest: takeAnyLock, pullRequestNumber: PULL_REQUEST_NUMBER, ...request }, world.services);
}

/** @returns The event of each posted review, in order. */
function postedEvents({ gateway }: FakeReviewWorld): string[] {
    return gateway.postedReviews.map((posted) => posted.review.event);
}

// The review reads the pull request once at its start and once just before it posts.
function changeDuringReview(world: FakeReviewWorld, changes: Parameters<typeof aPullRequest>[0]): void {
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest(changes));
        }
    };
}

function useClaude(world: FakeReviewWorld, claude: FakeClaude): void {
    world.claude = claude;
    world.services.claude = claude;
}

for (const pipelineState of ["failed", "pending"] as const) {
    test(`nothing is locked, reviewed or posted while ci / passed is ${pipelineState}`, async () => {
        const world = worldWith(pipelineState);
        const { events, lockPullRequest } = aRecordingLock();

        const outcome = await review(world, { lockPullRequest });

        assert.deepEqual(outcome, { kind: "ci-not-passed", pipelineState });
        assert.deepEqual([events, world.claude.prompts, world.gateway.postedReviews], [[], [], []]);
    });
}

for (const isDryRun of [false, true]) {
    test(`a pull request into another branch gets no ${isDryRun ? "dry run" : "review"}, also by hand`, async () => {
        const world = worldWith();
        world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "feature/other" }));
        world.gateway.branchHeads.set("feature/other", BASE_COMMIT);
        const { events, lockPullRequest } = aRecordingLock();

        const outcome = await review(world, { isDryRun, lockPullRequest });

        assert.deepEqual(outcome, { baseBranch: "feature/other", kind: "other-target" });
        assert.deepEqual([events, world.claude.prompts, world.gateway.postedReviews], [[], [], []]);
    });
}

test("a pull request into main is reviewed", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main" }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("a warning requests changes", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["REQUEST_CHANGES"]);
});

test("a warning requests changes even when a protected file also changed", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: ".github/workflows/ci.yml" })] });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["REQUEST_CHANGES"]);
});

test("a clean change is approved", async () => {
    const world = worldWith();

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("suggestions alone do not stop an approval", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding({ severity: "suggestion" })], notJudged: [] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("a protected file posts a comment and waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "reviewer/services/review/decideReview.ts" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a change to the Dev Bible without findings is approved", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "standards/dev-bible.md" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("a change over 3,000 lines waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 3001, deletions: 0 })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a change of exactly 3,000 lines is approved", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 3000, deletions: 0 })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("anything Claude could not judge waits for the owner", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [], notJudged: [{ file: "src/volume.ts", reason: "Needs running to judge." }] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /Needs running to judge\./);
});

test("a binary file waits for the owner even when Claude says nothing about it", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 0, deletions: 0, isBinary: true, path: "docs/logo.png" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a changed submodule pin waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 1, deletions: 1, isSubmodule: true, path: "vendor/library" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a diff cut at the size limit waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ isDiffTruncated: true });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("an exact copy of the synced standards passes without Claude", async () => {
    const world = worldWith();
    const workflow = "name: CI\n";
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, workflow);
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", workflow);

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
    assert.equal(world.claude.prompts.length, 0);
});

test("a protected file that differs from the standards waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, "name: CI\non: push\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", "name: CI\n");

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("an exact copy among other changes is not counted as protected", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: "LICENSE" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:LICENSE`, "MIT License\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/LICENSE", "MIT License\n");

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
    assert.equal(world.claude.prompts.length, 1);
});

test("a develop-to-main pull request of passed work is approved without Claude", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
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
    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a head that moves before posting starts the review again on the new head", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });

    await review(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => [posted.review.commitId, posted.review.event]), [[NEW_HEAD_COMMIT, "APPROVE"]]);
});

test("a review that starts again says so in the log, with the repo and the number", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });

    await review(world);

    assert.equal(world.logger.lines[1], "info paramorph-core#12: changed during the review; starting again");
});

test("a target branch that moves during the review does not start it again", async () => {
    const world = worldWith();
    world.claude.onFirstReview = async () => world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await review(world);

    assert.deepEqual([world.claude.prompts.length, postedEvents(world)], [1, ["APPROVE"]]);
});

test("another target branch before posting starts the review again on its tip", async () => {
    const world = worldWith();
    world.gateway.branchHeads.set("main", NEW_BASE_COMMIT);
    changeDuringReview(world, { baseBranch: "main" });

    await review(world);

    assert.deepEqual(world.workspaces.requests.map(({ baseCommitId }) => baseCommitId), [BASE_COMMIT, NEW_BASE_COMMIT]);
    assert.equal(world.gateway.postedReviews.length, 1);
});

for (const [change, changes, kind] of [
    ["gets a head whose CI still runs", { headCommitId: NEW_HEAD_COMMIT }, "ci-not-passed"],
    ["changes to a branch that gets no reviews", { baseBranch: "feature/other" }, "other-target"],
] as const) {
    test(`a pull request that ${change} during its review gets nothing posted`, async () => {
        const world = worldWith();
        world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "pending");
        changeDuringReview(world, changes);

        const outcome = await review(world);

        assert.deepEqual([outcome.kind, world.claude.prompts.length, postedEvents(world)], [kind, 1, []]);
    });
}

test("a target branch whose tip cannot be read ends the review without an attempt", async () => {
    const world = worldWith();
    world.gateway.branchHeads.clear();

    const outcome = await review(world);

    assert.deepEqual(outcome, { error: { category: "not-found", message: "no branch develop" }, hasGivenUp: false, kind: "failed" });
    assert.equal(world.ledger.attempts.size, 0);
});

test("a plan limit whose wait cannot be recorded is logged and posts nothing", async () => {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");
    world.ledger.backOffUntil = async () => fail("unavailable", "the state is locked");

    await review(world);

    assert.deepEqual(postedEvents(world), []);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not record the wait for Claude's plan limit: the state is locked"));
});

test("a posted review stands when its failed attempts cannot be cleared", async () => {
    const world = worldWith();
    world.ledger.clearAttempts = async () => fail("unavailable", "the state is locked");

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.deepEqual(postedEvents(world), ["APPROVE"]);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not clear the failed attempts: the state is locked"));
});

test("a failed attempt that cannot be counted ends the review, so it does not repeat for ever", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code took too long");
    world.ledger.recordAttempt = async () => fail("unavailable", "the state is locked");

    const outcome = await review(world);

    assert.ok(outcome.kind === "failed" && outcome.hasGivenUp);
    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not count the failed attempts: the state is locked"));
});

test("an overload that cannot be counted ends the review", async () => {
    const world = worldWith();
    world.claude.answer = OVERLOADED;
    world.ledger.recordAttempt = async () => fail("unavailable", "the state is locked");

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not count the overloads: the state is locked"));
});

test("a posted review whose overloads cannot be cleared says so in the log", async () => {
    const world = worldWith();
    world.ledger.clearAttempts = async () => fail("unavailable", "the state is locked");

    await review(world);

    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not clear the overloads: the state is locked"));
});

test("a state file that the disk refuses ends a failed review", async (t) => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    t.after(() => rm(stateDirectory, { force: true, recursive: true }));
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code took too long");
    // A folder in place of the file, so the disk refuses to read it.
    world.services.ledger = aStateStore(stateDirectory, `${stateDirectory}.lock`);

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
});

for (const isDryRun of [false, true]) {
    test(`a ${isDryRun ? "dry run" : "review"} does not start while another run holds the pull request's lock`, async () => {
        const world = worldWith();
        const lockPullRequest = createLocks();
        await lockPullRequest(PULL_REQUEST_NUMBER);

        const outcome = await review(world, { isDryRun, lockPullRequest });

        assert.deepEqual([outcome.kind, world.claude.prompts.length, postedEvents(world)], ["locked", 0, []]);
    });
}

test("a finished review gives its pull request's lock back", async () => {
    const world = worldWith();
    const lockPullRequest = createLocks();

    await review(world, { lockPullRequest });

    const lock = await lockPullRequest(PULL_REQUEST_NUMBER);
    assert.equal(lock.isOk, true);
});

test("a review that starts again holds its pull request's lock the whole time", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });
    const { events, lockPullRequest } = aRecordingLock();

    await review(world, { lockPullRequest });

    assert.deepEqual([events, world.claude.prompts.length], [["take 12", "release 12"], 2]);
});

test("a pull request closed during its review ends it after one Claude run, with no review", async () => {
    const world = worldWith();
    changeDuringReview(world, { isOpen: false });

    const outcome = await review(world);

    assert.deepEqual([outcome.kind, world.claude.prompts.length, postedEvents(world)], ["closed", 1, []]);
});

test("a pull request that is already closed gets no lock, no Claude run and no review", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
    const { events, lockPullRequest } = aRecordingLock();

    const outcome = await review(world, { lockPullRequest });

    assert.deepEqual([outcome.kind, events, world.claude.prompts.length, postedEvents(world)], ["closed", [], 0, []]);
});

test("every log line about a review names its pull request", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.deepEqual(world.logger.lines, [
        "info paramorph-core#12: review started",
        "info paramorph-core#12: changed during the review; starting again",
        "info paramorph-core#12: review started",
        "error paramorph-core#12: review failed: unavailable: GitHub is down",
        "info paramorph-core#12: failed attempts at this commit: 1, limit 3",
    ]);
});

test("a pull request that keeps changing is reviewed three times and never posted", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: readCount % 2 === 0 ? "main" : "develop" }));
    };

    const outcome = await review(world);

    assert.deepEqual([outcome.kind, world.claude.prompts.length, postedEvents(world)], ["kept-changing", 3, []]);
});

test("an error posts nothing and never approves", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code ended with error_during_execution");

    const outcome = await review(world);

    assert.deepEqual([outcome.kind, postedEvents(world)], ["failed", []]);
});

test("the third failed attempt says so in a review that comments", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code ran past its time limit");
    await review(world);
    await review(world);
    const eventsBefore = postedEvents(world);

    await review(world);

    assert.deepEqual([eventsBefore, postedEvents(world)], [[], ["COMMENT"]]);
    assert.equal(world.gateway.postedReviews[0]?.review.commitId, HEAD_COMMIT);
    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
});

test("the review that could not finish names no error, because the page is public", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "an-internal-detail");

    await review(world);
    await review(world);
    await review(world);

    assert.doesNotMatch(world.gateway.postedReviews[0]?.review.body ?? "", /an-internal-detail/);
});

test("a review by hand starts Claude again after three failed attempts", async () => {
    const world = worldWith();
    const { answer } = world.claude;
    world.claude.answer = fail("timeout", "no answer");
    await review(world);
    await review(world);
    await review(world);
    world.claude.answer = answer;

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.deepEqual(postedEvents(world), ["COMMENT", "APPROVE"]);
    assert.equal(world.ledger.attempts.size, 0);
});

test("a review by hand that fails again does not say a second time that it could not finish", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await review(world);
    await review(world);
    await review(world);

    await review(world);

    assert.equal(world.claude.prompts.length, 4);
    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

for (const method of ["postReview", "readLatestReview"]) {
    test(`the reviewer has not given up when ${method} fails after the third failed attempt`, async () => {
        const world = worldWith();
        world.claude.answer = fail("timeout", "no answer");
        world.gateway.failures.set(method, { category: "unavailable", message: "GitHub is down" });
        await review(world);
        await review(world);

        const outcome = await review(world);

        assert.deepEqual(outcome, { error: { category: "timeout", message: "no answer" }, hasGivenUp: false, kind: "failed" });
        assert.deepEqual(postedEvents(world), []);
    });
}

test("a plan limit posts nothing, waits, and counts no attempt", async () => {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");

    await review(world);

    assert.deepEqual(postedEvents(world), []);
    assert.notEqual(world.ledger.limitedUntil, null);
    assert.equal(world.ledger.attempts.size, 0);
});

/** @returns The fakes after this many reviews in a row that Claude was too busy for. */
async function reviewUnderOverload(reviewCount: number): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = OVERLOADED;
    for (let count = 0; count < reviewCount; count += 1) {
        await review(world);
    }
    return world;
}

test("the eleventh overload posts nothing, and the log says how many there were", async () => {
    const world = await reviewUnderOverload(11);

    assert.deepEqual(postedEvents(world), []);
    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: overloads at this commit: 11, limit 12");
});

test("the twelfth overload ends the review the way a third failed attempt does", async () => {
    const world = await reviewUnderOverload(12);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
});

for (const [description, overloadCount, promptCount] of [["after eleven overloads", 11, 12], ["no more after twelve overloads", 12, 12]] as const) {
    test(`a poll starts Claude ${description} at one head commit`, async () => {
        const world = await reviewUnderOverload(overloadCount);

        await review(world, { isAttemptLimited: true });

        assert.equal(world.claude.prompts.length, promptCount);
    });
}

test("the thirteenth overload, met by a review by hand, ends the review too and is not said again", async () => {
    const world = await reviewUnderOverload(12);

    const outcome = await review(world);

    assert.ok(outcome.kind === "failed" && outcome.hasGivenUp);
    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("overloads count for the head commit, also when the target branch moves", async () => {
    const world = await reviewUnderOverload(11);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a new head commit starts with no overloads", async () => {
    const world = await reviewUnderOverload(11);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));

    await review(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: overloads at this commit: 1, limit 12");
});

test("overloads do not add to the failed attempts", async () => {
    const world = await reviewUnderOverload(11);
    world.claude.answer = fail("timeout", "no answer");

    await review(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: failed attempts at this commit: 1, limit 3");
});

test("failed attempts do not add to the overloads", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await review(world);
    await review(world);
    world.claude.answer = OVERLOADED;

    await review(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: overloads at this commit: 1, limit 12");
});

test("a finished review forgets the overloads", async () => {
    const world = worldWith();
    const { answer } = world.claude;
    world.claude.answer = OVERLOADED;
    await review(world);
    world.claude.answer = answer;

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

for (const [category, resumeAt] of [["overloaded", "2026-12-25T12:10:00.000Z"], ["plan-limit", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a review that ends as ${category} pauses the polls until ${resumeAt}`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world);

        assert.equal(world.ledger.limitedUntil?.toISOString(), resumeAt);
    });
}

test("an answer that fails the schema never passes", async () => {
    const world = worldWith();
    world.claude.answer = fail("invalid-output", "a finding names a file that is not in the change");

    await review(world);

    assert.deepEqual(postedEvents(world), []);
});

test("a review that cannot be posted ends as a failure and counts an attempt", async () => {
    const world = worldWith();
    const error = { category: "unavailable", message: "POST /reviews returned 502" } as const;
    world.gateway.failures.set("postReview", error);

    const outcome = await review(world);

    assert.deepEqual(outcome, { error, hasGivenUp: false, kind: "failed" });
    assert.equal(world.ledger.attempts.size, 1);
});

test("findings go in the review body and never in inline comments", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    const posted = world.gateway.postedReviews[0]?.review;
    assert.ok((posted?.body ?? "").includes(toInlineCode("src/volume.ts:3")));
    assert.equal(posted?.comments, undefined);
});

test("a finding on a line of the diff is told apart from one GitHub would refuse there", async () => {
    const world = worldWith();
    world.gateway.changedFiles.set(PULL_REQUEST_NUMBER, [aPullRequestFile()]);
    useClaude(world, new FakeClaude({ findings: [aFinding({ line: 90, title: "Far away" }), aFinding({ title: "On its line" })], notJudged: [] }));

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /On its line[\s\S]*Could not be placed on a line of the diff:[\s\S]*Far away/);
});

test("a review still posts every finding when GitHub's file list cannot be read", async () => {
    const world = worldWith();
    world.gateway.failures.set("listChangedFiles", { category: "unavailable", message: "GitHub is down" });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /Could not be placed on a line of the diff:[\s\S]*The new volume has no test/);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not read the lines of the diff: GitHub is down"));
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
    const fakeKey = `AIza${"Q".repeat(35)}`;
    useClaude(world, new FakeClaude({ findings: [aFinding({ issue: `const key = "${fakeKey}";` })], notJudged: [] }));

    await review(world);

    assert.doesNotMatch(world.gateway.postedReviews[0]?.review.body ?? "", new RegExp(fakeKey));
});

test("a dry run posts nothing", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    const outcome = await review(world, { isDryRun: true });

    assert.deepEqual([outcome.kind, postedEvents(world)], ["decided", []]);
});

test("a dry run that fails counts no attempt and pauses no poll", async () => {
    const world = worldWith();
    world.claude.answer = OVERLOADED;

    const outcome = await review(world, { isDryRun: true });

    assert.deepEqual([outcome.kind, world.ledger.attempts.size, world.ledger.limitedUntil], ["failed", 0, null]);
});

test("a dry run reviews a closed pull request", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world, { isDryRun: true });

    assert.equal(outcome.kind, "decided");
});

test("the job folder is removed even when Claude fails", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code could not start");

    await review(world);

    assert.equal(world.workspaces.removedCount, world.workspaces.openCount);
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

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a CI result that cannot be read never passes", async () => {
    const world = worldWith();
    world.gateway.failures.set("readPipelineState", { category: "unavailable", message: "GET /check-runs returned 502" });

    const outcome = await review(world);

    assert.deepEqual([outcome.kind, postedEvents(world)], ["failed", []]);
});

test("a CI result that cannot be read counts no attempt", async () => {
    const world = worldWith();
    world.gateway.failures.set("readPipelineState", { category: "unavailable", message: "GET /check-runs returned 502" });

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

