import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRequest } from "../../../../models/pullRequest.ts";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import { formatCheckMarker } from "../../../../services/review/checkMarker.ts";
import { isPolledPullRequest, pollRepositories, type PollServices } from "../../../../services/review/pollRepositories.ts";
import type { CommitLocker } from "../../../../services/review/reviewPullRequest.ts";
import { fail } from "../../../../utils/result.ts";
import { aPullRequest, aRepository, BASE_COMMIT, HEAD_COMMIT, IDLE_STATE, NEW_BASE_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { aPollServices, aRecordingLock, aReviewWorld, createLocks, type FakeReviewWorld, fixedClock, takeAnyLock } from "../../../fakes/fakeServices.ts";

const FIRST_AND_SECOND = [aPullRequest(), aPullRequest({ headCommitId: NEW_HEAD_COMMIT, number: 13 })];
const REPOSITORY = aRepository();

function worldWith(pullRequests: PullRequest[]): FakeReviewWorld {
    const world = aReviewWorld(new FakeGateway(REPOSITORY));
    for (const pullRequest of pullRequests) {
        world.gateway.pullRequests.set(pullRequest.number, pullRequest);
        world.gateway.pipelineStates.set(pullRequest.headCommitId, "passed");
    }
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.branchHeads.set("main", BASE_COMMIT);
    return world;
}

function poll(world: FakeReviewWorld, state: ReviewerState = IDLE_STATE, lockCommit: CommitLocker = takeAnyLock, overrides: Partial<PollServices> = {}) {
    return pollRepositories(aPollServices(world, state, { commitLockerFor: () => lockCommit, ...overrides }));
}

test("a poll takes an open pull request from the same repo into develop or main", () => {
    assert.equal(isPolledPullRequest(aPullRequest(), REPOSITORY), true);
    assert.equal(isPolledPullRequest(aPullRequest({ baseBranch: "main" }), REPOSITORY), true);
});

test("a poll leaves forks, drafts and other target branches alone", () => {
    assert.equal(isPolledPullRequest(aPullRequest({ headRepository: "stranger/paramorph-core" }), REPOSITORY), false);
    assert.equal(isPolledPullRequest(aPullRequest({ headRepository: "" }), REPOSITORY), false);
    assert.equal(isPolledPullRequest(aPullRequest({ isDraft: true }), REPOSITORY), false);
    assert.equal(isPolledPullRequest(aPullRequest({ baseBranch: "feature/other" }), REPOSITORY), false);
});

test("a poll reviews a new pull request and skips a fork", async () => {
    const fork = aPullRequest({ headCommitId: "f".repeat(40), headRepository: "stranger/paramorph-core", number: 13 });
    const world = worldWith([aPullRequest(), fork]);

    await poll(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12]);
});

for (const [kind, overrides] of Object.entries({ draft: { isDraft: true }, fork: { headRepository: "stranger/paramorph-core" } })) {
    test(`a poll does not even read a ${kind}`, async () => {
        const world = worldWith([aPullRequest(overrides)]);

        await poll(world);

        assert.equal(world.gateway.readPullRequestCount, 0);
    });
}

test("a paused reviewer polls nothing", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, { ...IDLE_STATE, paused: true });

    assert.equal(world.gateway.checks.length, 0);
});

test("a poll reviews nothing while a wait for Claude is in force", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, { ...IDLE_STATE, limitedUntil: "2026-12-25T13:00:00Z" });

    assert.equal(world.gateway.checks.length, 0);
});

test("a poll reviews again from the moment the wait for Claude ends", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, { ...IDLE_STATE, limitedUntil: fixedClock.now().toISOString() });

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a finished review is not repeated while the target branch stays put", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world);
    await poll(world);

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a poll reads the target branch's tip once for a pull request that needs no review", async () => {
    const world = worldWith([aPullRequest()]);
    await poll(world);
    const readBranchHead = world.gateway.readBranchHead.bind(world.gateway);
    let readCount = 0;
    world.gateway.readBranchHead = async (branch) => {
        readCount += 1;
        return readBranchHead(branch);
    };

    await poll(world);

    assert.equal(readCount, 1);
});

test("a review is redone when the target branch moves later", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
    await poll(world);

    assert.equal(world.gateway.postedReviews.length, 2);
    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.externalId ?? "", new RegExp(NEW_BASE_COMMIT));
});

