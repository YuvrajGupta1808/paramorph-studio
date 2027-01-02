import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRequest } from "../../../../models/pullRequest.ts";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import { isPolledPullRequest, pollRepositories, type PollServices } from "../../../../services/review/pollRepositories.ts";
import { formatReviewHeading } from "../../../../services/review/reviewHeading.ts";
import type { PullRequestLocker } from "../../../../services/review/reviewPullRequest.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { buildPullRequest, buildRepository, BASE_COMMIT, HEAD_COMMIT, IDLE_STATE, NEW_BASE_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { buildPollServices, createRecordingLock, createReviewWorld, createLocks, type FakeReviewWorld, fixedClock, takeAnyLock } from "../../../fakes/fakeServices.ts";

const FIRST_AND_SECOND = [buildPullRequest(), buildPullRequest({ headCommitId: NEW_HEAD_COMMIT, number: 13 })];
const REPOSITORY = buildRepository();

function createWorld(pullRequests: PullRequest[]): FakeReviewWorld {
    const world = createReviewWorld(new FakeGateway(REPOSITORY));
    for (const pullRequest of pullRequests) {
        world.gateway.pullRequests.set(pullRequest.number, pullRequest);
        world.gateway.pipelineStates.set(pullRequest.headCommitId, "passed");
    }
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.branchHeads.set("main", BASE_COMMIT);
    return world;
}

function poll(world: FakeReviewWorld, state: ReviewerState = IDLE_STATE, lockPullRequest: PullRequestLocker = takeAnyLock, overrides: Partial<PollServices> = {}) {
    return pollRepositories(buildPollServices(world, state, { createPullRequestLocker: () => lockPullRequest, ...overrides }));
}

test("a poll takes an open pull request from the same repo into develop or main", () => {
    assert.equal(isPolledPullRequest(buildPullRequest(), REPOSITORY), true);
    assert.equal(isPolledPullRequest(buildPullRequest({ baseBranch: "main" }), REPOSITORY), true);
});

test("a poll leaves forks, drafts and other target branches alone", () => {
    assert.equal(isPolledPullRequest(buildPullRequest({ headRepository: "stranger/paramorph-core" }), REPOSITORY), false);
    assert.equal(isPolledPullRequest(buildPullRequest({ headRepository: "" }), REPOSITORY), false);
    assert.equal(isPolledPullRequest(buildPullRequest({ isDraft: true }), REPOSITORY), false);
    assert.equal(isPolledPullRequest(buildPullRequest({ baseBranch: "feature/other" }), REPOSITORY), false);
});

test("a poll reviews a new pull request and skips a fork", async () => {
    const fork = buildPullRequest({ headCommitId: "f".repeat(40), headRepository: "stranger/paramorph-core", number: 13 });
    const world = createWorld([buildPullRequest(), fork]);

    await poll(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12]);
});

for (const [kind, overrides] of Object.entries({ draft: { isDraft: true }, fork: { headRepository: "stranger/paramorph-core" } })) {
    test(`a poll does not even read a ${kind}`, async () => {
        const world = createWorld([buildPullRequest(overrides)]);

        await poll(world);

        assert.equal(world.gateway.readPullRequestCount, 0);
    });
}

test("a paused reviewer polls nothing", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world, { ...IDLE_STATE, isPaused: true });

    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a poll reviews nothing while a wait for Claude is in force", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world, { ...IDLE_STATE, limitedUntil: "2026-12-25T13:00:00Z" });

    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a poll reviews again from the moment the wait for Claude ends", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world, { ...IDLE_STATE, limitedUntil: fixedClock.now().toISOString() });

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a finished review is not repeated", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world);
    await poll(world);

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a poll does not read the target branch's tip for a pull request that needs no review", async () => {
    const world = createWorld([buildPullRequest()]);
    await poll(world);
    let readCount = 0;
    world.gateway.readBranchHead = async () => {
        readCount += 1;
        return succeed(BASE_COMMIT);
    };

    await poll(world);

    assert.equal(readCount, 0);
});

test("a finished review is not repeated when the target branch moves", async () => {
    const world = createWorld([buildPullRequest()]);
    await poll(world);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await poll(world);

    assert.equal(world.claude.prompts.length, 1);
});

