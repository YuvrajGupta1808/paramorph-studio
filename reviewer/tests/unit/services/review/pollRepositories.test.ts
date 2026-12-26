import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRequest } from "../../../../models/pullRequest.ts";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import { isPolledPullRequest, pollRepositories, type PollServices } from "../../../../services/review/pollRepositories.ts";
import { formatReviewHeading } from "../../../../services/review/reviewHeading.ts";
import type { PullRequestLocker } from "../../../../services/review/reviewPullRequest.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { aPullRequest, aRepository, BASE_COMMIT, HEAD_COMMIT, NEW_BASE_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { aRecordingLock, aReviewWorld, createLocks, type FakeReviewWorld, fixedClock, limitStateReads, limitWait, takeAnyLock } from "../../../fakes/fakeServices.ts";

const FIRST_AND_SECOND = [aPullRequest(), aPullRequest({ headCommitId: NEW_HEAD_COMMIT, number: 13 })];
const IDLE_STATE: ReviewerState = { attempts: {}, lastPollFinishedAt: null, lastPollSummary: null, limitedUntil: null, paused: false };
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

function poll(
    world: FakeReviewWorld,
    state: ReviewerState = IDLE_STATE,
    lockPullRequest: PullRequestLocker = takeAnyLock,
    recordPoll: PollServices["recordPoll"] = async () => succeed(undefined),
) {
    const polling = pollRepositories({
        clock: fixedClock,
        gatewayFor: () => world.gateway,
        loadState: limitStateReads(async () => succeed({ ...state, limitedUntil: world.ledger.limitedUntil?.toISOString() ?? state.limitedUntil })),
        logger: world.logger,
        pullRequestLockerFor: () => lockPullRequest,
        recordPoll,
        repositories: [REPOSITORY],
        reviewServicesFor: () => world.services,
        // Each review here ends by itself, so no round has to start by time.
        sleep: () => new Promise(() => undefined),
    });
    return limitWait(polling);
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

    const { summary } = await poll(world, { ...IDLE_STATE, paused: true });

    assert.match(summary, /paused/);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a poll waits while Claude's plan limit is in force", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, { ...IDLE_STATE, limitedUntil: "2026-12-25T13:00:00Z" });

    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a poll reviews again from the moment the plan limit ends", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, { ...IDLE_STATE, limitedUntil: fixedClock.now().toISOString() });

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a finished review is not repeated", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world);
    await poll(world);

    assert.equal(world.gateway.postedReviews.length, 1);
});

test("a poll does not read the target branch's tip for a pull request that needs no review", async () => {
    const world = worldWith([aPullRequest()]);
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
    const world = worldWith([aPullRequest()]);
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

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [0, 1]);
});

test("a pull request that gets a new head and becomes a draft while Claude reviews gets nothing posted", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    world.claude.onFirstReview = async () => void world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT, isDraft: true }));

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [1, 0]);
});

test("a review that starts again on a head that the reviewer already approved posts nothing", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    await acceptHead(world, NEW_HEAD_COMMIT);
    world.claude.onFirstReview = async () => void world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [1, 1]);
});

test("a review that starts again and is not needed any more says so in the log", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    world.claude.onFirstReview = async () => void world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT, isDraft: true }));

    await poll(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: not-needed");
});

for (const [category, level] of [["held", "info"], ["unavailable", "error"]] as const) {
    test(`a pull request's lock that is ${category} is logged as ${level}`, async () => {
        const world = worldWith([aPullRequest()]);

        await poll(world, IDLE_STATE, async () => fail(category, "no lock"));

        assert.deepEqual(world.logger.lines, [`${level} paramorph-core#12: not reviewed: no lock`]);
    });
}

test("a review that ends in an exception releases its pull request's lock", async () => {
    const world = worldWith([aPullRequest()]);
    world.claude.review = () => Promise.reject(new Error("a bug"));
    const { events, lockPullRequest } = aRecordingLock();

    await poll(world, IDLE_STATE, lockPullRequest);

    assert.deepEqual(events, ["take 12", "release 12"]);
});

test("a round that cannot be recorded is logged", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, IDLE_STATE, takeAnyLock, async () => fail("unavailable", "the state is locked"));

    assert.ok(world.logger.lines.includes("error could not record the round: the state is locked"));
});

test("a pull request that needs no review leaves no line in the log", async () => {
    const world = worldWith([aPullRequest()]);
    await poll(world);
    world.logger.lines = [];

    await poll(world);

    assert.deepEqual(world.logger.lines, []);
});

test("the log says when a review started and how it ended", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world);

    assert.deepEqual(world.logger.lines, ["info paramorph-core#12: review started", "info paramorph-core#12: decided"]);
});

for (const pipelineState of ["failed", "pending"] as const) {
    test(`a pull request whose CI is ${pipelineState} gets no lock, no review and no line in the log`, async () => {
        const world = worldWith([aPullRequest()]);
        world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);
        const { events, lockPullRequest } = aRecordingLock();

        await poll(world, IDLE_STATE, lockPullRequest);

        assert.deepEqual([events, world.gateway.postedReviews, world.logger.lines], [[], [], []]);
    });
}

