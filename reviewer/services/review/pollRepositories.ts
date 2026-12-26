import type { PullRequest } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import { fullNameOf, pullRequestNameOf } from "../../models/repositoryIdentity.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { logUntakenLock } from "../../utils/fileLock.ts";
import { type Logger, logIfFailed, withName } from "../../utils/logger.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { needsReview } from "./needsReview.ts";
import { type PooledReview, ReviewPool, ROUND_INTERVAL_MILLISECONDS } from "./reviewPool.ts";
import { isReviewedBranch } from "./reviewedBranches.ts";
import { type PullRequestLocker, type ReviewOutcome, reviewPullRequest, type ReviewServices } from "./reviewPullRequest.ts";

/** What one poll uses. */
export interface PollServices {
    clock: Clock;
    gatewayFor: (repository: RepositoryIdentity) => ReviewGateway;
    loadState: () => Promise<Result<ReviewerState>>;
    logger: Logger;
    pullRequestLockerFor: (repository: RepositoryIdentity) => PullRequestLocker;
    recordPoll: (summary: string) => Promise<Result<void>>;
    repositories: readonly RepositoryIdentity[];
    /** How many reviews run at the same time. Without it, the pool's default. */
    reviewLimit?: number;
    reviewServicesFor: (gateway: ReviewGateway) => ReviewServices;
    /** Waits between two rounds, until the time is over or the signal ends the wait. */
    sleep: (milliseconds: number, signal: AbortSignal) => Promise<unknown>;
}

/** What one poll did. */
export interface PollReport {
    /** True when a review ended in an exception, or when the state could not be read at the end. */
    hasFailed: boolean;
    summary: string;
}

interface Candidate {
    gateway: ReviewGateway;
    name: string;
    number: number;
    repository: RepositoryIdentity;
}

/**
 * Says whether a poll takes a pull request: open, not a draft, into develop or main, from a
 * branch in the same repo. Forks wait until the owner runs review on them.
 * @param pullRequest The pull request.
 * @param repository The repo it was listed in.
 * @returns True when the poll reviews it.
 */
export function isPolledPullRequest(pullRequest: PullRequest, repository: RepositoryIdentity): boolean {
    const fullName = fullNameOf(repository);
    return (
        pullRequest.isOpen &&
        !pullRequest.isDraft &&
        isReviewedBranch(pullRequest.baseBranch) &&
        pullRequest.baseRepository === fullName &&
        pullRequest.headRepository === fullName
    );
}

function logOutcome(logger: Logger, outcome: ReviewOutcome, hasStarted: boolean): void {
    if (outcome.kind === "locked") {
        logUntakenLock(logger, outcome.error, "not reviewed");
    } else if (hasStarted) {
        // Most pull requests of a poll need no review or wait for CI, and a line for each would hide the rest.
        logger.info(outcome.kind);
    }
}

function prepareReview({ gateway, name, number, repository }: Candidate, services: PollServices): PooledReview {
    return async (reportStart) => {
        let hasStarted = false;
        const outcome = await reviewPullRequest(
            {
                isAttemptLimited: true,
                isDryRun: false,
                // The list can be older than a push, a review or an accept by hand, so the review asks with the copy it reads itself.
                isNeeded: async (pullRequest) => (isPolledPullRequest(pullRequest, repository) ? needsReview(pullRequest, gateway) : succeed(false)),
                lockPullRequest: services.pullRequestLockerFor(repository),
                onStart: () => {
                    hasStarted = true;
                    reportStart();
                },
                pullRequestNumber: number,
            },
            services.reviewServicesFor(gateway),
        );
        logOutcome(withName(services.logger, name), outcome, hasStarted);
    };
}

async function listCandidates(services: PollServices): Promise<Candidate[]> {
    const candidates: Candidate[] = [];
    for (const repository of services.repositories) {
        const gateway = services.gatewayFor(repository);
        const pullRequests = await gateway.listOpenPullRequests();
        if (!pullRequests.isOk) {
            services.logger.error(`${repository.name}: ${pullRequests.error.message}`);
            continue;
        }
        const polled = pullRequests.value.filter((pullRequest) => isPolledPullRequest(pullRequest, repository));
        candidates.push(...polled.map(({ number }) => ({ gateway, name: pullRequestNameOf(repository, number), number, repository })));
    }
    return candidates;
}

// A success with null means that reviews may start.
async function readStopReason(services: PollServices): Promise<Result<string | null>> {
    const state = await services.loadState();
    if (!state.isOk) {
        return state;
    }
    const { limitedUntil, paused } = state.value;
    if (paused) {
        return succeed("the reviewer is paused");
    }
    const isLimited = limitedUntil !== null && Date.parse(limitedUntil) > services.clock.now().getTime();
    return succeed(isLimited ? `waiting for Claude until ${limitedUntil}` : null);
}

// Returns why it stopped early, or null, or a failure when the state cannot be read. Then it starts nothing more.
async function startReviews(services: PollServices, pool: ReviewPool): Promise<Result<string | null>> {
    let stopReason = await readStopReason(services);
    if (!stopReason.isOk || stopReason.value !== null) {
        return stopReason;
    }
    for (const candidate of pool.selectStartable(await listCandidates(services))) {
        // A review that runs can reach a limit of Claude's, and the owner can pause, at any moment.
        stopReason = await readStopReason(services);
        if (!stopReason.isOk || stopReason.value !== null) {
            return stopReason;
        }
        if (!pool.hasFreePlace) {
            return succeed("every place is taken");
        }
        await pool.start(candidate.name, prepareReview(candidate, services));
    }
    return stopReason;
}

function describeRound(stopReason: Result<string | null>, runningCount: number): string {
    const reason = stopReason.isOk ? stopReason.value : stopReason.error.message;
    const work = reason === null ? "polled every repo" : `started nothing more: ${reason}`;
    return `${work}; reviews running: ${runningCount}`;
}

async function waitForNextRound(reviewEnd: Promise<void>, services: PollServices): Promise<void> {
    const timer = new AbortController();
    await Promise.race([reviewEnd, services.sleep(ROUND_INTERVAL_MILLISECONDS, timer.signal)]);
    timer.abort();
}

/**
 * Runs one poll: rounds that start reviews in every repo, until no review runs. A round starts
 * nothing while the reviewer is paused or waits for Claude, or when the state cannot be read,
 * and running reviews finish.
 * @param services GitHub per repo, the state, the lock of each pull request, the clock and the logger.
 * @returns What the last round did, and whether the poll failed.
 */
export async function pollRepositories(services: PollServices): Promise<PollReport> {
    const pool = new ReviewPool(services.clock, services.logger, services.reviewLimit);
    for (;;) {
        const reviewEnd = pool.nextEnd;
        const stopReason = await startReviews(services, pool);
        const { runningCount } = pool;
        const summary = describeRound(stopReason, runningCount);
        // A round that cannot be recorded must not end the reviews that run.
        logIfFailed(services.logger, await services.recordPoll(summary), "record the round");
        if (runningCount === 0) {
            return { hasFailed: pool.hasFailed || !stopReason.isOk, summary };
        }
        await waitForNextRound(reviewEnd, services);
    }
}
