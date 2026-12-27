import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { Finding } from "../../models/finding.ts";
import type { PullRequestSnapshot } from "../../models/pullRequest.ts";
import { pullRequestNameOf } from "../../models/repositoryIdentity.ts";
import type { ReviewDecision } from "../../models/reviewDecision.ts";
import type { Clock } from "../../utils/clock.ts";
import type { ReleaseLock } from "../../utils/fileLock.ts";
import { type Logger, logIfFailed, withName } from "../../utils/logger.ts";
import { escapeHtml } from "../../utils/markdownText.ts";
import { maskSecrets } from "../../utils/maskSecrets.ts";
import { type Result, type ReviewerError, succeed } from "../../utils/result.ts";
import type { WorkspaceOpener } from "../workspace/jobWorkspace.ts";
import { type Assessment, type AssessmentServices, assessChange } from "./assessChange.ts";
import { formatCheckMarker, parseCheckMarker } from "./checkMarker.ts";
import { attemptKeyOf, overloadKeyOf } from "./failureKeys.ts";
import { CLOSED_TITLE, needsReview } from "./needsReview.ts";
import { type PlacedFindings, placeFindings } from "./placeFindings.ts";
import { isSameSnapshot, readSnapshot } from "./pullRequestSnapshot.ts";
import type { ReviewLedger } from "./reviewLedger.ts";
import { buildReviewReport, type ReviewReport } from "./reviewReport.ts";

/** Everything one review uses. */
export interface ReviewServices extends AssessmentServices {
    clock: Clock;
    ledger: ReviewLedger;
    logger: Logger;
}

/**
 * Takes the lock of a head commit, which every run that may write its check holds. Two pull
 * requests can share one. It fails with "held" while another run holds the lock, and with
 * "unavailable" when the lock file cannot be used.
 */
export type CommitLocker = (commitId: string) => Promise<Result<ReleaseLock>>;

/** Which pull request to review, and whether to post the result. */
export interface ReviewRequest {
    isDryRun: boolean;
    /** Asked before the lock and again under it, each time the review starts or starts again. Without it, the first start always reviews and a later one asks needsReview. */
    isNeeded?: (snapshot: PullRequestSnapshot) => Promise<Result<boolean>>;
    lockCommit: CommitLocker;
    /** Called with the head commit each time the review starts or starts again, once it is known to be needed. CI can still run then, so the log's "review started" comes later. */
    onStart?: (headCommitId: string) => void;
    pullRequestNumber: number;
}

/** How one review ended. */
export type ReviewOutcome =
    | { kind: "closed" }
    | { decision: ReviewDecision; kind: "decided"; report: ReviewReport; usage: ClaudeUsage | null }
    | { error: ReviewerError; hasGivenUp: boolean; kind: "failed" }
    | { kind: "kept-changing" }
    | { error: ReviewerError; kind: "locked" }
    | {
          /** True when an earlier start of this review did its work. False when nothing was needed from the beginning. */
          hasStarted: boolean;
          kind: "not-needed";
      }
    | { kind: "waiting-for-ci" };

type AttemptOutcome = Exclude<ReviewOutcome, { kind: "not-needed" }> | { kind: "not-needed" } | { kind: "restart" };

/** A review that failed after its check was opened. */
interface FailedReview {
    checkId: number;
    error: ReviewerError;
    snapshot: PullRequestSnapshot;
}

// After this many failed attempts at the same review the check fails, so it never hangs and never passes.
const ATTEMPT_LIMIT = 3;
// An overload passes by itself, so it may end more reviews than another failure. With the wait below, polls alone need about two hours for 12.
const OVERLOAD_LIMIT = 12;
// Shorter than the wait for a plan limit, because an overload usually passes in minutes. Not shorter
// still, because each new review starts from the beginning and spends its tokens again.
const OVERLOAD_WAIT_MILLISECONDS = 10 * 60 * 1000;
// Claude's plan limits reset on a rolling window, so polls start no review for this long.
const PLAN_LIMIT_WAIT_MILLISECONDS = 30 * 60 * 1000;
// A review restarts when the head or target branch moves while it runs. This counts every start,
// the first one too. Past it the check stays in progress and the next poll tries again.
const RESTART_LIMIT = 3;
const WAITING_OUTPUT = { summary: "The review starts once ci / passed from GitHub Actions is green on this commit.", title: "Waiting for ci / passed" };
const WAITS = {
    overloaded: { cause: "overload", milliseconds: OVERLOAD_WAIT_MILLISECONDS },
    "plan-limit": { cause: "plan limit", milliseconds: PLAN_LIMIT_WAIT_MILLISECONDS },
} as const;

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

