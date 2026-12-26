import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as letEverythingRun } from "node:timers/promises";
import type { ReviewerState } from "../../../../models/reviewerSettings.ts";
import type { ClaudeReview } from "../../../../services/claude/claudeCodeReviewer.ts";
import { pollRepositories, type PollServices } from "../../../../services/review/pollRepositories.ts";
import { ROUND_INTERVAL_MILLISECONDS } from "../../../../services/review/reviewPool.ts";
import { fail, type Result, succeed } from "../../../../utils/result.ts";
import { aPullRequest, aRepository, BASE_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { aRecordingLock, aReviewWorld, aStateStore, createLocks, FakeClaude, limitStateReads, limitWait, takeAnyLock } from "../../../fakes/fakeServices.ts";

const SMALL_REVIEW_LIMIT = 4;

/** @returns The head commit of a pull request that startPoll opens. */
const commitIdOf = (number: number) => String(number).padStart(40, "0");

/** A clock the test moves by hand. */
class HandClock {
    #milliseconds = Date.parse("2026-12-25T12:00:00Z");
    #timers: { endsAtMilliseconds: number; resolve: () => void; signal: AbortSignal }[] = [];

    get runningTimerCount(): number {
        return this.#timers.filter((timer) => !timer.signal.aborted).length;
    }

    now = () => new Date(this.#milliseconds);

    sleep = (milliseconds: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => this.#timers.push({ endsAtMilliseconds: this.#milliseconds + milliseconds, resolve, signal }));

    async advance(milliseconds: number): Promise<void> {
        this.#milliseconds += milliseconds;
        this.#timers.filter((timer) => timer.endsAtMilliseconds <= this.#milliseconds).forEach((timer) => timer.resolve());
        this.#timers = this.#timers.filter((timer) => timer.endsAtMilliseconds > this.#milliseconds);
        await letEverythingRun();
    }
}

/** A Claude whose reviews end when the test says so. A pull request's title is its number. */
class HeldClaude extends FakeClaude {
    #reviews = new Map<number, PromiseWithResolvers<Result<ClaudeReview>>>();

    get running(): number[] {
        return [...this.#reviews.keys()];
    }

    override async review(prompt: string): Promise<Result<ClaudeReview>> {
        const number = Number(/title-(\d+)/.exec(prompt)?.[1]);
        assert.ok(!this.#reviews.has(number), `two reviews of #${number} at once`);
        const review = Promise.withResolvers<Result<ClaudeReview>>();
        this.#reviews.set(number, review);
        this.prompts.push(prompt);
        return review.promise.finally(() => this.#reviews.delete(number));
    }

    async end(number: number, answer = this.answer): Promise<void> {
        this.#reviews.get(number)?.resolve(answer);
        await letEverythingRun();
    }

    async endAll(): Promise<void> {
        for (const number of this.running) {
            await this.end(number);
        }
    }

    async throwIn(number: number, thrown: unknown = new Error("a bug")): Promise<void> {
        this.#reviews.get(number)?.reject(thrown);
        await letEverythingRun();
    }
}

async function startPoll(numbers: number[], overrides: Partial<PollServices> = {}) {
    const world = aReviewWorld(new FakeGateway(aRepository()));
    const claude = new HeldClaude();
    const clock = new HandClock();
    const state: ReviewerState = { attempts: {}, lastPollFinishedAt: null, lastPollSummary: null, limitedUntil: null, paused: false };
    Object.assign(world.services, { claude, clock });
    const open = (number: number, changes: Parameters<typeof aPullRequest>[0] = {}) => {
        const pullRequest = aPullRequest({ headCommitId: commitIdOf(number), number, title: `title-${number}`, ...changes });
        world.gateway.pullRequests.set(number, pullRequest);
        world.gateway.pipelineStates.set(pullRequest.headCommitId, "passed");
    };
    world.gateway.branchHeads.set("develop", BASE_COMMIT).set("main", BASE_COMMIT);
    numbers.forEach((number) => open(number));
    const start = async () => {
        const services: PollServices = {
            clock,
            gatewayFor: () => world.gateway,
            loadState: async () => ({ isOk: true, value: { ...state, limitedUntil: world.ledger.limitedUntil?.toISOString() ?? null } }),
            logger: world.logger,
            pullRequestLockerFor: () => takeAnyLock,
            recordPoll: async (summary) => {
                state.lastPollSummary = summary;
                return succeed(undefined);
            },
            repositories: [world.gateway.repository],
            reviewLimit: SMALL_REVIEW_LIMIT,
            reviewServicesFor: () => world.services,
            sleep: clock.sleep,
            ...overrides,
        };
        const polling = pollRepositories({ ...services, loadState: limitStateReads(services.loadState) });
        await letEverythingRun();
        return { waitForEnd: () => limitWait(polling) };
    };
    return { ...world, claude, clock, open, start, state };
}

test("with a limit of four, the fifth waiting pull request starts when a review ends", async () => {
    const { claude, start } = await startPoll([1, 2, 3, 4, 5]);
    await start();
    const atFirst = claude.running;

    await claude.end(2);

    assert.deepEqual([atFirst, claude.running], [[1, 2, 3, 4], [1, 3, 4, 5]]);
});

test("without a limit of its own, a poll runs 12 of 13 waiting pull requests", async () => {
    const { claude, start } = await startPoll(Array.from({ length: 13 }, (_, index) => index + 1), { reviewLimit: undefined });

    await start();

    assert.equal(claude.running.length, 12);
});

test("each round records how many reviews run", async () => {
    const { start, state } = await startPoll([1, 2]);

    await start();

    assert.equal(state.lastPollSummary, "polled every repo; reviews running: 2");
});

test("a round that leaves a pull request waiting for a free place says so", async () => {
    const { start, state } = await startPoll([1, 2, 3, 4, 5]);

    await start();

    assert.equal(state.lastPollSummary, "started nothing more: every place is taken; reviews running: 4");
});

test("a round that starts because a review ended stops the timer of the round before", async () => {
    const { claude, clock, start } = await startPoll([1, 2]);
    await start();

    await claude.end(1);

    assert.equal(clock.runningTimerCount, 1);
});

test("a poll ends once no review runs", async () => {
    const { claude, start } = await startPoll([1, 2]);
    const { waitForEnd } = await start();

    await claude.endAll();

    assert.deepEqual(await waitForEnd(), { hasFailed: false, summary: "polled every repo; reviews running: 0" });
});

test("each review holds its pull request's lock until it ends", async () => {
    const { events, lockPullRequest } = aRecordingLock();
    const { claude, start } = await startPoll([1, 2], { pullRequestLockerFor: () => lockPullRequest });
    await start();

    await claude.end(1);

    assert.deepEqual(events, ["take 1", "take 2", "release 1"]);
});

test("a pull request whose head moves during its review never runs twice at once", async () => {
    const { claude, clock, open, start } = await startPoll([1]);
    await start();
    open(1, { headCommitId: NEW_HEAD_COMMIT });

    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.equal(claude.prompts.length, 1);
});

test("two pull requests with one head commit are reviewed at the same time, each on its own", async () => {
    const { claude, gateway, open, start } = await startPoll([1], { pullRequestLockerFor: () => createLocks() });
    open(2, { baseBranch: "main", headCommitId: commitIdOf(1) });
    const { waitForEnd } = await start();
    const running = claude.running;

    await claude.endAll();
    await waitForEnd();

    assert.deepEqual([running, gateway.postedReviews.map((posted) => posted.pullRequestNumber)], [[1, 2], [1, 2]]);
});

test("a pull request opened during a long review starts before one this poll already reviewed", async () => {
    const { claude, clock, open, start } = await startPoll([1, 2, 3, 4]);
    await start();
    await claude.end(1);

    open(1, { headCommitId: NEW_HEAD_COMMIT });
    open(5);
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.running, [2, 3, 4, 5]);
});

test("of two pull requests this poll already reviewed, the one whose review ended first starts first", async () => {
    const { claude, clock, open, start } = await startPoll([1, 2, 3]);
    await start();
    await claude.end(2);
    await clock.advance(1);
    await claude.end(1);

    open(1, { headCommitId: NEW_HEAD_COMMIT });
    open(2, { headCommitId: commitIdOf(4) });
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.running, [3, 2, 1]);
});

test("a pull request whose review failed is not started again within two minutes", async () => {
    const { claude, clock, start } = await startPoll([1, 2]);
    await start();
    await claude.end(1, fail("timeout", "no answer"));

    await clock.advance(2 * 60 * 1000 - 1);
    const within = claude.running;
    await clock.advance(1);

    assert.deepEqual([within, claude.running], [[2], [2, 1]]);
});

test("a pull request that waits for CI starts at the first round after CI passed", async () => {
    const { claude, clock, gateway, open, start } = await startPoll([1]);
    open(2);
    gateway.pipelineStates.set(commitIdOf(2), "pending");
    await start();
    const whileCiRuns = claude.running;

    gateway.pipelineStates.set(commitIdOf(2), "passed");
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual([whileCiRuns, claude.running], [[1], [1, 2]]);
});

test("a poll does not stay for a pull request that waits for CI", async () => {
    const { gateway, start } = await startPoll([1]);
    gateway.pipelineStates.set(commitIdOf(1), "pending");

    const { waitForEnd } = await start();

    assert.deepEqual(await waitForEnd(), { hasFailed: false, summary: "polled every repo; reviews running: 0" });
});

/** @returns A poll over three pull requests that the owner pauses while its first round starts the second one. */
async function startPausedPoll() {
    const world = await startPoll([1, 2, 3], {
        pullRequestLockerFor: () => async (pullRequestNumber) => {
            world.state.paused ||= pullRequestNumber === 2;
            return takeAnyLock();
        },
    });
    return { ...world, ...(await world.start()) };
}

test("a pause in the middle of a round starts nothing more", async () => {
    const { claude } = await startPausedPoll();

    assert.deepEqual(claude.running, [1, 2]);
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
    const setReadable = (value: boolean) => {
        isReadable = value;
    };
    const world = await startPoll([1, 2], {
        pullRequestLockerFor: () => async () => {
            setReadable(false);
            return takeAnyLock();
        },
        loadState: async () => (isReadable ? succeed(world.state) : fail("unavailable", "the state file cannot be used (EIO)")),
    });
    return { ...world, ...(await world.start()), setReadable };
}

test("a state that becomes unreadable in the middle of a round starts nothing more", async () => {
    const { claude } = await startPollThatLosesItsState();

    assert.deepEqual(claude.running, [1]);
});

test("a round says when it started nothing more because of an unreadable state", async () => {
    const { state } = await startPollThatLosesItsState();

    assert.equal(state.lastPollSummary, "started nothing more: the state file cannot be used (EIO); reviews running: 1");
});

test("a poll goes on once its state is readable again", async () => {
    const { claude, setReadable } = await startPollThatLosesItsState();
    setReadable(true);

    await claude.end(1);

    assert.deepEqual(claude.running, [2]);
});

test("a poll fails when its state stays unreadable", async () => {
    const { claude, waitForEnd } = await startPollThatLosesItsState();

    await claude.end(1);
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

/** @returns A poll over five pull requests, after the first of its four reviews ended because Claude takes no more work. */
async function startLimitedPoll(category: "overloaded" | "plan-limit") {
    const world = await startPoll([1, 2, 3, 4, 5]);
    const started = await world.start();
    await world.claude.end(1, fail(category, "no answer"));
    return { ...world, ...started };
}

for (const [category, waitMilliseconds] of [["overloaded", 10 * 60 * 1000], ["plan-limit", 30 * 60 * 1000]] as const) {
    test(`a poll starts nothing more after a review that ended as ${category}, until its wait is over`, async () => {
        const { claude, clock } = await startLimitedPoll(category);

        await clock.advance(waitMilliseconds - 1);

        assert.deepEqual(claude.running, [2, 3, 4]);
    });

    test(`a poll that still runs starts reviews again once its wait after ${category} is over`, async () => {
        const { claude, clock } = await startLimitedPoll(category);

        await clock.advance(waitMilliseconds);

        assert.deepEqual(claude.running, [2, 3, 4, 5]);
    });

    test(`reviews that run when another one ends as ${category} finish`, async () => {
        const { claude, gateway, waitForEnd } = await startLimitedPoll(category);

        await claude.endAll();
        await waitForEnd();

        assert.equal(gateway.postedReviews.length, 3);
    });
}

test("a review that ends in an exception stops neither the others nor new ones", async () => {
    const { claude, clock, open, start } = await startPoll([1, 2, 3]);
    await start();

    await claude.throwIn(1);
    open(4);
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.running, [2, 3, 4]);
});

test("a pull request whose review ended in an exception is not taken again", async () => {
    const { claude, clock, start } = await startPoll([1, 2]);
    await start();

    await claude.throwIn(1);
    await clock.advance(ROUND_INTERVAL_MILLISECONDS);

    assert.deepEqual(claude.running, [2]);
});

test("a poll fails at its end when a review ended in an exception", async () => {
    const { claude, start } = await startPoll([1]);
    const { waitForEnd } = await start();

    await claude.throwIn(1);
    const { hasFailed } = await waitForEnd();

    assert.equal(hasFailed, true);
});

/** @returns An error with this stack. */
function anErrorWithStack(message: string, stack: string | undefined): Error {
    return Object.assign(new Error(message), { stack });
}

for (const [kind, thrown, message] of [
    ["an error, with its first stack frame,", anErrorWithStack("a bug", "Error: a bug\n    at first (a.ts:1:2)\n    at second (b.ts:3:4)"), "a bug (at first (a.ts:1:2))"],
    ["an error of two lines, on one line,", anErrorWithStack("a bug\n  in two lines", "Error: a bug\n  in two lines\n    at first (a.ts:1:2)"), "a bug in two lines (at first (a.ts:1:2))"],
    ["an error without a stack", anErrorWithStack("a bug", undefined), "a bug"],
    ["something else", null, "unknown"],
] as const) {
    test(`a review that throws ${kind} is logged`, async () => {
        const { claude, logger, start } = await startPoll([1]);
        await start();

        await claude.throwIn(1, thrown);

        assert.ok(logger.lines.includes(`error paramorph-core#1: the review ended in an exception: ${message}`));
    });
}

test("a review that ends while its round still starts others makes room at once, without a wait", async () => {
    const world = await startPoll([1, 2], {
        pullRequestLockerFor: () => async (pullRequestNumber) => {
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

    assert.deepEqual(world.claude.running, [2, 3]);
});

test("a review that ends while its round is recorded still gets a last round", async () => {
    const summaries: string[] = [];
    const world = await startPoll([1], {
        recordPoll: async (summary) => {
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
    const unlistedGateway = new FakeGateway(aRepository({ name: "paramorph-app" }));
    unlistedGateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });
    const world = await startPoll([1], {
        gatewayFor: ({ name }) => (name === "paramorph-app" ? unlistedGateway : world.gateway),
        repositories: [unlistedGateway.repository, aRepository()],
    });

    await world.start();

    assert.deepEqual(world.claude.running, [1]);
});

test("a round that cannot be recorded lets the running reviews finish", async () => {
    const { claude, gateway, start } = await startPoll([1], { recordPoll: async () => fail("unavailable", "the state is locked") });
    const { waitForEnd } = await start();

    await claude.end(1);
    await waitForEnd();

    assert.equal(gateway.postedReviews.length, 1);
});

test("two reviews that end together both clear their failed attempts in the real state", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-pool-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    const { claude, services, start } = await startPoll([1, 2]);
    const store = aStateStore(join(root, "state.json"), join(root, "state.lock"));
    services.ledger = store;
    const { waitForEnd } = await start();
    for (const number of [1, 2]) {
        await store.recordAttempt(`example/paramorph-core#${number}@${commitIdOf(number)}`);
    }

    await Promise.all([claude.end(1), claude.end(2)]);
    await waitForEnd();

    const state = await store.load();
    assert.deepEqual(state.isOk && state.value.attempts, {});
});