async function acceptHead(world: FakeReviewWorld, commitId: string): Promise<void> {
    await world.gateway.createFinishedCheck({
        commitId,
        conclusion: "success",
        detailsUrl: "https://github.invalid",
        externalId: formatCheckMarker({ baseCommitId: BASE_COMMIT, isAccepted: true }),
        output: { summary: "", title: "Accepted by the owner" },
    });
}

// The poll reads the list first and the pull request itself second.
function changeAfterList(world: FakeReviewWorld, overrides: Partial<PullRequest>): void {
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 1) {
            world.gateway.pullRequests.set(12, aPullRequest(overrides));
        }
    };
}

test("a push and an accept between the list and the lock: the accept stands", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    changeAfterList(world, { headCommitId: NEW_HEAD_COMMIT });

    await poll(world, IDLE_STATE, async () => {
        await acceptHead(world, NEW_HEAD_COMMIT);
        return takeAnyLock();
    });

    assert.equal(world.claude.prompts.length, 0);
    assert.equal(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.title, "Accepted by the owner");
});

for (const [change, moveHead] of Object.entries<(world: FakeReviewWorld) => Promise<void>>({
    "becomes a draft": async (world) => void world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT, isDraft: true })),
    "gets its new head accepted": async (world) => {
        world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        await acceptHead(world, NEW_HEAD_COMMIT);
    },
})) {
    test(`a pull request that moves and ${change} while Claude reviews gets nothing written`, async () => {
        const world = worldWith([aPullRequest()]);
        world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
        world.claude.onFirstReview = () => moveHead(world);

        await poll(world);

        assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [1, 0]);
        assert.deepEqual(world.gateway.checks.filter((check) => check.commitId === NEW_HEAD_COMMIT && check.output.title !== "Accepted by the owner"), []);
    });
}

test("a review that starts again and is not needed any more says so in the log", async () => {
    const world = worldWith([aPullRequest()]);
    world.claude.onFirstReview = async () => void world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT, isDraft: true }));

    await poll(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: not-needed");
});

for (const [category, level] of [["held", "info"], ["unavailable", "error"]] as const) {
    test(`a head commit's lock that is ${category} is logged as ${level}`, async () => {
        const world = worldWith([aPullRequest()]);

        await poll(world, IDLE_STATE, async () => fail(category, "no lock"));

        assert.deepEqual(world.logger.lines, [`${level} paramorph-core#12: not reviewed: no lock`]);
    });
}

test("a review that ends in an exception releases its head commit's lock", async () => {
    const world = worldWith([aPullRequest()]);
    world.claude.review = () => Promise.reject(new Error("a bug"));
    const { events, lockCommit } = aRecordingLock();

    await poll(world, IDLE_STATE, lockCommit);

    assert.deepEqual(events, [`take ${HEAD_COMMIT}`, `release ${HEAD_COMMIT}`]);
});

test("a round that cannot be recorded is logged", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, IDLE_STATE, takeAnyLock, { recordRound: async () => fail("unavailable", "the state is locked") });

    assert.ok(world.logger.lines.includes("error could not record the round: the state is locked"));
});

test("a pull request that needs no review leaves no line in the log", async () => {
    const world = worldWith([aPullRequest()]);
    await poll(world);
    world.logger.lines = [];

    await poll(world);

    assert.deepEqual(world.logger.lines, []);
});

test("the log says when a review started, what it cost and how it ended", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world);

    assert.deepEqual(world.logger.lines, [
        "info paramorph-core#12: review started",
        "info paramorph-core#12: looked at head aaaaaaa, target develop at bbbbbbb: Claude took 90 s, 8 turns, 40000 input and 3000 output tokens",
        "info paramorph-core#12: decided",
    ]);
});

for (const [pipelineState, messages] of [
    ["failed", ["looked at head aaaaaaa, target develop at bbbbbbb: Claude was not needed", "decided"]],
    ["pending", ["waiting-for-ci"]],
] as const) {
    test(`a pull request whose CI is ${pipelineState} logs its outcome and no start`, async () => {
        const world = worldWith([aPullRequest()]);
        world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);

        await poll(world);

        assert.deepEqual(world.logger.lines, messages.map((message) => `info paramorph-core#12: ${message}`));
    });
}

test("a repo whose pull requests cannot be listed is logged", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });

    await poll(world);

    assert.deepEqual(world.logger.lines, ["error paramorph-core: GitHub is down"]);
});

// Only one read fails, so a review that went on regardless would open a check.
function failCheckRead(world: FakeReviewWorld, failingReadNumber: number): void {
    const readCheck = world.gateway.readLatestReviewerCheck.bind(world.gateway);
    let readCount = 0;
    world.gateway.readLatestReviewerCheck = async (commitId) => {
        readCount += 1;
        return readCount === failingReadNumber ? fail("unavailable", "GitHub is down") : readCheck(commitId);
    };
}