/** Posts the review that accept posts. */
async function acceptHead(world: FakeReviewWorld, commitId: string): Promise<void> {
    await world.gateway.postReview(12, { body: formatReviewHeading("Accepted by the owner"), commitId, event: "APPROVE" });
}

// The poll reads the list first and the pull request itself second.
function changeAfterList(world: FakeReviewWorld, overrides: Partial<PullRequest>): void {
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 1) {
            world.gateway.pullRequests.set(12, buildPullRequest(overrides));
        }
    };
}

test("a push and an accept between the list and the lock: the accept stands", async () => {
    const world = createWorld([buildPullRequest()]);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    changeAfterList(world, { headCommitId: NEW_HEAD_COMMIT });

    await poll(world, IDLE_STATE, async () => {
        await acceptHead(world, NEW_HEAD_COMMIT);
        return takeAnyLock();
    });

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [0, 1]);
});

/** @returns A pull request that gets a new head commit while Claude reviews the old one. */
function createWorldWithPushDuringReview(overrides: Partial<PullRequest> = {}): FakeReviewWorld {
    const world = createWorld([buildPullRequest()]);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    world.claude.onFirstReview = async () => void world.gateway.pullRequests.set(12, buildPullRequest({ headCommitId: NEW_HEAD_COMMIT, ...overrides }));
    return world;
}

test("a pull request that gets a new head and becomes a draft while Claude reviews gets nothing posted", async () => {
    const world = createWorldWithPushDuringReview({ isDraft: true });

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [1, 0]);
});

test("a review that starts again on a head that the reviewer already approved posts nothing", async () => {
    const world = createWorldWithPushDuringReview();
    await acceptHead(world, NEW_HEAD_COMMIT);

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [1, 1]);
});

test("a review that starts again and is not needed any more says so in the log", async () => {
    const world = createWorldWithPushDuringReview({ isDraft: true });

    await poll(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: not-needed");
});

for (const [category, level] of [["held", "info"], ["unavailable", "error"]] as const) {
    test(`a pull request's lock that is ${category} is logged as ${level}`, async () => {
        const world = createWorld([buildPullRequest()]);

        await poll(world, IDLE_STATE, async () => fail(category, "no lock"));

        assert.deepEqual(world.logger.lines, [`${level} paramorph-core#12: not reviewed: no lock`]);
    });
}

test("a review that ends in an exception releases its pull request's lock", async () => {
    const world = createWorld([buildPullRequest()]);
    world.claude.review = () => Promise.reject(new Error("a bug"));
    const { events, lockPullRequest } = createRecordingLock();

    await poll(world, IDLE_STATE, lockPullRequest);

    assert.deepEqual(events, ["take 12", "release 12"]);
});

test("a round that cannot be recorded is logged", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world, IDLE_STATE, takeAnyLock, { recordRound: async () => fail("unavailable", "the state is locked") });

    assert.ok(world.logger.lines.includes("error could not record the round: the state is locked"));
});

test("a pull request that needs no review leaves no line in the log", async () => {
    const world = createWorld([buildPullRequest()]);
    await poll(world);
    world.logger.lines = [];

    await poll(world);

    assert.deepEqual(world.logger.lines, []);
});

test("the log says when a review started, what it cost and how it ended", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world);

    assert.deepEqual(world.logger.lines, [
        "info paramorph-core#12: review started",
        "info paramorph-core#12: looked at head aaaaaaa, target develop at bbbbbbb: Claude took 90 s at xhigh effort, 8 turns, 40000 input and 3000 output tokens",
        "info paramorph-core#12: decided",
    ]);
});

for (const pipelineState of ["failed", "pending"] as const) {
    /** @returns The fakes after a poll over a pull request in this state, and what happened to its lock. */
    const pollWithoutGreenCi = async () => {
        const world = createWorld([buildPullRequest()]);
        world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);
        const { events, lockPullRequest } = createRecordingLock();
        await poll(world, IDLE_STATE, lockPullRequest);
        return { ...world, events };
    };

    test(`a poll takes no lock for a pull request whose CI is ${pipelineState}`, async () => {
        const { events } = await pollWithoutGreenCi();

        assert.deepEqual(events, []);
    });

    test(`a poll posts nothing on a pull request whose CI is ${pipelineState}`, async () => {
        const { gateway } = await pollWithoutGreenCi();

        assert.deepEqual(gateway.postedReviews, []);
    });

    test(`a poll writes no log line about a pull request whose CI is ${pipelineState}`, async () => {
        const { logger } = await pollWithoutGreenCi();

        assert.deepEqual(logger.lines, []);
    });
}

