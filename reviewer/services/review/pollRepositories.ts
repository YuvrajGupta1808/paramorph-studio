import type { PullRequest } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import { formatFullName, formatPullRequestName } from "../../models/repositoryIdentity.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { logUntakenLock } from "../../utils/fileLock.ts";
import { createNamedLogger, type Logger, logIfFailed } from "../../utils/logger.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import { isWaitInForce } from "../state/isWaitInForce.ts";
import { ExceptionLog } from "./exceptionLog.ts";
import { needsReview } from "./needsReview.ts";
import { isReviewedBranch } from "./reviewedBranches.ts";
import { type PooledPullRequest, type PooledReview, ReviewPool, ROUND_INTERVAL_MILLISECONDS } from "./reviewPool.ts";
import { type PullRequestLocker, type ReviewOutcome, reviewPullRequest, type ReviewServices } from "./reviewPullRequest.ts";

/** What one poll uses. */
export interface PollServices {
    clock: Clock;
    /** Builds the access to one repo on GitHub. */
    createGateway: (repository: RepositoryIdentity) => ReviewGateway;
    /** Builds what takes the lock of a pull request in one repo. Every run that may post on the pull request holds that lock. */
    createPullRequestLocker: (repository: RepositoryIdentity) => PullRequestLocker;
    /** Builds what one review needs, around the repo's gateway. */
    createReviewServices: (gateway: ReviewGateway) => ReviewServices;
    /** Reads the saved state. Fails when the file is damaged or cannot be read. */
    loadState: () => Promise<Result<ReviewerState>>;
    logger: Logger;
    /** Saves when a round ended and what it did, for the status command. Fails when the state file is locked, damaged or cannot be changed. */
    recordRound: (summary: string) => Promise<Result<void>>;
    repositories: readonly RepositoryIdentity[];
    /** How many reviews run at the same time. Without it, the pool's default. */
    reviewLimit?: number;
    /** Waits between two rounds, until the time is over or the signal ends the wait. */
    sleep: (milliseconds: number, signal: AbortSignal) => Promise<unknown>;
}

/** What one poll did. */
export interface PollReport {
    /** True when a review or a part of a round ended in an exception, or when the state could not be read at the end. */
    hasFailed: boolean;
    summary: string;
}

interface Candidate extends PooledPullRequest {
    gateway: ReviewGateway;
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
    const fullName = formatFullName(repository);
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
                lockPullRequest: services.createPullRequestLocker(repository),
                onStart: (headCommitId) => {
                    hasStarted = true;
                    reportStart(headCommitId);
                },
                pullRequestNumber: number,
            },
            services.createReviewServices(gateway),
        );
        logOutcome(createNamedLogger(services.logger, name), outcome, hasStarted);
    };
}

async function listCandidates(services: PollServices): Promise<Candidate[]> {
    const candidates: Candidate[] = [];
    for (const repository of services.repositories) {
        const gateway = services.createGateway(repository);
        const pullRequests = await gateway.listOpenPullRequests();
        if (!pullRequests.isOk) {
            services.logger.error(`${repository.name}: ${pullRequests.error.message}`);
            continue;
        }
        const polledPullRequests = pullRequests.value.filter((pullRequest) => isPolledPullRequest(pullRequest, repository));
        candidates.push(...polledPullRequests.map(({ headCommitId, number }) => ({ gateway, headCommitId, name: formatPullRequestName(repository, number), number, repository })));
    }
    return candidates;
}

// A success with null means that reviews may start.
async function readStopReason(services: PollServices): Promise<Result<string | null>> {
    const state = await services.loadState();
    if (!state.isOk) {
        return state;
    }
    const { isPaused, limitedUntil } = state.value;
    if (isPaused) {
        return succeed("the reviewer is paused");
    }
    return succeed(isWaitInForce(limitedUntil, services.clock.now()) ? `waiting for Claude until ${limitedUntil}` : null);
}