test("a pull request that gets a head whose CI still runs while Claude reviews says so in the log", async () => {
    const world = worldWith([aPullRequest()]);
    world.claude.onFirstReview = async () => void world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));

    await poll(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: ci-not-passed");
});

test("a repo whose pull requests cannot be listed is logged", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });

    await poll(world);

    assert.deepEqual(world.logger.lines, ["error paramorph-core: GitHub is down"]);
});

// Only one read fails, so a review that went on regardless would post.
function failReviewsRead(world: FakeReviewWorld, failingRead: number): void {
    const readLatestReview = world.gateway.readLatestReview.bind(world.gateway);
    let readCount = 0;
    world.gateway.readLatestReview = async (pullRequestNumber, commitId) => {
        readCount += 1;
        return readCount === failingRead ? fail("unavailable", "GitHub is down") : readLatestReview(pullRequestNumber, commitId);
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
        assert.equal(world.gateway.postedReviews[0]?.pullRequestNumber, 13);
    });
}

test("a poll skips a pull request and goes on to the next one when it is locked", async () => {
    const world = worldWith(FIRST_AND_SECOND);
    const lockPullRequest = createLocks();
    await lockPullRequest(12);

    await poll(world, IDLE_STATE, lockPullRequest);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [13]);
});

test("a poll takes no lock for a pull request that needs no review", async () => {
    const world = worldWith([aPullRequest()]);
    await poll(world);
    const { events, lockPullRequest } = aRecordingLock();

    await poll(world, IDLE_STATE, lockPullRequest);

    assert.deepEqual(events, []);
});

test("a poll reads CI first, and the reviews before the lock and again under it", async () => {
    const world = worldWith([aPullRequest()]);
    const { events, lockPullRequest } = aRecordingLock();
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

    assert.deepEqual(events.slice(0, 6), ["read CI", "read the reviews", "take 12", "read CI", "read the reviews", "release 12"]);
});

test("a commit the owner accepts just before a poll takes its lock is not reviewed", async () => {
    const world = worldWith([aPullRequest()]);

    await poll(world, IDLE_STATE, async () => {
        await acceptHead(world, HEAD_COMMIT);
        return takeAnyLock();
    });

    assert.equal(world.claude.prompts.length, 0);
});

for (const [change, overrides] of Object.entries({ closed: { isOpen: false }, "made a draft": { isDraft: true }, retargeted: { baseBranch: "feature/other" } })) {
    test(`a pull request that is ${change} after the list was read is not reviewed`, async () => {
        const world = worldWith([aPullRequest()]);
        world.gateway.branchHeads.set("feature/other", BASE_COMMIT);
        changeAfterList(world, overrides);

        await poll(world);

        assert.equal(world.gateway.postedReviews.length, 0);
        assert.equal(world.claude.prompts.length, 0);
    });
}

test("a poll goes on to the next pull request when a posted review cannot be recorded", async () => {
    const second = aPullRequest({ headCommitId: "f".repeat(40), number: 13 });
    const world = worldWith([aPullRequest(), second]);
    world.ledger.clearAttempts = async () => fail("unavailable", "the state is locked");

    await poll(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12, 13]);
});

test("an owner's accept stands when the target branch moves", async () => {
    const world = worldWith([aPullRequest()]);
    await acceptHead(world, HEAD_COMMIT);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [0, 1]);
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
});

test("a pull request is reviewed once its CI passes", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "failed");
    await poll(world);
    const reviewCountBefore = world.gateway.postedReviews.length;
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");

    await poll(world);

    assert.deepEqual([reviewCountBefore, world.gateway.postedReviews.length], [0, 1]);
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
    const world = await worldOutOfAttempts();

    assert.deepEqual(world.gateway.postedReviews.map(({ review }) => review.event), ["COMMENT"]);
});

test("polls start Claude no more after three failed attempts and say it once, also when the target branch moves again", async () => {
    const world = await worldOutOfAttempts();
    world.gateway.branchHeads.set("develop", BASE_COMMIT);

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [3, 1]);
});

test("a new commit gets a review after three failed attempts at the old one", async () => {
    const world = await worldOutOfAttempts();
    world.gateway.pullRequests.set(12, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");

    await poll(world);

    assert.equal(world.claude.prompts.length, 4);
});

test("when the review that could not finish cannot be posted, the next poll posts it without starting Claude", async () => {
    const world = worldWith([aPullRequest()]);
    world.claude.answer = fail("timeout", "no answer");
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });
    await poll(world);
    await poll(world);
    await poll(world);
    world.gateway.failures.clear();

    await poll(world);

    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not say that the review could not finish: GitHub is down"));
    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [3, 1]);
});

test("a poll does not start Claude while the failed attempts cannot be read", async () => {
    const world = worldWith([aPullRequest()]);
    world.ledger.readAttemptCount = async () => fail("unavailable", "the state file cannot be used (EACCES)");

    await poll(world);

    assert.equal(world.claude.prompts.length, 0);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: review failed: unavailable: the state file cannot be used (EACCES)"));
});