test("a pull request that gets a head whose CI still runs while Claude reviews says so in the log", async () => {
    const world = createWorldWithPushDuringReview();
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "pending");

    await poll(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: ci-not-passed");
});

test("a repo whose pull requests cannot be listed is logged", async () => {
    const world = createWorld([buildPullRequest()]);
    world.gateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });

    await poll(world);

    assert.deepEqual(world.logger.lines, ["error paramorph-core: GitHub is down"]);
});

// Only one read fails, so a review that went on regardless would post.
function failReviewsRead(world: FakeReviewWorld, failingReadNumber: number): void {
    const readLatestReview = world.gateway.readLatestReview.bind(world.gateway);
    let readCount = 0;
    world.gateway.readLatestReview = async (pullRequestNumber, commitId) => {
        readCount += 1;
        return readCount === failingReadNumber ? fail("unavailable", "GitHub is down") : readLatestReview(pullRequestNumber, commitId);
    };
}

function losePullRequestAfterList(world: FakeReviewWorld): void {
    world.gateway.onReadPullRequest = (readCount) => void (readCount === 1 && world.gateway.pullRequests.delete(12));
}

for (const [reason, breakRead, message] of [
    ["the pull request cannot be read", losePullRequestAfterList, "not-found: no such pull request"],
    ["its reviews cannot be read before the lock", (world: FakeReviewWorld) => failReviewsRead(world, 1), "unavailable: GitHub is down"],
    ["its reviews cannot be read under the lock", (world: FakeReviewWorld) => failReviewsRead(world, 2), "unavailable: GitHub is down"],
] as const) {
    test(`a review that cannot start because ${reason} is logged`, async () => {
        const world = createWorld([buildPullRequest()]);
        breakRead(world);

        await poll(world);

        assert.ok(world.logger.lines.includes(`error paramorph-core#12: review failed: ${message}`));
    });

    test(`a poll skips a pull request and goes on to the next one when ${reason}`, async () => {
        const world = createWorld(FIRST_AND_SECOND);
        breakRead(world);

        await poll(world);

        // A later round of the same poll can take the first one again.
        assert.equal(world.gateway.postedReviews[0]?.pullRequestNumber, 13);
    });
}

test("a poll skips a pull request and goes on to the next one when it is locked", async () => {
    const world = createWorld(FIRST_AND_SECOND);
    const lockPullRequest = createLocks();
    await lockPullRequest(12);

    await poll(world, IDLE_STATE, lockPullRequest);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [13]);
});

test("a poll takes no lock for a pull request that needs no review", async () => {
    const world = createWorld([buildPullRequest()]);
    await poll(world);
    const { events, lockPullRequest } = createRecordingLock();

    await poll(world, IDLE_STATE, lockPullRequest);

    assert.deepEqual(events, []);
});

test("a poll reads CI and then the reviews before the lock, and again under it", async () => {
    const world = createWorld([buildPullRequest()]);
    const { events, lockPullRequest } = createRecordingLock();
    const readLatestReview = world.gateway.readLatestReview.bind(world.gateway);
    const readPipelineState = world.gateway.readPipelineState.bind(world.gateway);
    world.gateway.readLatestReview = async (pullRequestNumber, commitId) => {
        events.push("read the reviews");
        return readLatestReview(pullRequestNumber, commitId);
    };
    world.gateway.readPipelineState = async (commitId) => {
        events.push("read CI");
        return readPipelineState(commitId);
    };

    await poll(world, IDLE_STATE, lockPullRequest);

    // The review itself reads neither again.
    assert.deepEqual(events, ["read CI", "read the reviews", "take 12", "read CI", "read the reviews", "release 12"]);
});

test("a commit the owner accepts just before a poll takes its lock is not reviewed", async () => {
    const world = createWorld([buildPullRequest()]);

    await poll(world, IDLE_STATE, async () => {
        await acceptHead(world, HEAD_COMMIT);
        return takeAnyLock();
    });

    assert.equal(world.claude.prompts.length, 0);
});

