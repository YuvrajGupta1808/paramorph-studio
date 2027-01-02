import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate as letEverythingRun } from "node:timers/promises";
import type { ClaudeReview } from "../../../../services/claude/claudeCodeReviewer.ts";
import { pollRepositories, type PollServices } from "../../../../services/review/pollRepositories.ts";
import { ROUND_INTERVAL_MILLISECONDS } from "../../../../services/review/reviewPool.ts";
import type { ReleaseLock, Sleep } from "../../../../utils/fileLock.ts";
import { fail, type Result, succeed } from "../../../../utils/result.ts";
import { buildPullRequest, buildRepository, BASE_COMMIT, IDLE_STATE, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { buildPollServices, createRecordingLock, createReviewWorld, createStateStore, createLocks, FakeClaude, letOthersRun, takeAnyLock, takeFileLock, waitUntilFree } from "../../../fakes/fakeServices.ts";

const SMALL_REVIEW_LIMIT = 4;

/** @returns The head commit of a pull request that preparePoll opens. */
const buildCommitId = (number: number) => String(number).padStart(40, "0");

/** A clock the test moves by hand. */
class HandClock {
    #nowMilliseconds = Date.parse("2026-12-25T12:00:00Z");
    #timers: { endsAtMilliseconds: number; resolve: () => void; signal: AbortSignal }[] = [];

    get runningTimerCount(): number {
        return this.#timers.filter((timer) => !timer.signal.aborted).length;
    }

    now = () => new Date(this.#nowMilliseconds);

    sleep = (milliseconds: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => this.#timers.push({ endsAtMilliseconds: this.#nowMilliseconds + milliseconds, resolve, signal }));

    async advance(milliseconds: number): Promise<void> {
        this.#nowMilliseconds += milliseconds;
        this.#timers.filter((timer) => timer.endsAtMilliseconds <= this.#nowMilliseconds).forEach((timer) => timer.resolve());
        this.#timers = this.#timers.filter((timer) => timer.endsAtMilliseconds > this.#nowMilliseconds);
        await letEverythingRun();
    }
}

/** A Claude whose reviews end when the test says so. It reads the pull request's number from the title. */
class HeldClaude extends FakeClaude {
    #reviews = new Map<number, PromiseWithResolvers<Result<ClaudeReview>>>();

    get runningNumbers(): number[] {
        return [...this.#reviews.keys()];
    }

    override async review(prompt: string): Promise<Result<ClaudeReview>> {
        const number = Number(/title-(\d+)/.exec(prompt)?.[1]);
        this.prompts.push(prompt);
        assert.ok(!this.#reviews.has(number), `two reviews of #${number} at once`);
        const review = Promise.withResolvers<Result<ClaudeReview>>();
        this.#reviews.set(number, review);
        return review.promise.finally(() => this.#reviews.delete(number));
    }

    async end(number: number, answer = this.answer): Promise<void> {
        this.#reviews.get(number)?.resolve(answer);
        await letEverythingRun();
    }

    async endAll(): Promise<void> {
        for (const number of this.runningNumbers) {
            await this.end(number);
        }
    }

    async throwIn(number: number): Promise<void> {
        this.#reviews.get(number)?.reject(new Error("a bug"));
        await letEverythingRun();
    }
}

/** @returns The fakes with these pull requests open, and start, which runs a poll over them. */
async function preparePoll(numbers: number[], overrides: Partial<PollServices> = {}) {
    const world = createReviewWorld(new FakeGateway(buildRepository()));
    const claude = new HeldClaude();
    const clock = new HandClock();
    const state = { ...IDLE_STATE };
    Object.assign(world.services, { claude, clock });
    const open = (number: number, changes: Parameters<typeof buildPullRequest>[0] = {}) => {
        const pullRequest = buildPullRequest({ headCommitId: buildCommitId(number), number, title: `title-${number}`, ...changes });
        world.gateway.pullRequests.set(number, pullRequest);
        world.gateway.pipelineStates.set(pullRequest.headCommitId, "passed");
    };
    world.gateway.branchHeads.set("develop", BASE_COMMIT).set("main", BASE_COMMIT);
    numbers.forEach((number) => open(number));
    const start = async () => {
        const recordRound = async (summary: string) => {
            state.lastPollSummary = summary;
            return succeed(undefined);
        };
        const runningPoll = pollRepositories(buildPollServices(world, state, { recordRound, reviewLimit: SMALL_REVIEW_LIMIT, sleep: clock.sleep, ...overrides }));
        await letEverythingRun();
        return { waitForEnd: () => runningPoll };
    };
    return { ...world, claude, clock, open, start, state };
}

test("with a limit of four, the fifth waiting pull request starts when a review ends", async () => {
    const { claude, start } = await preparePoll([1, 2, 3, 4, 5]);
    await start();
    const firstRunningNumbers = claude.runningNumbers;

    await claude.end(2);

    assert.deepEqual([firstRunningNumbers, claude.runningNumbers], [[1, 2, 3, 4], [1, 3, 4, 5]]);
});

test("without a limit of its own, a poll runs 12 of 13 waiting pull requests", async () => {
    const { claude, start } = await preparePoll(Array.from({ length: 13 }, (_, index) => index + 1), { reviewLimit: undefined });

    await start();

    assert.equal(claude.runningNumbers.length, 12);
});

test("each round records how many reviews run", async () => {
    const { start, state } = await preparePoll([1, 2]);

    await start();

    assert.equal(state.lastPollSummary, "polled every repo; reviews running: 2");
});

test("a round that leaves a pull request waiting for a free place says so", async () => {
    const { start, state } = await preparePoll([1, 2, 3, 4, 5]);

    await start();

    assert.equal(state.lastPollSummary, "started nothing more: every place is taken; reviews running: 4");
});

test("a round that starts because a review ended stops the timer of the round before", async () => {
    const { claude, clock, start } = await preparePoll([1, 2]);
    await start();

    await claude.end(1);

    assert.equal(clock.runningTimerCount, 1);
});

test("a poll ends once no review runs", async () => {
    const { claude, start } = await preparePoll([1, 2]);
    const { waitForEnd } = await start();

    await claude.endAll();

    assert.deepEqual(await waitForEnd(), { hasFailed: false, summary: "polled every repo; reviews running: 0" });
});

test("each review holds its pull request's lock until it ends", async () => {
    const { events, lockPullRequest } = createRecordingLock();
    const { claude, start } = await preparePoll([1, 2], { createPullRequestLocker: () => lockPullRequest });
    await start();

    await claude.end(1);

    assert.deepEqual(events, ["take 1", "take 2", "release 1"]);
});

test("a pull request whose head moves during its review never runs twice at once", async () => {
    const { claude, clock, open, start } = await preparePoll([1]);
    await start();
    open(1, { headCommitId: NEW_HEAD_COMMIT });

    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.equal(claude.prompts.length, 1);
});

/** @returns A poll over pull requests 1 and 2, which share one head commit. */
async function startPairWithOneHead() {
    const lockPullRequest = createLocks();
    const world = await preparePoll([1], { createPullRequestLocker: () => lockPullRequest });
    world.open(2, { baseBranch: "main", headCommitId: buildCommitId(1) });
    return { ...world, ...(await world.start()) };
}

test("two pull requests with one head commit are reviewed at the same time", async () => {
    const { claude } = await startPairWithOneHead();

    assert.deepEqual(claude.runningNumbers, [1, 2]);
});

test("two pull requests with one head commit each get a review of their own", async () => {
    const { claude, gateway, waitForEnd } = await startPairWithOneHead();

    await claude.endAll();
    await waitForEnd();

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.pullRequestNumber), [1, 2]);
});

test("a pull request opened during a long review starts before one this poll already reviewed", async () => {
    const { claude, clock, open, start } = await preparePoll([1, 2, 3, 4]);
    await start();
    await claude.end(1);

    open(1, { headCommitId: NEW_HEAD_COMMIT });
    open(5);
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [2, 3, 4, 5]);
});

test("of two pull requests this poll already reviewed, the one whose review ended first starts first", async () => {
    const { claude, clock, open, start } = await preparePoll([1, 2, 3]);
    await start();
    await claude.end(2);
    await clock.advance(1);
    await claude.end(1);

    open(1, { headCommitId: NEW_HEAD_COMMIT });
    open(2, { headCommitId: buildCommitId(4) });
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [3, 2, 1]);
});

/** @returns A poll at work on pull request 2, after the review of pull request 1 failed. */
async function startPollWithFailure() {
    const world = await preparePoll([1, 2]);
    await world.start();
    await world.claude.end(1, fail("timeout", "no answer"));
    return world;
}

test("a pull request whose review failed is not started again within two minutes", async () => {
    const { claude, clock } = await startPollWithFailure();

    await clock.advance(2 * 60 * 1000 - 1);

    assert.deepEqual(claude.runningNumbers, [2]);
});

test("a pull request whose review failed is started again after two minutes", async () => {
    const { claude, clock } = await startPollWithFailure();

    await clock.advance(2 * 60 * 1000);

    assert.deepEqual(claude.runningNumbers, [2, 1]);
});

test("a pull request that waits for CI starts at the first round after CI passed", async () => {
    const { claude, clock, gateway, open, start } = await preparePoll([1]);
    open(2);
    gateway.pipelineStates.set(buildCommitId(2), "pending");
    await start();

    gateway.pipelineStates.set(buildCommitId(2), "passed");
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [1, 2]);
});

test("a poll does not stay for a pull request that waits for CI", async () => {
    const { gateway, start } = await preparePoll([1]);
    gateway.pipelineStates.set(buildCommitId(1), "pending");

    const { waitForEnd } = await start();

    assert.deepEqual(await waitForEnd(), { hasFailed: false, summary: "polled every repo; reviews running: 0" });
});

/** @returns A poll over three pull requests that the owner pauses while its first round starts the second one. */
async function startPausedPoll() {
    const world = await preparePoll([1, 2, 3], {
        createPullRequestLocker: () => async (pullRequestNumber) => {
            world.state.isPaused ||= pullRequestNumber === 2;
            return takeAnyLock();
        },
    });
    return { ...world, ...(await world.start()) };
}

test("a pause in the middle of a round starts nothing more", async () => {
    const { claude } = await startPausedPoll();

    assert.deepEqual(claude.runningNumbers, [1, 2]);
});

test("reviews that run when the owner pauses finish", async () => {
    const { claude, gateway, waitForEnd } = await startPausedPoll();

    await claude.endAll();
    await waitForEnd();

    assert.equal(gateway.postedReviews.length, 2);
});

test("a paused poll says why it started nothing more", async () => {
    const { claude, waitForEnd } = await startPausedPoll();

    await claude.endAll();
    const { summary } = await waitForEnd();

    assert.equal(summary, "started nothing more: the reviewer is paused; reviews running: 0");
});

/** @returns A poll over two pull requests whose state cannot be read once the first one is locked, and what changes that. */
async function startPollThatLosesItsState() {
    let isReadable = true;
    const setReadable = (isReadableNow: boolean) => {
        isReadable = isReadableNow;
    };
    const world = await preparePoll([1, 2], {
        createPullRequestLocker: () => async () => {
            setReadable(false);
            return takeAnyLock();
        },
        loadState: async () => (isReadable ? succeed(world.state) : fail("unavailable", "the state file cannot be used (EIO)")),
    });
    return { ...world, ...(await world.start()), setReadable };
}

test("a state that becomes unreadable in the middle of a round starts nothing more", async () => {
    const { claude } = await startPollThatLosesItsState();

    assert.deepEqual(claude.runningNumbers, [1]);
});

test("a round says when it started nothing more because of an unreadable state", async () => {
    const { state } = await startPollThatLosesItsState();

    assert.equal(state.lastPollSummary, "started nothing more: the state file cannot be used (EIO); reviews running: 1");
});

test("a poll goes on once its state is readable again", async () => {
    const { claude, setReadable } = await startPollThatLosesItsState();
    setReadable(true);

    await claude.end(1);

    assert.deepEqual(claude.runningNumbers, [2]);
});

test("a poll fails when its state stays unreadable", async () => {
    const { claude, waitForEnd } = await startPollThatLosesItsState();

    await claude.end(1);
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

/** @returns A poll over five pull requests, after the first of its four reviews met a limit of Claude's. */
async function startLimitedPoll(category: "overloaded" | "plan-limit") {
    const world = await preparePoll([1, 2, 3, 4, 5]);
    const startedPoll = await world.start();
    await world.claude.end(1, fail(category, "no answer"));
    return { ...world, ...startedPoll };
}

for (const [category, waitMilliseconds] of [["overloaded", 10 * 60 * 1000], ["plan-limit", 30 * 60 * 1000]] as const) {
    test(`a poll starts nothing more after a review that ended as ${category}, until its wait is over`, async () => {
        const { claude, clock } = await startLimitedPoll(category);

        await clock.advance(waitMilliseconds - 1);

        assert.deepEqual(claude.runningNumbers, [2, 3, 4]);
    });

    test(`a poll that still runs starts reviews again once its wait after ${category} is over`, async () => {
        const { claude, clock } = await startLimitedPoll(category);

        await clock.advance(waitMilliseconds);

        assert.deepEqual(claude.runningNumbers, [2, 3, 4, 5]);
    });

    test(`reviews that run when another one ends as ${category} finish`, async () => {
        const { claude, gateway, waitForEnd } = await startLimitedPoll(category);

        await claude.endAll();
        await waitForEnd();

        assert.equal(gateway.postedReviews.length, 3);
    });
}

/** @returns A poll at work on pull request 2, after the review of pull request 1 ended in an exception. */
async function startPollWithException() {
    const world = await preparePoll([1, 2]);
    const startedPoll = await world.start();
    await world.claude.throwIn(1);
    return { ...world, ...startedPoll };
}

test("a review that ends in an exception does not stop the others", async () => {
    const { claude } = await startPollWithException();

    assert.deepEqual(claude.runningNumbers, [2]);
});

test("a poll starts new reviews after one ended in an exception", async () => {
    const { claude, clock, open } = await startPollWithException();

    open(3);
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [2, 3]);
});

test("a pull request whose review ended in an exception is not taken again at the same head", async () => {
    const { claude, clock } = await startPollWithException();

    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [2]);
});

test("a round names the pull request it leaves out after an exception", async () => {
    const { state } = await startPollWithException();

    assert.equal(state.lastPollSummary, "polled every repo; left out after an exception: paramorph-core#1; reviews running: 1");
});

test("a round that starts another review still names the pull request it leaves out", async () => {
    const { clock, open, state } = await startPollWithException();

    open(3);
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.equal(state.lastPollSummary, "polled every repo; left out after an exception: paramorph-core#1; reviews running: 2");
});

test("a round does not name a pull request that was closed after an exception", async () => {
    const { clock, open, state } = await startPollWithException();

    open(1, { isOpen: false });
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.equal(state.lastPollSummary, "polled every repo; reviews running: 1");
});

test("a round does not name a pull request whose new head waits for a place after an exception", async () => {
    const { clock, open, state } = await startPollWithException();

    [3, 4, 5].forEach((number) => open(number));
    open(1, { headCommitId: NEW_HEAD_COMMIT });
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.equal(state.lastPollSummary, "started nothing more: every place is taken; reviews running: 4");
});

/** @returns The same poll, after pull request 1 got a new head commit and its review started again. */
async function startPollWithNewHead() {
    const world = await startPollWithException();
    world.open(1, { headCommitId: NEW_HEAD_COMMIT });
    await world.clock.advance(ROUND_INTERVAL_MILLISECONDS);
    return world;
}

test("a pull request whose review ended in an exception is reviewed again once its head moves", async () => {
    const { claude } = await startPollWithNewHead();

    assert.deepEqual(claude.runningNumbers, [2, 1]);
});

test("a round no longer names a pull request that is reviewed again", async () => {
    const { state } = await startPollWithNewHead();

    assert.equal(state.lastPollSummary, "polled every repo; reviews running: 2");
});

/** @returns A poll at work on pull requests 1 and 2, after a push made the review of pull request 1 start again. */
async function startPollWithPush() {
    const world = await preparePoll([1, 2]);
    await world.start();
    world.open(1, { headCommitId: NEW_HEAD_COMMIT });
    await world.claude.end(1);
    return world;
}

test("a round names a pull request whose review ended in an exception after a push", async () => {
    const { claude, state } = await startPollWithPush();

    await claude.throwIn(1);

    assert.equal(state.lastPollSummary, "polled every repo; left out after an exception: paramorph-core#1; reviews running: 1");
});

test("a paused round names a pull request whose review ended in an exception after a push", async () => {
    const { claude, state } = await startPollWithPush();
    state.isPaused = true;

    await claude.throwIn(1);

    assert.equal(state.lastPollSummary, "started nothing more: the reviewer is paused; left out after an exception: paramorph-core#1; reviews running: 1");
});

test("a pull request whose review ended in an exception after a push is not taken again at the pushed head", async () => {
    const { claude, clock } = await startPollWithPush();
    await claude.throwIn(1);

    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [2]);
});

