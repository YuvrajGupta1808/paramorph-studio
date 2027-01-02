import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { ReviewFindings } from "../../models/finding.ts";
import type { PullRequest } from "../../models/pullRequest.ts";
import { formatPullRequestName } from "../../models/repositoryIdentity.ts";
import type { PipelineState, ReviewDecision } from "../../models/reviewDecision.ts";
import type { Clock } from "../../utils/clock.ts";
import type { ReleaseLock } from "../../utils/fileLock.ts";
import { createNamedLogger, type Logger } from "../../utils/logger.ts";
import { type Result, type ReviewerError, succeed } from "../../utils/result.ts";
import { assessChange, type AssessmentServices } from "./assessChange.ts";
import { clearFailureCounts, endWhenOutOfAttempts, type FailedReview, handleFailure, reportFailure } from "./failedReview.ts";
import { isSameChange } from "./isSameChange.ts";
import { type PlacedFinding, placeFindings } from "./placeFindings.ts";
import { postReport } from "./postReport.ts";
import { summarizeReading } from "./readingSummary.ts";
import { isReviewedBranch } from "./reviewedBranches.ts";
import type { ReviewLedger } from "./reviewLedger.ts";
import { buildReviewReport, type ReviewReport } from "./reviewReport.ts";

/** Everything one review uses. */
export interface ReviewServices extends AssessmentServices {
    clock: Clock;
    ledger: ReviewLedger;
    logger: Logger;
}

/**
 * Takes the lock of a pull request, which every run that may post on it holds. It fails with
 * "held" while another run holds the lock, and with "unavailable" when the lock file cannot be used.
 */
export type PullRequestLocker = (pullRequestNumber: number) => Promise<Result<ReleaseLock>>;

/** Which pull request to review, and whether to post the result. */
export interface ReviewRequest {
    /** True for a poll: once the attempts at a head commit are used up, Claude does not start for it again. A review by hand always starts. */
    isAttemptLimited?: boolean;
    isDryRun: boolean;
    /** Asked before the lock, and under it each time the review starts or starts again. Without it, a review is always needed. */
    isNeeded?: (pullRequest: PullRequest) => Promise<Result<boolean>>;
    lockPullRequest: PullRequestLocker;
    /** Called with the head commit each time the review starts or starts again, also when its attempts are then used up. */
    onStart?: (headCommitId: string) => void;
    pullRequestNumber: number;
}

interface DecidedReview {
    decision: ReviewDecision;
    kind: "decided";
    report: ReviewReport;
    usage: ClaudeUsage | null;
}

/** How one review ended. Only "decided" posted the reviewer's verdict, and not in a dry run. */
export type ReviewOutcome =
    | { kind: "ci-not-passed"; pipelineState: Exclude<PipelineState, "passed"> }
    | { kind: "closed" }
    | DecidedReview
    | FailedReview
    | { kind: "kept-changing" }
    | { error: ReviewerError; kind: "locked" }
    | { kind: "not-needed" }
    | { baseBranch: string; kind: "other-target" };

type AttemptOutcome = ReviewOutcome | { kind: "restart"; pullRequest: PullRequest };

// A review restarts when the head commit or the target branch changes while it runs. This counts
// every start, the first one too. Past it nothing is posted, and the next poll tries again.
const RESTART_LIMIT = 3;

// Returns how the review ends without a start, or null when it may start.
async function endBeforeStart(request: ReviewRequest, { gateway, logger }: ReviewServices, pullRequest: PullRequest): Promise<ReviewOutcome | null> {
    if (!pullRequest.isOpen && !request.isDryRun) {
        return { kind: "closed" };
    }
    if (!isReviewedBranch(pullRequest.baseBranch)) {
        return { baseBranch: pullRequest.baseBranch, kind: "other-target" };
    }
    const pipelineState = await gateway.readPipelineState(pullRequest.headCommitId);
    if (!pipelineState.isOk) {
        return reportFailure(logger, pipelineState.error);
    }
    if (pipelineState.value !== "passed") {
        return { kind: "ci-not-passed", pipelineState: pipelineState.value };
    }
    const isNeeded = await request.isNeeded?.(pullRequest);
    if (isNeeded === undefined) {
        return null;
    }
    if (!isNeeded.isOk) {
        return reportFailure(logger, isNeeded.error);
    }
    return isNeeded.value ? null : { kind: "not-needed" };
}

// The list is read before publish asks whether the pull request changed, so its lines belong to the
// reviewed commit.
async function placeOnDiff({ gateway }: ReviewServices, pullRequestNumber: number, reported: ReviewFindings | null): Promise<Result<PlacedFinding[]>> {
    if (reported === null || reported.findings.length === 0) {
        return succeed([]);
    }
    const changedFiles = await gateway.listChangedFiles(pullRequestNumber);
    return changedFiles.isOk ? succeed(placeFindings(reported.findings, changedFiles.value)) : changedFiles;
}

async function publish(services: ReviewServices, pullRequest: PullRequest, review: DecidedReview): Promise<AttemptOutcome> {
    const { gateway, logger } = services;
    const { headCommitId: commitId, number: pullRequestNumber } = pullRequest;
    const currentPullRequest = await gateway.readPullRequest(pullRequestNumber);
    if (!currentPullRequest.isOk) {
        return handleFailure(services, pullRequest, currentPullRequest.error);
    }
    // A pull request that was closed meanwhile ends at the next start.
    if (!isSameChange(pullRequest, currentPullRequest.value)) {
        logger.info("changed during the review");
        return { kind: "restart", pullRequest: currentPullRequest.value };
    }
    const postResult = await postReport({ commitId, event: review.decision.reviewEvent, pullRequestNumber, report: review.report }, services);
    if (!postResult.isOk) {
        return handleFailure(services, pullRequest, postResult.error);
    }
    await clearFailureCounts(services, pullRequest);
    return review;
}