function losePullRequestAfterList(world: FakeReviewWorld): void {
    world.gateway.onReadPullRequest = (readCount) => void (readCount === 1 && world.gateway.pullRequests.delete(12));
}

for (const [reason, breakRead, message] of [
    ["the pull request cannot be read", losePullRequestAfterList, "not-found: no such pull request"],
    ["its check cannot be read before the lock", (world: FakeReviewWorld) => failCheckRead(world, 1), "unavailable: GitHub is down"],
    ["its check cannot be read under the lock", (world: FakeReviewWorld) => failCheckRead(world, 2), "unavailable: GitHub is down"],
] as const) {
    test(`a review that cannot start because ${reason} is logged`, async () => {
        const world = worldWith([aPullRequest()]);
        breakRead(world);

        await poll(world);

        assert.ok(world.logger.lines.includes(`error paramorph-core#12: review failed: ${message}`));
    });

    test(`a poll skips a pull request and goes on to the next one when ${reason}`, async () => {
        const world = worldWith(FIRST_AND_SECOND);
        breakRead(world);

        await poll(world);

        // A later round of the same poll can take the first one again.
        assert.equal(world.gateway.checks[0]?.commitId, NEW_HEAD_COMMIT);
    });
}

test("a poll skips a pull request and goes on to the next one when its head commit is locked", async () => {
    const world = worldWith(FIRST_AND_SECOND);
    const lockCommit = createLocks();
    await lockCommit(HEAD_COMMIT);

    await poll(world, IDLE_STATE, lockCommit);

    assert.deepEqual(world.gateway.checks.map((check) => check.commitId), [NEW_HEAD_COMMIT]);
});

test("a poll takes no lock for a pull request that needs no review", async () => {
    const world = worldWith([aPullRequest()]);
    await poll(world);
    const { events, lockCommit } = aRecordingLock();

    await poll(world, IDLE_STATE, lockCommit);

    assert.deepEqual(events, []);
});

test("a poll asks again under the head commit's lock whether a review is needed", async () => {
    const world = worldWith([aPullRequest()]);
    const { events, lockCommit } = aRecordingLock();
    const readCheck = world.gateway.readLatestReviewerCheck.bind(world.gateway);
    world.gateway.readLatestReviewerCheck = async (commitId) => {
        events.push("read the check");
        return readCheck(commitId);
    };

    await poll(world, IDLE_STATE, lockCommit);

    // The review itself reads the check once more before it opens its own.
    assert.deepEqual(events, ["read the check", `take ${HEAD_COMMIT}`, "read the check", "read the check", `release ${HEAD_COMMIT}`]);
});

test("a commit the owner accepts just before a poll takes its lock is not reviewed", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, IDLE_STATE, async () => {
        await acceptHead(world, HEAD_COMMIT);
        return takeAnyLock();
    });

    assert.equal(world.gateway.postedReviews.length, 0);
});

for (const [change, overrides] of Object.entries({ closed: { isOpen: false }, "made a draft": { isDraft: true }, retargeted: { baseBranch: "feature/other" } })) {
    test(`a pull request that is ${change} after the list was read is not reviewed`, async () => {
        const world = worldWith([aPullRequest()]);
        world.gateway.branchHeads.set("feature/other", BASE_COMMIT);
        changeAfterList(world, overrides);

        await poll(world);

        assert.equal(world.gateway.checks.length, 0);
        assert.equal(world.claude.prompts.length, 0);
    });
}

test("a pull request that closes after the list was read ends the check it left waiting", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "pending");
    await poll(world);
    world.gateway.onReadPullRequest = () => void world.gateway.pullRequests.set(12, aPullRequest({ isOpen: false }));

    await poll(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a poll goes on to the next pull request when a posted review cannot be recorded", async () => {
    const second = aPullRequest({ headCommitId: "f".repeat(40), number: 13 });
    const world = worldWith([aPullRequest(), second]);
    world.ledger.clearFailures = async () => fail("unavailable", "the state is locked");

    await poll(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12, 13]);
});

test("an owner's accept stands when the target branch moves", async () => {
    const world = worldWith([aPullRequest()]);
    await acceptHead(world, HEAD_COMMIT);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await poll(world);

    assert.equal(world.gateway.postedReviews.length, 0);
});