test("a second push after the exception starts the review again", async () => {
    const { claude, clock, open } = await startPollWithPush();
    await claude.throwIn(1);

    open(1, { headCommitId: buildCommitId(9) });
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.runningNumbers, [2, 1]);
});

test("a poll still fails at its end when the review after an exception succeeds", async () => {
    const { claude, waitForEnd } = await startPollWithNewHead();

    await claude.endAll();
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

test("a poll fails at its end when a review ended in an exception", async () => {
    const { claude, start } = await preparePoll([1]);
    const { waitForEnd } = await start();

    await claude.throwIn(1);
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

const FAILED_POLL_SUMMARY = "polled every repo; an exception was logged earlier in this poll; reviews running: 0";

test("a poll says at its end that an exception was logged earlier", async () => {
    const { claude, waitForEnd } = await startPollWithNewHead();

    await claude.endAll();
    const { summary } = await waitForEnd();

    assert.equal(summary, FAILED_POLL_SUMMARY);
});

test("the last round of a poll records that an exception was logged earlier", async () => {
    const { claude, state } = await startPollWithNewHead();

    await claude.endAll();

    assert.equal(state.lastPollSummary, FAILED_POLL_SUMMARY);
});

test("a poll whose only record throws says so at its end", async () => {
    const { start } = await preparePoll([], { recordRound: () => Promise.reject(new Error("a bug")) });

    const { waitForEnd } = await start();
    const { summary } = await waitForEnd();

    assert.equal(summary, FAILED_POLL_SUMMARY);
});

test("a review that ends in an exception is logged under its pull request's name", async () => {
    const { logger } = await startPollWithException();

    assert.ok(logger.lines.some((line) => line.startsWith("error paramorph-core#1: the review ended in an exception: a bug (at ")));
});

test("a review that ends while its round still starts others makes room at once, without a wait", async () => {
    const world = await preparePoll([1, 2], {
        createPullRequestLocker: () => async (pullRequestNumber) => {
            if (pullRequestNumber === 2) {
                world.open(3);
                await letEverythingRun();
                await world.claude.end(1);
            }
            return takeAnyLock();
        },
    });

    await world.start();
    // The lock takes two turns of the event loop, and the next round starts in the third.
    await letEverythingRun();
    await letEverythingRun();

    assert.deepEqual(world.claude.runningNumbers, [2, 3]);
});

test("a review that ends while its round is recorded still gets a last round", async () => {
    const summaries: string[] = [];
    const world = await preparePoll([1], {
        recordRound: async (summary) => {
            summaries.push(summary);
            await letEverythingRun();
            await world.claude.end(1);
            return succeed(undefined);
        },
    });

    const { waitForEnd } = await world.start();
    await waitForEnd();

    assert.deepEqual(summaries, ["polled every repo; reviews running: 1", "polled every repo; reviews running: 0"]);
});

test("a repo that cannot be listed does not keep the poll from the next one", async () => {
    const unlistedGateway = new FakeGateway(buildRepository({ name: "paramorph-app" }));
    unlistedGateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });
    const world = await preparePoll([1], {
        createGateway: ({ name }) => (name === "paramorph-app" ? unlistedGateway : world.gateway),
        repositories: [unlistedGateway.repository, buildRepository()],
    });

    await world.start();

    assert.deepEqual(world.claude.runningNumbers, [1]);
});

test("a poll whose rounds cannot be recorded ends as usual", async () => {
    const { claude, start } = await preparePoll([1], { recordRound: async () => fail("unavailable", "the state is locked") });
    const { waitForEnd } = await start();

    await claude.end(1);

    assert.deepEqual(await waitForEnd(), { hasFailed: false, summary: "polled every repo; reviews running: 0" });
});

/** @returns A poll at work on pull request 1, whose second round throws while it lists pull requests. */
async function startPollThatThrowsInListing() {
    const world = await preparePoll([1]);
    const startedPoll = await world.start();
    const listOpenPullRequests = world.gateway.listOpenPullRequests;
    world.gateway.listOpenPullRequests = async () => {
        world.gateway.listOpenPullRequests = listOpenPullRequests;
        throw new Error("a bug");
    };
    world.open(2);
    await world.clock.advance(ROUND_INTERVAL_MILLISECONDS);
    return { ...world, ...startedPoll };
}

test("a round that throws while it lists pull requests starts nothing more", async () => {
    const { claude } = await startPollThatThrowsInListing();

    assert.deepEqual(claude.runningNumbers, [1]);
});

test("a round that throws while it lists pull requests says so", async () => {
    const { state } = await startPollThatThrowsInListing();

    assert.equal(state.lastPollSummary, "started nothing more: an exception, see the log; reviews running: 1");
});

test("a round that throws while it lists pull requests logs the exception", async () => {
    const { logger } = await startPollThatThrowsInListing();

    assert.ok(logger.lines.some((line) => line.startsWith("error the start of reviews ended in an exception: a bug (at ")));
});

test("a review that runs while a round throws finishes", async () => {
    const { claude, gateway } = await startPollThatThrowsInListing();

    await claude.end(1);

    assert.equal(gateway.postedReviews.length, 1);
});

test("a poll whose round threw fails at its end", async () => {
    const { claude, waitForEnd } = await startPollThatThrowsInListing();

    await claude.end(1);
    await claude.end(2);
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

/** @returns A poll at work on pull request 1, in which every record of a round throws. */
async function startPollThatThrowsInRecord() {
    const world = await preparePoll([1], {
        recordRound: async () => {
            throw new Error("a bug");
        },
    });
    return { ...world, ...(await world.start()) };
}

test("a round whose record throws logs the exception", async () => {
    const { logger } = await startPollThatThrowsInRecord();

    assert.ok(logger.lines.some((line) => line.startsWith("error the record of the round ended in an exception: a bug (at ")));
});

test("a poll whose record throws fails at its end", async () => {
    const { claude, waitForEnd } = await startPollThatThrowsInRecord();

    await claude.end(1);
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

/**
 * Starts two reviews that each have a failed attempt in a real state file.
 * @param t The test, which removes the files at its end.
 * @param sleep Waits between two tries to take the state's lock, when it is not the store's default.
 * @returns The state's lock file, endBoth, which ends both reviews and the poll, and readAttempts.
 */
async function startTwoReviewsWithFailedAttempts(t: TestContext, sleep?: Sleep) {
    const stateDirectory = await mkdtemp(join(tmpdir(), "reviewer-pool-test-"));
    t.after(() => rm(stateDirectory, { force: true, recursive: true }));
    const { claude, services, start } = await preparePoll([1, 2]);
    const lockFile = join(stateDirectory, "state.lock");
    const store = createStateStore(join(stateDirectory, "state.json"), lockFile, sleep);
    services.ledger = store;
    const { waitForEnd } = await start();
    for (const number of [1, 2]) {
        await store.recordFailure(`example/paramorph-core#${number}@${buildCommitId(number)}`);
    }
    const endBoth = async () => {
        await Promise.all([claude.end(1), claude.end(2)]);
        await waitForEnd();
    };
    const readAttempts = async () => {
        const state = await store.load();
        return state.isOk && state.value.attempts;
    };
    return { endBoth, lockFile, readAttempts };
}

test("two reviews that end together both clear their failed attempts in the real state", async (t) => {
    const { endBoth, readAttempts } = await startTwoReviewsWithFailedAttempts(t);

    await endBoth();

    assert.deepEqual(await readAttempts(), {});
});

test("two reviews that end while another run holds the state both clear their failed attempts", async (t) => {
    let release: ReleaseLock = async () => undefined;
    let waitedMilliseconds = 0;
    const { endBoth, lockFile, readAttempts } = await startTwoReviewsWithFailedAttempts(t, async (milliseconds) => {
        const isHeldBefore = waitedMilliseconds < 300;
        waitedMilliseconds += milliseconds;
        const isHeldAfter = waitedMilliseconds < 300;
        if (isHeldBefore && !isHeldAfter) {
            await release();
        }
        await (isHeldAfter ? letOthersRun : waitUntilFree(lockFile))(milliseconds);
    });
    const held = await takeFileLock(lockFile);
    assert.ok(held.isOk);
    release = held.value;

    await endBoth();

    assert.deepEqual(await readAttempts(), {});
});