function reportFailure(services: ReviewServices, error: ReviewerError): ReviewOutcome {
    services.logger.error(`review failed: ${error.category}: ${error.message}`);
    return { error, hasGivenUp: false, kind: "failed" };
}

// Every review that starts before the wait ends would meet the same limit, so polls start none.
async function recordWait({ clock, ledger, logger }: ReviewServices, category: keyof typeof WAITS): Promise<void> {
    const { cause, milliseconds } = WAITS[category];
    const resumeAt = new Date(clock.now().getTime() + milliseconds);
    logIfFailed(logger, await ledger.backOffUntil(resumeAt), `record the wait for Claude's ${cause}`);
}

async function showWaitForClaude({ gateway, logger }: ReviewServices, checkId: number, cause: string): Promise<void> {
    const waiting = { summary: `${cause}. The review resumes later.`, title: "Waiting for Claude" };
    logIfFailed(logger, await gateway.updateCheck(checkId, waiting), "mark the check as waiting for Claude");
}

// A message can name a branch, and git allows "<" in branch names, so HTML is escaped.
function describeError({ category, message }: ReviewerError): string {
    return `${category}: ${escapeHtml(maskSecrets(message))}`;
}

async function giveUp({ gateway, logger }: ReviewServices, { checkId, error, snapshot }: FailedReview, failureCount: Result<number>): Promise<ReviewOutcome> {
    // Failures that cannot be counted could go on for ever, so the first one ends the review.
    const attemptPhrase = failureCount.isOk ? `${failureCount.value} times` : "and its attempts cannot be counted";
    const summary = `The review failed ${attemptPhrase} (${describeError(error)}). Run \`review\` on this pull request to try again.`;
    const failed = await gateway.completeCheck(checkId, "failure", { summary, title: "The reviewer could not finish" }, snapshot.pullRequest.url);
    logIfFailed(logger, failed, "fail the check");
    return { error, hasGivenUp: true, kind: "failed" };
}

async function handleFailedAttempt(services: ReviewServices, failedReview: FailedReview): Promise<ReviewOutcome> {
    const { gateway, ledger, logger } = services;
    const { checkId, error, snapshot } = failedReview;
    const attemptCount = await ledger.recordFailure(attemptKeyOf(gateway.repository, snapshot));
    logIfFailed(logger, attemptCount, "record the failed attempt");
    if (!attemptCount.isOk || attemptCount.value >= ATTEMPT_LIMIT) {
        return giveUp(services, failedReview, attemptCount);
    }
    const retrying = { summary: `Attempt ${attemptCount.value} failed (${describeError(error)}). The next poll tries again.`, title: "Retrying the review" };
    logIfFailed(logger, await gateway.updateCheck(checkId, retrying), "mark the check as retrying");
    return { error, hasGivenUp: false, kind: "failed" };
}

// An overload is not the review's fault, so it has a count of its own with a higher limit.
async function handleOverload(services: ReviewServices, failedReview: FailedReview): Promise<ReviewOutcome> {
    const { gateway, ledger, logger } = services;
    const { checkId, error, snapshot } = failedReview;
    await recordWait(services, "overloaded");
    const overloadCount = await ledger.recordFailure(overloadKeyOf(gateway.repository, snapshot));
    logIfFailed(logger, overloadCount, "count the overload");
    if (!overloadCount.isOk || overloadCount.value >= OVERLOAD_LIMIT) {
        return giveUp(services, failedReview, overloadCount);
    }
    await showWaitForClaude(services, checkId, `Claude is overloaded or limits requests for a moment (${overloadCount.value} of ${OVERLOAD_LIMIT} times)`);
    return { error, hasGivenUp: false, kind: "failed" };
}