// A dry run counts nothing and posts nothing, also when it fails.
async function endFailedReview({ isDryRun }: ReviewRequest, services: ReviewServices, pullRequest: PullRequest, error: ReviewerError): Promise<FailedReview> {
    return isDryRun ? reportFailure(services.logger, error) : handleFailure(services, pullRequest, error);
}

async function assessAndPublish(request: ReviewRequest, services: ReviewServices, pullRequest: PullRequest): Promise<AttemptOutcome> {
    const baseCommitId = await services.gateway.readBranchHead(pullRequest.baseBranch);
    if (!baseCommitId.isOk) {
        return reportFailure(services.logger, baseCommitId.error);
    }
    services.logger.info("review started");
    const snapshot = { baseCommitId: baseCommitId.value, pullRequest };
    const assessment = await assessChange(snapshot, services);
    if (!assessment.isOk) {
        return endFailedReview(request, services, pullRequest, assessment.error);
    }
    const { decision, findings, usage } = assessment.value;
    const model = usage?.model ?? null;
    services.logger.info(summarizeReading(snapshot, usage));
    if (request.isDryRun) {
        // It opens no threads, so it needs no places on GitHub's diff.
        return { decision, kind: "decided", report: buildReviewReport({ decision, model, placedFindings: [], reported: findings }), usage };
    }
    const placedFindings = await placeOnDiff(services, pullRequest.number, findings);
    if (!placedFindings.isOk) {
        return handleFailure(services, pullRequest, placedFindings.error);
    }
    const report = buildReviewReport({ decision, model, placedFindings: placedFindings.value, reported: findings });
    return publish(services, pullRequest, { decision, kind: "decided", report, usage });
}

async function reviewHead(request: ReviewRequest, services: ReviewServices, pullRequest: PullRequest): Promise<AttemptOutcome> {
    try {
        return await assessAndPublish(request, services, pullRequest);
    } catch (exception) {
        // The same bug can come back at every try, so it counts like any other failure. The caller logs where it is.
        await endFailedReview(request, services, pullRequest, { category: "unavailable", message: "an exception ended it" });
        throw exception;
    }
}

// Run it while holding the lock of the pull request.
async function attemptReview(request: ReviewRequest, services: ReviewServices, pullRequest: PullRequest): Promise<AttemptOutcome> {
    const earlyEnd = await endBeforeStart(request, services, pullRequest);
    if (earlyEnd !== null) {
        return earlyEnd;
    }
    request.onStart?.(pullRequest.headCommitId);
    const failedReview = request.isAttemptLimited === true ? await endWhenOutOfAttempts(services, pullRequest) : null;
    return failedReview ?? reviewHead(request, services, pullRequest);
}

// The lock stays held between two starts, so no other run can review or accept in between.
async function reviewLocked(request: ReviewRequest, services: ReviewServices, pullRequestAtStart: PullRequest): Promise<ReviewOutcome> {
    let pullRequest = pullRequestAtStart;
    for (let attempt = 0; attempt < RESTART_LIMIT; attempt += 1) {
        const outcome = await attemptReview(request, services, pullRequest);
        if (outcome.kind !== "restart") {
            return outcome;
        }
        pullRequest = outcome.pullRequest;
    }
    return { kind: "kept-changing" };
}

/**
 * Reviews one pull request's head commit and, unless it is a dry run, posts the review. Nothing is
 * posted while "ci / passed" is not green, for a target other than develop or main, or when no
 * review is needed. When that is so from the start, no lock is taken either. A new head commit or
 * another target branch before posting starts it again; a target branch that only moved does not. A
 * closed pull request gets nothing, except in a dry run. After three failed attempts, exceptions
 * included, or twelve overloads at a head commit, polls stop there and endUnfinishedReview says so.
 * An exception goes on to the caller.
 * @param request The pull request, whether to post, whether a review is needed at all, and the lock.
 * @param services GitHub, the job folder opener, Claude, the ledger, the clock and the logger.
 * @returns How the review ended.
 */
export async function reviewPullRequest(request: ReviewRequest, services: ReviewServices): Promise<ReviewOutcome> {
    const { gateway } = services;
    const namedServices = { ...services, logger: createNamedLogger(services.logger, formatPullRequestName(gateway.repository, request.pullRequestNumber)) };
    const pullRequest = await gateway.readPullRequest(request.pullRequestNumber);
    if (!pullRequest.isOk) {
        return reportFailure(namedServices.logger, pullRequest.error);
    }
    // Most pull requests of a poll need no review, and this answers without the lock.
    const earlyEnd = await endBeforeStart(request, namedServices, pullRequest.value);
    if (earlyEnd !== null) {
        return earlyEnd;
    }
    const lock = await request.lockPullRequest(request.pullRequestNumber);
    if (!lock.isOk) {
        return { error: lock.error, kind: "locked" };
    }
    // Asked again under the lock, because another run can have posted just before it was taken.
    return reviewLocked(request, namedServices, pullRequest.value).finally(lock.value);
}