for (const [category, resumeAt] of [["overloaded", "2026-12-25T12:10:00.000Z"], ["plan-limit", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a poll whose review ended as ${category} says until when it waits`, async () => {
        const world = worldWith([aPullRequest()]);
        world.claude.answer = fail(category, "no answer");

        const { summary } = await poll(world);

        assert.equal(summary, `started nothing more: waiting for Claude until ${resumeAt}; reviews running: 0`);
    });
}

test("a pull request closed during its review is reviewed again once it is reopened", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.onReadPullRequest = (readCount) => {
        world.gateway.pullRequests.set(12, aPullRequest({ isOpen: readCount === 1 }));
    };
    await poll(world);
    const reviewsWhileClosed = world.gateway.postedReviews.length;
    world.gateway.onReadPullRequest = () => undefined;
    world.gateway.pullRequests.set(12, aPullRequest());

    await poll(world);

    assert.equal(reviewsWhileClosed, 0);
    assert.equal(world.gateway.postedReviews.length, 1);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("a review is redone when CI passes on a commit whose CI had failed", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "failed");

    await poll(world);
    await poll(world);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    await poll(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.review.event), ["REQUEST_CHANGES", "APPROVE"]);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

/** @returns A pull request that three polls failed to review, with the target branch moved after the second. */
async function worldOutOfAttempts(): Promise<FakeReviewWorld> {
    const world = worldWith([aPullRequest()]);
    world.claude.answer = fail("timeout", "no answer");
    await poll(world);
    await poll(world);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
    await poll(world);
    return world;
}

test("failed attempts count for the head commit, also when the target branch moves", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

/** @returns The same fakes after one more poll, with the target branch moved again. */
async function pollOutOfAttempts(): Promise<FakeReviewWorld> {
    const world = await worldOutOfAttempts();
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    await poll(world);
    return world;
}

test("polls start Claude no more after three failed attempts, also when the target branch moves again", async () => {
    const { claude } = await pollOutOfAttempts();

    assert.equal(claude.prompts.length, 3);
});

test("polls say once that a review could not finish", async () => {
    const { gateway } = await pollOutOfAttempts();

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["COMMENT"]);
});

test("a poll fails the new check of a commit whose attempts are used up", async () => {
    const { gateway } = await pollOutOfAttempts();

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a new commit gets a review after three failed attempts at the old one", async () => {
    const world = await worldOutOfAttempts();
    world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");

    await poll(world);

    assert.equal(world.claude.prompts.length, 4);
});

/** @returns The fakes after three failed attempts, while GitHub takes no review. */
async function pollWithoutPosting(): Promise<FakeReviewWorld> {
    const world = worldWith([aPullRequest()]);
    world.claude.answer = fail("timeout", "no answer");
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });
    await poll(world);
    await poll(world);
    await poll(world);
    return world;
}

test("the check stays in progress while the review that could not finish cannot be posted", async () => {
    const { gateway } = await pollWithoutPosting();

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

test("a review that could not finish and cannot be posted is logged", async () => {
    const { logger } = await pollWithoutPosting();

    assert.ok(logger.lines.includes("error paramorph-core#12: could not say that the review could not finish: GitHub is down"));
});

/** @returns The same fakes after one more poll, in which GitHub takes reviews again. */
async function pollWithPostingAgain(): Promise<FakeReviewWorld> {
    const world = await pollWithoutPosting();
    world.gateway.failures.clear();
    await poll(world);
    return world;
}

test("the next poll posts the review that could not finish", async () => {
    const { gateway } = await pollWithPostingAgain();

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["COMMENT"]);
});

test("the poll that posts the review that could not finish does not start Claude", async () => {
    const { claude } = await pollWithPostingAgain();

    assert.equal(claude.prompts.length, 3);
});

test("the poll that posts the review that could not finish fails the check", async () => {
    const { gateway } = await pollWithPostingAgain();

    assert.equal(gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

/** @returns The fakes after a poll that could not read how many attempts failed. */
async function pollWithoutReadableCount(): Promise<FakeReviewWorld> {
    const world = worldWith([aPullRequest()]);
    world.ledger.readFailureCount = async () => fail("unavailable", "the state file cannot be used (EACCES)");
    await poll(world);
    return world;
}

test("a poll does not start Claude while the failed attempts cannot be read", async () => {
    const { claude } = await pollWithoutReadableCount();

    assert.equal(claude.prompts.length, 0);
});

test("a poll logs that the failed attempts cannot be read", async () => {
    const { logger } = await pollWithoutReadableCount();

    assert.ok(logger.lines.includes("error paramorph-core#12: review failed: unavailable: the state file cannot be used (EACCES)"));
});
