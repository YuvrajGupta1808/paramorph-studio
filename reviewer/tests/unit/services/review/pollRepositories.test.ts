import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRequest } from "../../../../models/pullRequest.ts";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import { formatCheckMarker } from "../../../../services/review/checkMarker.ts";
import { isPolledPullRequest, pollRepositories, type PollServices } from "../../../../services/review/pollRepositories.ts";
import type { CommitLocker } from "../../../../services/review/reviewPullRequest.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { aPullRequest, aRepository, BASE_COMMIT, HEAD_COMMIT, NEW_BASE_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { aRecordingLock, aReviewWorld, createLocks, type FakeReviewWorld, fixedClock, takeAnyLock } from "../../../fakes/fakeServices.ts";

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
    lockCommit: CommitLocker = takeAnyLock,
    recordPoll: PollServices["recordPoll"] = async () => succeed(undefined),
) {
    return pollRepositories({
        clock: fixedClock,
        commitLockerFor: () => lockCommit,
        gatewayFor: () => world.gateway,
        loadState: async () => succeed(state),
        logger: world.logger,
        recordPoll,
        repositories: [REPOSITORY],
        reviewServicesFor: () => world.services,
    });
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

    const polled = await poll(world, { ...IDLE_STATE, paused: true });

    assert.match(polled.isOk ? polled.value : "", /paused/);
    assert.equal(world.gateway.checks.length, 0);
});

test("a poll reviews nothing while a wait for Claude is in force, and says until when", async () => {
    const world = worldWith([aPullRequest()]);

    const polled = await poll(world, { ...IDLE_STATE, limitedUntil: "2026-12-25T13:00:00Z" });

    assert.deepEqual([polled, world.gateway.checks], [succeed("not polled: waiting for Claude until 2026-12-25T13:00:00Z"), []]);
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

test("a poll stops early once Claude is overloaded", async () => {
    const world = worldWith(FIRST_AND_SECOND);
    world.claude.answer = fail("overloaded", "Claude Code ended with API status 529");

    const polled = await poll(world);

    assert.deepEqual([polled, world.claude.prompts.length], [succeed("stopped early: Claude is overloaded"), 1]);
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

test("a poll releases one head commit's lock before it takes the next one's", async () => {
    const world = worldWith(FIRST_AND_SECOND);
    const { events, lockCommit } = aRecordingLock();

    await poll(world, IDLE_STATE, lockCommit);

    assert.deepEqual(events, [`take ${HEAD_COMMIT}`, `release ${HEAD_COMMIT}`, `take ${NEW_HEAD_COMMIT}`, `release ${NEW_HEAD_COMMIT}`]);
});

test("a review that ends in an exception releases its head commit's lock", async () => {
    const world = worldWith([aPullRequest()]);
    world.claude.review = () => Promise.reject(new Error("a bug"));
    const { events, lockCommit } = aRecordingLock();

    await assert.rejects(poll(world, IDLE_STATE, lockCommit), /a bug/);

    assert.deepEqual(events, [`take ${HEAD_COMMIT}`, `release ${HEAD_COMMIT}`]);
});

for (const [answer, summary] of [
    [null, "polled every repo"],
    [fail("plan-limit", "Claude Code reported a usage limit"), "stopped early: Claude's plan limit was reached"],
] as const) {
    test(`a poll that cannot be recorded is logged and ends as usual: ${summary}`, async () => {
        const world = worldWith([aPullRequest()]);
        world.claude.answer = answer ?? world.claude.answer;

        const polled = await poll(world, IDLE_STATE, takeAnyLock, async () => fail("unavailable", "the state is locked"));

        assert.deepEqual(polled, succeed(summary));
        assert.ok(world.logger.lines.includes("error could not record the poll: the state is locked"));
    });
}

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

for (const [pipelineState, outcome] of [["failed", "decided"], ["pending", "waiting-for-ci"]] as const) {
    test(`a pull request whose CI is ${pipelineState} logs its outcome and no start`, async () => {
        const world = worldWith([aPullRequest()]);
        world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);

        await poll(world);

        assert.deepEqual(world.logger.lines, [`info paramorph-core#12: ${outcome}`]);
    });
}

test("a repo whose pull requests cannot be listed is logged", async () => {
    const world = worldWith([aPullRequest()]);
    world.gateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });

    await poll(world);

    assert.deepEqual(world.logger.lines, ["error paramorph-core: GitHub is down"]);
});

// Only the first read fails, so a review that went on regardless would open a check.
function failFirstCheckRead(world: FakeReviewWorld): void {
    const readCheck = world.gateway.readLatestReviewerCheck.bind(world.gateway);
    world.gateway.readLatestReviewerCheck = async () => {
        world.gateway.readLatestReviewerCheck = readCheck;
        return fail("unavailable", "GitHub is down");
    };
}

function losePullRequestAfterList(world: FakeReviewWorld): void {
    world.gateway.onReadPullRequest = (readCount) => void (readCount === 1 && world.gateway.pullRequests.delete(12));
}

for (const [reason, breakRead, message] of [
    ["the pull request cannot be read", losePullRequestAfterList, "not-found: no such pull request"],
    ["its check cannot be read", failFirstCheckRead, "unavailable: GitHub is down"],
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

        assert.deepEqual(world.gateway.checks.map((check) => check.commitId), [NEW_HEAD_COMMIT]);
    });
}