function allowsReviews(stopReason: Result<string | null>): boolean {
    return stopReason.isOk && stopReason.value === null;
}

// Returns why it stopped early, or null, or a failure when the state cannot be read. Then it starts nothing more.
async function startReviews(services: PollServices, pool: ReviewPool<Candidate>): Promise<Result<string | null>> {
    let stopReason = await readStopReason(services);
    if (!allowsReviews(stopReason)) {
        return stopReason;
    }
    pool.replaceCandidates(await listCandidates(services));
    for (const candidate of pool.selectStartable()) {
        // A review that runs can reach a limit of Claude's, and the owner can pause, at any moment.
        stopReason = await readStopReason(services);
        if (!allowsReviews(stopReason)) {
            return stopReason;
        }
        if (!pool.hasFreePlace) {
            return succeed("every place is taken");
        }
        await pool.start(candidate, prepareReview(candidate, services));
    }
    return stopReason;
}

// An exception here is a bug, and it must not end the reviews that run.
async function tryStartReviews(services: PollServices, pool: ReviewPool<Candidate>, exceptionLog: ExceptionLog): Promise<Result<string | null>> {
    try {
        return await startReviews(services, pool);
    } catch (error) {
        exceptionLog.record("the start of reviews", error);
        return fail("unavailable", "an exception, see the log");
    }
}

function describeRound(stopReason: Result<string | null>, { leftOutNames, runningCount }: ReviewPool<Candidate>, { hasExceptions }: ExceptionLog): string {
    const reason = stopReason.isOk ? stopReason.value : stopReason.error.message;
    const workPhrase = reason === null ? "polled every repo" : `started nothing more: ${reason}`;
    const leftOutPhrase = leftOutNames.length === 0 ? "" : `; left out after an exception: ${leftOutNames.join(", ")}`;
    // The last round can go well hours after the exception that makes the poll fail.
    const failurePhrase = runningCount === 0 && hasExceptions ? "; an exception was logged earlier in this poll" : "";
    return `${workPhrase}${leftOutPhrase}${failurePhrase}; reviews running: ${runningCount}`;
}

// A round that cannot be recorded must not end the reviews that run.
async function tryRecordRound(summary: string, services: PollServices, exceptionLog: ExceptionLog): Promise<void> {
    try {
        logIfFailed(services.logger, await services.recordRound(summary), "record the round");
    } catch (error) {
        exceptionLog.record("the record of the round", error);
    }
}

async function waitForNextRound(reviewEnd: Promise<void>, services: PollServices): Promise<void> {
    const sleepController = new AbortController();
    await Promise.race([reviewEnd, services.sleep(ROUND_INTERVAL_MILLISECONDS, sleepController.signal)]);
    sleepController.abort();
}

/**
 * Runs one poll: rounds that start reviews in every repo, until no review runs. A round starts
 * nothing while the reviewer is paused or waits for Claude, or when the state cannot be read, and
 * nothing more after an exception. Running reviews finish.
 * @param services GitHub per repo, the state, the lock of each pull request, the clock and the logger.
 * @returns What the last round did, and whether the poll failed.
 */
export async function pollRepositories(services: PollServices): Promise<PollReport> {
    const exceptionLog = new ExceptionLog(services.logger);
    const pool = new ReviewPool<Candidate>(services.clock, exceptionLog, services.reviewLimit);
    for (;;) {
        const reviewEnd = pool.nextEnd;
        const stopReason = await tryStartReviews(services, pool, exceptionLog);
        const { runningCount } = pool;
        await tryRecordRound(describeRound(stopReason, pool, exceptionLog), services, exceptionLog);
        if (runningCount === 0) {
            // Described again, because the record itself can have thrown.
            return { hasFailed: exceptionLog.hasExceptions || !stopReason.isOk, summary: describeRound(stopReason, pool, exceptionLog) };
        }
        await waitForNextRound(reviewEnd, services);
    }
}