async function handleFailure(services: ReviewServices, snapshot: PullRequestSnapshot, checkId: number | null, error: ReviewerError): Promise<ReviewOutcome> {
    const failure = reportFailure(services, error);
    if (checkId === null) {
        return failure;
    }
    if (error.category === "overloaded") {
        return handleOverload(services, { checkId, error, snapshot });
    }
    if (error.category === "plan-limit") {
        await recordWait(services, "plan-limit");
        await showWaitForClaude(services, checkId, "Claude's plan limit was reached");
        return failure;
    }
    return handleFailedAttempt(services, { checkId, error, snapshot });
}

// It fails, because nothing was decided, and does not stay in progress for good.
async function failClosedCheck(services: ReviewServices, checkId: number, pullRequestUrl: string): Promise<void> {
    const failed = await services.gateway.completeCheck(checkId, "failure", { summary: "No review was posted.", title: CLOSED_TITLE }, pullRequestUrl);
    logIfFailed(services.logger, failed, "fail the check of a closed pull request");
}

// An earlier review can have left its check waiting, and no poll lists a closed pull request.
async function endClosedReview(services: ReviewServices, snapshot: PullRequestSnapshot): Promise<ReviewOutcome> {
    const latest = await services.gateway.readLatestReviewerCheck(snapshot.pullRequest.headCommitId);
    if (!latest.isOk) {
        return handleFailure(services, snapshot, null, latest.error);
    }
    if (latest.value !== null && !latest.value.isCompleted) {
        await failClosedCheck(services, latest.value.id, snapshot.pullRequest.url);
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
        await failClosedCheck(services, checkId, snapshot.pullRequest.url);
        return { kind: "closed" };
    }
    if (!isSameSnapshot(snapshot, current.value)) {
        services.logger.info("moved during the review; starting again");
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
    logIfFailed(services.logger, await services.ledger.clearFailures(attemptKeyOf(gateway.repository, snapshot)), "clear the failed attempts");
    logIfFailed(services.logger, await services.ledger.clearFailures(overloadKeyOf(gateway.repository, snapshot)), "clear the overloads");
    return { decision: assessment.decision, kind: "decided", report, usage: assessment.usage };
}

// The job folder opens once CI has passed, so a pull request that waits for CI logs no start at every poll.
function logStartOnOpening({ logger, openWorkspace }: ReviewServices): WorkspaceOpener {
    return (job) => {
        logger.info("review started");
        return openWorkspace(job);
    };
}

// The list is read before publish asks whether the pull request moved, so its lines belong to the
// reviewed commit. When it cannot be read, every finding goes in the main comment.
async function placeOnDiff({ gateway, logger }: ReviewServices, pullRequestNumber: number, findings: Finding[]): Promise<PlacedFindings> {
    if (findings.length === 0) {
        return { inline: [], mainComment: [] };
    }
    const changedFiles = await gateway.listChangedFiles(pullRequestNumber);
    logIfFailed(logger, changedFiles, "read the lines of the diff");
    return placeFindings(findings, changedFiles.isOk ? changedFiles.value : []);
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
    const assessment = await assessChange(snapshot, { ...services, openWorkspace: logStartOnOpening(services) });
    if (!assessment.isOk) {
        return handleFailure(services, snapshot, checkId, assessment.error);
    }
    if (assessment.value === null) {
        return { kind: "waiting-for-ci" };
    }
    const { findings } = assessment.value;
    const report = buildReviewReport({
        baseBranch: snapshot.pullRequest.baseBranch,
        baseCommitId: snapshot.baseCommitId,
        decision: assessment.value.decision,
        headCommitId: snapshot.pullRequest.headCommitId,
        notJudged: findings?.notJudged ?? [],
        placedFindings: await placeOnDiff(services, snapshot.pullRequest.number, findings?.findings ?? []),
        usage: assessment.value.usage,
    });
    if (checkId === null) {
        return { decision: assessment.value.decision, kind: "decided", report, usage: assessment.value.usage };
    }
    return publish(services, snapshot, checkId, assessment.value, report);
}

// Returns how the review ends when none is needed or that cannot be told, or null when it may run. A closed pull request goes on, so that its check ends.
async function endUnneededReview(request: ReviewRequest, services: ReviewServices, snapshot: PullRequestSnapshot): Promise<AttemptOutcome | null> {
    if (request.isNeeded === undefined || !snapshot.pullRequest.isOpen) {
        return null;
    }
    const isNeeded = await request.isNeeded(snapshot);
    if (!isNeeded.isOk) {
        return reportFailure(services, isNeeded.error);
    }
    return isNeeded.value ? null : { kind: "not-needed" };
}

// Run it while holding the lock of the snapshot's head commit.
async function reviewLocked(request: ReviewRequest, services: ReviewServices, snapshot: PullRequestSnapshot): Promise<AttemptOutcome> {
    if (!request.isDryRun && !snapshot.pullRequest.isOpen) {
        return endClosedReview(services, snapshot);
    }
    // Another run can have reviewed or accepted the commit just before the lock was taken.
    const earlyEnd = await endUnneededReview(request, services, snapshot);
    if (earlyEnd !== null) {
        return earlyEnd;
    }
    request.onStart?.(snapshot.pullRequest.headCommitId);
    return reviewSnapshot(request, services, snapshot);
}

async function attemptReview(request: ReviewRequest, services: ReviewServices): Promise<AttemptOutcome> {
    const snapshot = await readSnapshot(services.gateway, request.pullRequestNumber);
    if (!snapshot.isOk) {
        return reportFailure(services, snapshot.error);
    }
    // Most pull requests of a poll need no review, and this answers without the lock.
    const earlyEnd = await endUnneededReview(request, services, snapshot.value);
    if (earlyEnd !== null) {
        return earlyEnd;
    }
    const lock = await request.lockCommit(snapshot.value.pullRequest.headCommitId);
    if (!lock.isOk) {
        return { error: lock.error, kind: "locked" };
    }
    return reviewLocked(request, services, snapshot.value).finally(lock.value);
}

/**
 * Reviews one pull request's head commit and, unless it is a dry run, posts the review and
 * completes the check. A move of the head or target branch before posting starts it again, and a
 * pull request that is closed by then ends it. One that is closed already gets no new check, and
 * a check that an earlier review left unfinished on its head commit fails. A dry run reviews a
 * closed pull request too. An error, timeout, overload or plan limit never passes the check. A start
 * that needs no review takes no lock. Every other one holds the lock of its own head commit, and
 * writes nothing when it cannot take it. No later start replaces an accepted check or repeats a
 * finished review.
 * @param request The pull request, whether to post, whether a review is needed at all, and the lock.
 * @param services GitHub, the job folder opener, Claude, the ledger, the clock and the logger.
 * @returns How the review ended.
 */
export async function reviewPullRequest(request: ReviewRequest, services: ReviewServices): Promise<ReviewOutcome> {
    const logger = withName(services.logger, pullRequestNameOf(services.gateway.repository, request.pullRequestNumber));
    let { isNeeded } = request;
    for (let attempt = 0; attempt < RESTART_LIMIT; attempt += 1) {
        const outcome = await attemptReview({ ...request, isNeeded }, { ...services, logger });
        if (outcome.kind === "not-needed") {
            // There is a later start only after one that reviewed.
            return { hasStarted: attempt > 0, kind: "not-needed" };
        }
        if (outcome.kind !== "restart") {
            return outcome;
        }
        // The head commit's lock is free between two starts, and a new head's was never held, so the
        // owner can have accepted the commit, or a poll reviewed it.
        isNeeded ??= (snapshot) => needsReview(snapshot, services.gateway);
    }
    return { kind: "kept-changing" };
}