for (const [change, overrides] of Object.entries({ closed: { isOpen: false }, "made a draft": { isDraft: true }, retargeted: { baseBranch: "feature/other" } })) {
    test(`a pull request that is ${change} after the list was read is not reviewed`, async () => {
        const world = createWorld([buildPullRequest()]);
        world.gateway.branchHeads.set("feature/other", BASE_COMMIT);
        changeAfterList(world, overrides);

        await poll(world);

        assert.equal(world.gateway.postedReviews.length, 0);
        assert.equal(world.claude.prompts.length, 0);
    });
}

test("a poll goes on to the next pull request when a posted review cannot be recorded", async () => {
    const second = buildPullRequest({ headCommitId: "f".repeat(40), number: 13 });
    const world = createWorld([buildPullRequest(), second]);
    world.ledger.clearFailures = async () => fail("unavailable", "the state is locked");

    await poll(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12, 13]);
});

test("an owner's accept stands when the target branch moves", async () => {
    const world = createWorld([buildPullRequest()]);
    await acceptHead(world, HEAD_COMMIT);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [0, 1]);
});

for (const [category, resumeAt] of [["overloaded", "2026-12-25T12:10:00.000Z"], ["plan-limit", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a poll whose review ended as ${category} says until when it waits`, async () => {
        const world = createWorld([buildPullRequest()]);
        world.claude.answer = fail(category, "no answer");

        const { summary } = await poll(world);

        assert.equal(summary, `started nothing more: waiting for Claude until ${resumeAt}; reviews running: 0`);
    });
}

test("a pull request closed during its review is reviewed again once it is reopened", async () => {
    const world = createWorld([buildPullRequest()]);
    world.gateway.onReadPullRequest = (readCount) => {
        world.gateway.pullRequests.set(12, buildPullRequest({ isOpen: readCount === 1 }));
    };
    await poll(world);
    const reviewsWhileClosed = world.gateway.postedReviews.length;
    world.gateway.onReadPullRequest = () => undefined;
    world.gateway.pullRequests.set(12, buildPullRequest());

    await poll(world);

    assert.equal(reviewsWhileClosed, 0);
    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a pull request is reviewed once its CI passes", async () => {
    const world = createWorld([buildPullRequest()]);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "failed");
    await poll(world);
    const reviewCountBefore = world.gateway.postedReviews.length;
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");

    await poll(world);

    assert.deepEqual([reviewCountBefore, world.gateway.postedReviews.length], [0, 1]);
});

/** @returns A pull request that three polls failed to review, with the target branch moved after the second. */
async function createWorldOutOfAttempts(): Promise<FakeReviewWorld> {
    const world = createWorld([buildPullRequest()]);
    world.claude.answer = fail("timeout", "no answer");
    await poll(world);
    await poll(world);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
    await poll(world);
    return world;
}

test("failed attempts count for the head commit, also when the target branch moves", async () => {
    const { gateway } = await createWorldOutOfAttempts();

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.review.event), ["COMMENT"]);
});

/** @returns The same fakes after one more poll, with the target branch moved again. */
async function pollOutOfAttempts(): Promise<FakeReviewWorld> {
    const world = await createWorldOutOfAttempts();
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

test("a new commit gets a review after three failed attempts at the old one", async () => {
    const world = await createWorldOutOfAttempts();
    world.gateway.pullRequests.set(12, buildPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");

    await poll(world);

    assert.equal(world.claude.prompts.length, 4);
});

/** @returns The fakes after three failed attempts, while GitHub takes no review. */
async function pollWithoutPosting(): Promise<FakeReviewWorld> {
    const world = createWorld([buildPullRequest()]);
    world.claude.answer = fail("timeout", "no answer");
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });
    await poll(world);
    await poll(world);
    await poll(world);
    return world;
}

test("a review that could not finish and cannot be posted is logged", async () => {
    const { logger } = await pollWithoutPosting();

    assert.ok(logger.lines.includes("error paramorph-core#12: could not end the unfinished review: GitHub is down"));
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

/** @returns The fakes after a poll that could not read how many attempts failed. */
async function pollWithoutReadableCount(): Promise<FakeReviewWorld> {
    const world = createWorld([buildPullRequest()]);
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
