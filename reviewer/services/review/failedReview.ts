import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { type Logger, logIfFailed } from "../../utils/logger.ts";
import { escapeHtml } from "../../utils/markdownText.ts";
import { maskSecrets } from "../../utils/maskSecrets.ts";
import type { Result, ReviewerError } from "../../utils/result.ts";
import { endUnfinishedReview } from "./endUnfinishedReview.ts";
import { attemptKeyOf, overloadKeyOf } from "./failureKeys.ts";
import type { ReviewLedger } from "./reviewLedger.ts";

/** What the end of a failed review uses. */
export interface FailedReviewServices {
    clock: Clock;
    gateway: ReviewGateway;
    ledger: ReviewLedger;
    logger: Logger;
}

/** A review that ended without a result. hasGivenUp is true once the pull request says so and polls stop trying. */
export interface FailedReview {
    error: ReviewerError;
    hasGivenUp: boolean;
    kind: "failed";
}

/** The count of one kind of failure at one head commit. */
interface FailureCount {
    failureKey: string;
    limit: number;
    /** What the log calls the count when it cannot be cleared. */
    logName: string;
    /** What happened, up to the number of times. */
    phrase: string;
}

// After this many failed attempts at one head commit the reviewer gives up, so the check never hangs and never passes.
const ATTEMPT_LIMIT = 3;
// An overload passes by itself, so it may end more reviews than another failure. With the wait below, polls alone need about two hours for 12.
const OVERLOAD_LIMIT = 12;
// Shorter than the wait for a plan limit, because an overload usually passes in minutes. Not shorter
// still, because each new review starts from the beginning and spends its tokens again.
const OVERLOAD_WAIT_MILLISECONDS = 10 * 60 * 1000;
// Claude's plan limits reset on a rolling window, so polls start no review for this long.
const PLAN_LIMIT_WAIT_MILLISECONDS = 30 * 60 * 1000;
const RETRY_HINT = "Run `review` on this pull request to try again.";
const WAITS = {
    overloaded: { cause: "overload", milliseconds: OVERLOAD_WAIT_MILLISECONDS },
    "plan-limit": { cause: "plan limit", milliseconds: PLAN_LIMIT_WAIT_MILLISECONDS },
} as const;

// An overload is not the review's fault, so it has a count of its own with a higher limit.
function countsOf({ gateway }: FailedReviewServices, pullRequest: PullRequest): { attempts: FailureCount; overloads: FailureCount } {
    return {
        attempts: { failureKey: attemptKeyOf(gateway.repository, pullRequest), limit: ATTEMPT_LIMIT, logName: "failed attempts", phrase: "The review failed" },
        overloads: { failureKey: overloadKeyOf(gateway.repository, pullRequest), limit: OVERLOAD_LIMIT, logName: "overloads", phrase: "Claude was overloaded" },
    };
}

/**
 * Logs a failure that counts no attempt and writes nothing to GitHub.
 * @param logger The review's logger.
 * @param error What failed.
 * @returns The failed review, which the next poll tries again.
 */
export function reportFailure(logger: Logger, error: ReviewerError): FailedReview {
    logger.error(`review failed: ${error.category}: ${error.message}`);
    return { error, hasGivenUp: false, kind: "failed" };
}

// Every review that starts before the wait ends would meet the same limit, so polls start none.
async function recordWait({ clock, ledger, logger }: FailedReviewServices, category: keyof typeof WAITS): Promise<void> {
    const { cause, milliseconds } = WAITS[category];
    const resumeAt = new Date(clock.now().getTime() + milliseconds);
    logIfFailed(logger, await ledger.backOffUntil(resumeAt), `record the wait for Claude's ${cause}`);
}

async function showWaitForClaude({ gateway, logger }: FailedReviewServices, checkId: number, cause: string): Promise<void> {
    const waiting = { summary: `${cause}. The review resumes later.`, title: "Waiting for Claude" };
    logIfFailed(logger, await gateway.updateCheck(checkId, waiting), "mark the check as waiting for Claude");
}

async function giveUp(services: FailedReviewServices, pullRequest: PullRequest, checkId: number, { error, summary }: { error: ReviewerError; summary: string }): Promise<FailedReview> {
    const ended = await endUnfinishedReview(services.gateway, pullRequest, checkId, `${summary}. ${RETRY_HINT}`);
    logIfFailed(services.logger, ended, "say that the review could not finish");
    return { error, hasGivenUp: ended.isOk, kind: "failed" };
}

// A message can name a branch, and git allows "<" in branch names, so HTML is escaped.
function describeError({ category, message }: ReviewerError): string {
    return `${category}: ${escapeHtml(maskSecrets(message))}`;
}

