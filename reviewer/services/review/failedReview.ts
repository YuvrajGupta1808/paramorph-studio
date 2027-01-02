import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { type Logger, logIfFailed } from "../../utils/logger.ts";
import type { ReviewerError } from "../../utils/result.ts";
import { endUnfinishedReview } from "./endUnfinishedReview.ts";
import { buildAttemptKey, buildOverloadKey } from "./failureKeys.ts";
import type { ReviewLedger } from "./reviewLedger.ts";

/** What the end of a failed review uses. */
export interface FailedReviewServices {
    clock: Clock;
    gateway: ReviewGateway;
    ledger: ReviewLedger;
    logger: Logger;
}

/** A review that ended without a result. hasGivenUp is true when it posted that it could not finish, and polls then stop trying. */
export interface FailedReview {
    error: ReviewerError;
    hasGivenUp: boolean;
    kind: "failed";
}

/** The count of one kind of failure at one head commit. */
interface FailureCount {
    failureKey: string;
    limit: number;
    /** What the log calls the count. */
    logName: string;
    /** What happened, up to the number of times. */
    phrase: string;
}

// After this many failed attempts at one head commit the reviewer gives up and says so, so a review never fails for ever.
const ATTEMPT_LIMIT = 3;
// An overload passes by itself, so it may end more reviews than another failure. With the wait below, polls alone need about two hours for 12.
const OVERLOAD_LIMIT = 12;
// Shorter than the wait for a plan limit, because an overload usually passes in minutes. Not shorter
// still, because each new review starts from the beginning and spends its tokens again.
const OVERLOAD_WAIT_MILLISECONDS = 10 * 60 * 1000;
// Claude's plan limits reset on a rolling window, so polls start no review for this long.
const PLAN_LIMIT_WAIT_MILLISECONDS = 30 * 60 * 1000;
const WAITS = {
    overloaded: { cause: "overload", milliseconds: OVERLOAD_WAIT_MILLISECONDS },
    "plan-limit": { cause: "plan limit", milliseconds: PLAN_LIMIT_WAIT_MILLISECONDS },
} as const;

// An overload is not the review's fault, so it has a count of its own with a higher limit.
function buildFailureCounts({ gateway }: FailedReviewServices, pullRequest: PullRequest): { attempts: FailureCount; overloads: FailureCount } {
    return {
        attempts: { failureKey: buildAttemptKey(gateway.repository, pullRequest), limit: ATTEMPT_LIMIT, logName: "failed attempts", phrase: "The review failed" },
        overloads: { failureKey: buildOverloadKey(gateway.repository, pullRequest), limit: OVERLOAD_LIMIT, logName: "overloads", phrase: "Claude was overloaded" },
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

// Every review that starts before the wait ends would meet the same limit, so polls start none. A limit or an overload on
// one model holds back the other too, on purpose: one wait is simpler, and the account's main limits cover both.
async function recordWait({ clock, ledger, logger }: FailedReviewServices, category: keyof typeof WAITS): Promise<void> {
    const { cause, milliseconds } = WAITS[category];
    const resumeAt = new Date(clock.now().getTime() + milliseconds);
    logIfFailed(logger, await ledger.backOffUntil(resumeAt), `record the wait for Claude's ${cause}`);
}

async function giveUp({ gateway, logger }: FailedReviewServices, pullRequest: PullRequest, error: ReviewerError): Promise<FailedReview> {
    const endResult = await endUnfinishedReview(gateway, pullRequest);
    logIfFailed(logger, endResult, "end the unfinished review");
    return { error, hasGivenUp: endResult.isOk && endResult.value, kind: "failed" };
}

async function handleCountedFailure(services: FailedReviewServices, pullRequest: PullRequest, error: ReviewerError): Promise<FailedReview> {
    const { ledger, logger } = services;
    const { attempts, overloads } = buildFailureCounts(services, pullRequest);
    const { failureKey, limit, logName } = error.category === "overloaded" ? overloads : attempts;
    const count = await ledger.recordFailure(failureKey);
    if (!count.isOk) {
        logIfFailed(logger, count, `count the ${logName}`);
        // Failures that cannot be counted could go on for ever, so the first one ends the review.
        return giveUp(services, pullRequest, error);
    }
    logger.info(`${logName} at this commit: ${count.value}, limit ${limit}`);
    return count.value < limit ? { error, hasGivenUp: false, kind: "failed" } : giveUp(services, pullRequest, error);
}

/**
 * Ends a review that failed: a plan limit and an overload keep polls from starting reviews, and
 * every failure but a plan limit counts for the head commit. At the limit endUnfinishedReview ends it.
 * @param services GitHub, the ledger, the clock and the logger.
 * @param pullRequest The pull request, with the head commit that was reviewed.
 * @param error What failed.
 * @returns The failed review, and whether it was posted that it could not finish.
 */
export async function handleFailure(services: FailedReviewServices, pullRequest: PullRequest, error: ReviewerError): Promise<FailedReview> {
    const failure = reportFailure(services.logger, error);
    if (error.category === "plan-limit" || error.category === "overloaded") {
        await recordWait(services, error.category);
    }
    return error.category === "plan-limit" ? failure : handleCountedFailure(services, pullRequest, error);
}

/**
 * Ends the review of a head commit whose attempts are used up, without starting Claude.
 * @param services GitHub, the ledger, the clock and the logger.
 * @param pullRequest The pull request, with its head commit.
 * @returns The failed review, or null while attempts are left.
 */
export async function endWhenOutOfAttempts(services: FailedReviewServices, pullRequest: PullRequest): Promise<FailedReview | null> {
    const { attempts, overloads } = buildFailureCounts(services, pullRequest);
    for (const { failureKey, limit, phrase } of [attempts, overloads]) {
        const count = await services.ledger.readFailureCount(failureKey);
        if (!count.isOk) {
            return reportFailure(services.logger, count.error);
        }
        if (count.value >= limit) {
            return giveUp(services, pullRequest, { category: "rejected", message: `${phrase} ${count.value} times on this commit` });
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
    for (const { failureKey, logName } of Object.values(buildFailureCounts(services, pullRequest))) {
        logIfFailed(services.logger, await services.ledger.clearFailures(failureKey), `clear the ${logName}`);
    }
}