test("a poll skips a pull request and goes on to the next one when its head commit is locked", async () => {
    const world = worldWith(FIRST_AND_SECOND);
    const lockCommit = createLocks();
    await lockCommit(HEAD_COMMIT);

    await poll(world, IDLE_STATE, lockCommit);

    assert.deepEqual(world.gateway.checks.map((check) => check.commitId), [NEW_HEAD_COMMIT]);
});

test("a poll asks whether a review is needed only while it holds the head commit's lock", async () => {
    const world = worldWith([aPullRequest()]);
    const { events, lockCommit } = aRecordingLock();
    const readCheck = world.gateway.readLatestReviewerCheck.bind(world.gateway);
    world.gateway.readLatestReviewerCheck = async (commitId) => {
        events.push("read the check");
        return readCheck(commitId);
    };

    await poll(world, IDLE_STATE, lockCommit);

    assert.deepEqual([events[0], events[1], events.at(-1)], [`take ${HEAD_COMMIT}`, "read the check", `release ${HEAD_COMMIT}`]);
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
    world.ledger.clearAttempts = async () => fail("unavailable", "the state is locked");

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

test("a poll stops early once Claude reports a plan limit", async () => {
    const second = aPullRequest({ headCommitId: "f".repeat(40), number: 13 });
    const world = worldWith([aPullRequest(), second]);
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");

    const polled = await poll(world);

    assert.match(polled.isOk ? polled.value : "", /plan limit/);
    assert.equal(world.claude.prompts.length, 1);
});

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
    const world = await worldOutOfAttempts();

    assert.deepEqual(world.gateway.postedReviews.map(({ review }) => review.event), ["COMMENT"]);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("polls start Claude no more after three failed attempts and say it once, also when the target branch moves again", async () => {
    const world = await worldOutOfAttempts();
    world.gateway.branchHeads.set("develop", BASE_COMMIT);

    await poll(world);

    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length], [3, 1]);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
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
    const statusBefore = world.gateway.latestCheckOn(HEAD_COMMIT)?.status;
    world.gateway.failures.clear();

    await poll(world);

    assert.equal(statusBefore, "in_progress");
    assert.ok(world.logger.lines.includes("error paramorph-core#12: could not say that the review could not finish: GitHub is down"));
    assert.deepEqual([world.claude.prompts.length, world.gateway.postedReviews.length, world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion], [3, 1, "failure"]);
});

test("a poll does not start Claude while the failed attempts cannot be read", async () => {
    const world = worldWith([aPullRequest()]);
    world.ledger.readAttemptCount = async () => fail("unavailable", "the state file cannot be used (EACCES)");

    await poll(world);

    assert.equal(world.claude.prompts.length, 0);
    assert.ok(world.logger.lines.includes("error paramorph-core#12: review failed: unavailable: the state file cannot be used (EACCES)"));
});