function describeLastFailure(error: ReviewerError, failureCount: Result<number>): string {
    const attemptPhrase = failureCount.isOk ? `${failureCount.value} times` : "and its attempts cannot be counted";
    return `The review failed ${attemptPhrase} (${describeError(error)})`;
}

async function handleFailedAttempt(services: FailedReviewServices, pullRequest: PullRequest, checkId: number, error: ReviewerError): Promise<FailedReview> {
    const { gateway, ledger, logger } = services;
    const { failureKey, limit } = countsOf(services, pullRequest).attempts;
    const attemptCount = await ledger.recordFailure(failureKey);
    logIfFailed(logger, attemptCount, "record the failed attempt");
    // Attempts that cannot be counted could go on for ever, so the first one ends the review.
    if (!attemptCount.isOk || attemptCount.value >= limit) {
        return giveUp(services, pullRequest, checkId, { error, summary: describeLastFailure(error, attemptCount) });
    }
    const retrying = { summary: `Attempt ${attemptCount.value} failed (${describeError(error)}). The next poll tries again.`, title: "Retrying the review" };
    logIfFailed(logger, await gateway.updateCheck(checkId, retrying), "mark the check as retrying");
    return { error, hasGivenUp: false, kind: "failed" };
}

async function handleOverload(services: FailedReviewServices, pullRequest: PullRequest, checkId: number, error: ReviewerError): Promise<FailedReview> {
    const { ledger, logger } = services;
    const { failureKey, limit } = countsOf(services, pullRequest).overloads;
    await recordWait(services, "overloaded");
    const overloadCount = await ledger.recordFailure(failureKey);
    logIfFailed(logger, overloadCount, "count the overload");
    if (!overloadCount.isOk || overloadCount.value >= limit) {
        return giveUp(services, pullRequest, checkId, { error, summary: describeLastFailure(error, overloadCount) });
    }
    await showWaitForClaude(services, checkId, `Claude is overloaded or limits requests for a moment (${overloadCount.value} of ${limit} times)`);
    return { error, hasGivenUp: false, kind: "failed" };
}

/**
 * Ends a review that failed: a plan limit and an overload keep polls from starting reviews, and
 * every failure but a plan limit counts for the head commit. At the limit the pull request gets a review that says so.
 * @param services GitHub, the ledger, the clock and the logger.
 * @param pullRequest The pull request, with the head commit that was reviewed.
 * @param checkId The check to update, or null when there is none. Then the failure is only logged.
 * @param error What failed.
 * @returns The failed review, and whether the reviewer gave up on the commit.
 */
export async function handleFailure(services: FailedReviewServices, pullRequest: PullRequest, checkId: number | null, error: ReviewerError): Promise<FailedReview> {
    const failure = reportFailure(services.logger, error);
    if (checkId === null) {
        return failure;
    }
    if (error.category === "overloaded") {
        return handleOverload(services, pullRequest, checkId, error);
    }
    if (error.category === "plan-limit") {
        await recordWait(services, "plan-limit");
        await showWaitForClaude(services, checkId, "Claude's plan limit was reached");
        return failure;
    }
    return handleFailedAttempt(services, pullRequest, checkId, error);
}

/**
 * Ends the review of a head commit whose attempts are used up, without starting Claude.
 * @param services GitHub, the ledger, the clock and the logger.
 * @param pullRequest The pull request, with its head commit.
 * @param checkId The check to fail.
 * @returns The failed review, or null while attempts are left.
 */
export async function endWhenOutOfAttempts(services: FailedReviewServices, pullRequest: PullRequest, checkId: number): Promise<FailedReview | null> {
    const { attempts, overloads } = countsOf(services, pullRequest);
    for (const { failureKey, limit, phrase } of [attempts, overloads]) {
        const count = await services.ledger.readFailureCount(failureKey);
        if (!count.isOk) {
            return reportFailure(services.logger, count.error);
        }
        if (count.value >= limit) {
            const summary = `${phrase} ${count.value} times`;
            return giveUp(services, pullRequest, checkId, { error: { category: "rejected", message: `${summary} on this commit` }, summary });
        }
    }
    return null;
}

/**
 * Forgets the failures of a head commit, once its review is posted.
 * @param services The ledger and the logger, with the gateway that names the repo.
 * @param pullRequest The pull request, with its head commit.
 */
export async function clearFailureCounts(services: FailedReviewServices, pullRequest: PullRequest): Promise<void> {
    for (const { failureKey, logName } of Object.values(countsOf(services, pullRequest))) {
        logIfFailed(services.logger, await services.ledger.clearFailures(failureKey), `clear the ${logName}`);
    }
}
