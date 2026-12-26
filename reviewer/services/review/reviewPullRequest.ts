import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { PullRequest, PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { ReviewDecision } from "../../models/reviewDecision.ts";
import { fullNameOf } from "../../models/repositoryIdentity.ts";
import type { Clock } from "../../utils/clock.ts";
import { type Logger, logUntakenLock } from "../../utils/logger.ts";
import { escapeHtml } from "../../utils/markdownText.ts";
import { maskSecrets } from "../../utils/maskSecrets.ts";
import { type Result, type ReviewerError, succeed } from "../../utils/result.ts";
import { type Assessment, type AssessmentServices, assessChange } from "./assessChange.ts";
import { formatCheckMarker, parseCheckMarker } from "./checkMarker.ts";
import { type CommitLocker, lockHeadCommit } from "./lockHeadCommit.ts";
import { isSameSnapshot, readSnapshot } from "./pullRequestSnapshot.ts";
import type { ReviewLedger } from "./reviewLedger.ts";
import { buildReviewReport, type ReviewReport } from "./reviewReport.ts";

/** Everything one review uses. */
export interface ReviewServices extends AssessmentServices {
    clock: Clock;
    ledger: ReviewLedger;
    lockCommit: CommitLocker;
    logger: Logger;
}

/** Which pull request to review, and whether to post the result. */
export interface ReviewRequest {
    isDryRun: boolean;
    /** Asked while the head commit is locked, each time the review starts or starts again. Without it the review always runs. */
    isNeeded?: (pullRequest: PullRequest) => Promise<Result<boolean>>;
    pullRequestNumber: number;
}

/** How one review ended. */
export type ReviewOutcome =
    | { kind: "closed" }
    | { error: ReviewerError; kind: "commit-locked" }
    | { decision: ReviewDecision; kind: "decided"; report: ReviewReport; usage: ClaudeUsage | null }
    | { error: ReviewerError; hasGivenUp: boolean; kind: "failed" }
    | { kind: "kept-changing" }
    | { kind: "not-needed" }
    | { kind: "waiting-for-ci" };

/** The check's title when the pull request was closed before its review ended. A poll reads it to review again if it is reopened. */
export const CLOSED_TITLE = "The pull request was closed before its review finished";

type AttemptOutcome = ReviewOutcome | { kind: "restart" };

// A review restarts when the head or target branch moves while it runs. Past this the
// check stays in progress and the next poll tries again.
const RESTART_LIMIT = 3;
// After this many failed attempts at the same review the check fails, so it never hangs and never passes.
const ATTEMPT_LIMIT = 3;
// Claude's plan limits reset on a rolling window, so polls pause this long before trying again.
const PLAN_LIMIT_WAIT_MILLISECONDS = 30 * 60 * 1000;
const WAITING_OUTPUT = { summary: "The review starts once ci / passed from GitHub Actions is green on this commit.", title: "Waiting for ci / passed" };

// A check or a state that cannot be updated stays as it was, which never passes: the failure is logged, not hidden.
function logIfFailed(services: ReviewServices, result: Result<unknown>, action: string): void {
    if (!result.isOk) {
        services.logger.error(`could not ${action}: ${result.error.message}`);
    }
}

function reviewKeyOf(services: ReviewServices, snapshot: PullRequestSnapshot): string {
    const { pullRequest } = snapshot;
    return `${fullNameOf(services.gateway.repository)}#${pullRequest.number}@${pullRequest.headCommitId}:${snapshot.baseCommitId}`;
}

// Reuses the check a waiting review opened for the same target commit; otherwise opens a new one.
async function prepareCheck(services: ReviewServices, snapshot: PullRequestSnapshot): Promise<Result<number>> {
    const { gateway } = services;
    const latest = await gateway.readLatestReviewerCheck(snapshot.pullRequest.headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    const marker = latest.value === null ? null : parseCheckMarker(latest.value.externalId);
    if (latest.value !== null && !latest.value.isCompleted && marker?.baseCommitId === snapshot.baseCommitId && !marker.isAccepted) {
        return succeed(latest.value.id);
    }
    return gateway.createCheck({
        commitId: snapshot.pullRequest.headCommitId,
        externalId: formatCheckMarker({ baseCommitId: snapshot.baseCommitId, isAccepted: false }),
        output: WAITING_OUTPUT,
    });
}

function failBeforeCheck(services: ReviewServices, pullRequestNumber: number, error: ReviewerError): ReviewOutcome {
    services.logger.error(`review failed on #${pullRequestNumber}: ${error.category}: ${error.message}`);
    return { error, hasGivenUp: false, kind: "failed" };
}

async function handleFailure(services: ReviewServices, snapshot: PullRequestSnapshot, checkId: number | null, error: ReviewerError): Promise<ReviewOutcome> {
    const failure = failBeforeCheck(services, snapshot.pullRequest.number, error);
    if (checkId === null) {
        return failure;
    }
    const { gateway } = services;
    if (error.category === "plan-limit") {
        const resumeAt = new Date(services.clock.now().getTime() + PLAN_LIMIT_WAIT_MILLISECONDS);
        logIfFailed(services, await services.ledger.backOffUntil(resumeAt), "record the wait for Claude's plan limit");
        const waiting = { summary: "Claude's plan limit was reached. The review resumes later.", title: "Waiting for Claude" };
        logIfFailed(services, await gateway.updateCheck(checkId, waiting), "mark the check as waiting for Claude");
        return { error, hasGivenUp: false, kind: "failed" };
    }
    const attempt = await services.ledger.recordAttempt(reviewKeyOf(services, snapshot));
    logIfFailed(services, attempt, "record the failed attempt");
    // A message can name a branch, and git allows "<" in branch names, so HTML is escaped.
    const message = escapeHtml(maskSecrets(error.message));
    if (attempt.isOk && attempt.value < ATTEMPT_LIMIT) {
        const retrying = { summary: `Attempt ${attempt.value} failed (${error.category}: ${message}). The next poll tries again.`, title: "Retrying the review" };
        logIfFailed(services, await gateway.updateCheck(checkId, retrying), "mark the check as retrying");
        return { error, hasGivenUp: false, kind: "failed" };
    }
    // Attempts that cannot be counted could go on for ever, so the first one ends the review.
    const attemptPhrase = attempt.isOk ? `${attempt.value} times` : "and its attempts cannot be counted";
    const summary = `The review failed ${attemptPhrase} (${error.category}: ${message}). Run \`review\` on this pull request to try again.`;
    const failed = await gateway.completeCheck(checkId, "failure", { summary, title: "The reviewer could not finish" }, snapshot.pullRequest.url);
    logIfFailed(services, failed, "fail the check");
    return { error, hasGivenUp: true, kind: "failed" };
}

// It fails, because nothing was decided, and does not stay in progress for good.
async function failClosedCheck(services: ReviewServices, snapshot: PullRequestSnapshot, checkId: number): Promise<ReviewOutcome> {
    const failed = await services.gateway.completeCheck(checkId, "failure", { summary: "No review was posted.", title: CLOSED_TITLE }, snapshot.pullRequest.url);
    // No poll tries a closed pull request again, so this counts no attempt and is reported at once.
    return failed.isOk ? { kind: "closed" } : handleFailure(services, snapshot, null, failed.error);
}

// An earlier review can have left its check waiting, and no poll lists a closed pull request.
async function endClosedReview(services: ReviewServices, snapshot: PullRequestSnapshot): Promise<ReviewOutcome> {
    const latest = await services.gateway.readLatestReviewerCheck(snapshot.pullRequest.headCommitId);
    if (!latest.isOk) {
        return handleFailure(services, snapshot, null, latest.error);
    }
    if (latest.value !== null && !latest.value.isCompleted) {
        return failClosedCheck(services, snapshot, latest.value.id);
    }
    return { kind: "closed" };
}

async function publish(services: ReviewServices, snapshot: PullRequestSnapshot, checkId: number, assessment: Assessment, report: ReviewReport): Promise<AttemptOutcome> {
    const { gateway } = services;
    const current = await readSnapshot(gateway, snapshot.pullRequest.number);
    if (!current.isOk) {
        return handleFailure(services, snapshot, checkId, current.error);
    }
    if (!current.value.pullRequest.isOpen) {
        return failClosedCheck(services, snapshot, checkId);
    }
    if (!isSameSnapshot(snapshot, current.value)) {
        services.logger.info(`#${snapshot.pullRequest.number} moved during the review; starting again`);
        return { kind: "restart" };
    }
    const number = snapshot.pullRequest.number;
    const posted = await gateway.postReview(number, { body: report.body, commitId: snapshot.pullRequest.headCommitId, event: assessment.decision.reviewEvent });
    if (!posted.isOk) {
        return handleFailure(services, snapshot, checkId, posted.error);
    }
    const completed = await gateway.completeCheck(checkId, assessment.decision.checkConclusion, report.checkOutput, snapshot.pullRequest.url);
    if (!completed.isOk) {
        return handleFailure(services, snapshot, checkId, completed.error);
    }
    logIfFailed(services, await services.ledger.clearAttempts(reviewKeyOf(services, snapshot)), "clear the failed attempts");
    return { decision: assessment.decision, kind: "decided", report, usage: assessment.usage };
}

async function reviewSnapshot(request: ReviewRequest, services: ReviewServices, snapshot: PullRequestSnapshot): Promise<AttemptOutcome> {
    let checkId: number | null = null;
    if (!request.isDryRun) {
        const check = await prepareCheck(services, snapshot);
        if (!check.isOk) {
            return handleFailure(services, snapshot, null, check.error);
        }
        checkId = check.value;
    }
    const assessment = await assessChange(snapshot, services);
    if (!assessment.isOk) {
        return handleFailure(services, snapshot, checkId, assessment.error);
    }
    if (assessment.value === null) {
        return { kind: "waiting-for-ci" };
    }
    const report = buildReviewReport({
        baseBranch: snapshot.pullRequest.baseBranch,
        baseCommitId: snapshot.baseCommitId,
        decision: assessment.value.decision,
        findings: assessment.value.findings,
        headCommitId: snapshot.pullRequest.headCommitId,
        usage: assessment.value.usage,
    });
    if (checkId === null) {
        return { decision: assessment.value.decision, kind: "decided", report, usage: assessment.value.usage };
    }
    return publish(services, snapshot, checkId, assessment.value, report);
}

async function startReview(request: ReviewRequest, services: ReviewServices, snapshot: PullRequestSnapshot): Promise<AttemptOutcome> {
    if (!request.isDryRun && !snapshot.pullRequest.isOpen) {
        return endClosedReview(services, snapshot);
    }
    const isNeeded = request.isNeeded === undefined ? succeed(true) : await request.isNeeded(snapshot.pullRequest);
    if (!isNeeded.isOk) {
        return failBeforeCheck(services, request.pullRequestNumber, isNeeded.error);
    }
    return isNeeded.value ? reviewSnapshot(request, services, snapshot) : { kind: "not-needed" };
}

async function attemptReview(request: ReviewRequest, services: ReviewServices): Promise<AttemptOutcome> {
    const snapshot = await readSnapshot(services.gateway, request.pullRequestNumber);
    if (!snapshot.isOk) {
        return failBeforeCheck(services, request.pullRequestNumber, snapshot.error);
    }
    const commitLock = await lockHeadCommit(services.lockCommit, services.gateway.repository, snapshot.value.pullRequest.headCommitId);
    if (!commitLock.isOk) {
        logUntakenLock(services.logger, `#${request.pullRequestNumber} not reviewed`, commitLock.error);
        return { error: commitLock.error, kind: "commit-locked" };
    }
    return startReview(request, services, snapshot.value).finally(commitLock.value);
}

/**
 * Reviews one pull request's head commit and, unless it is a dry run, posts the review and
 * completes the check. A move of the head or target branch before posting starts it again, and a
 * pull request that is closed by then ends it. One that is closed already gets no new check, and
 * a check that an earlier review left unfinished on its head commit fails. A dry run reviews a
 * closed pull request too. An error, timeout or plan limit never passes the check.
 * @param request The pull request, whether to post, and whether a review is needed at all.
 * @param services GitHub, the job folder opener, Claude, the ledger, the commit lock, the clock and the logger.
 * @returns How the review ended.
 */
export async function reviewPullRequest(request: ReviewRequest, services: ReviewServices): Promise<ReviewOutcome> {
    for (let attempt = 0; attempt < RESTART_LIMIT; attempt += 1) {
        const outcome = await attemptReview(request, services);
        if (outcome.kind !== "restart") {
            return outcome;
        }
    }
    return { kind: "kept-changing" };
}
