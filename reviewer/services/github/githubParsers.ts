import type { PostedReview, PostedReviewState } from "../../models/postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "../../models/pullRequest.ts";
import type { PipelineState } from "../../models/reviewDecision.ts";
import type { ReviewerCheck } from "../../models/reviewerCheck.ts";
import { isCommitId } from "../../utils/commitId.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

// GitHub's JSON is untrusted input: every field is read through these guards.
type JsonRecord = Record<string, unknown>;

const BOT_TYPE = "Bot";
const COMPLETED_STATUS = "completed";
// A cancelled or stale "ci / passed" is waiting for a newer run, not a failed one.
const PIPELINE_WAITING_CONCLUSIONS: readonly string[] = ["cancelled", "stale"];
const POSTED_REVIEW_STATES: readonly PostedReviewState[] = ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"];
const SUCCESS_CONCLUSION = "success";

function asRecord(value: unknown): JsonRecord {
    return typeof value === "object" && value !== null ? (value as JsonRecord) : {};
}

function asString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Reads a pull request from GitHub's JSON.
 * @param value One element of GET /pulls, or GET /pulls/{number}.
 * @returns The pull request, or a failure when a field the reviewer relies on is missing.
 */
export function parsePullRequest(value: unknown): Result<PullRequest> {
    const json = asRecord(value);
    const base = asRecord(json.base);
    const head = asRecord(json.head);
    const autoMerge = json.auto_merge === null || json.auto_merge === undefined ? null : asRecord(json.auto_merge);
    const pullRequest: PullRequest = {
        author: asString(asRecord(json.user).login),
        autoMergeMethod: autoMerge === null ? null : asString(autoMerge.merge_method),
        baseBranch: asString(base.ref),
        baseRepository: asString(asRecord(base.repo).full_name),
        body: asString(json.body),
        headBranch: asString(head.ref),
        headCommitId: asString(head.sha),
        headRepository: asString(asRecord(head.repo).full_name),
        isDraft: json.draft === true,
        isOpen: json.state === "open",
        number: asNumber(json.number),
        title: asString(json.title),
        url: asString(json.html_url),
    };
    if (pullRequest.number <= 0 || !isCommitId(pullRequest.headCommitId) || pullRequest.baseBranch === "") {
        return fail("invalid-output", "a pull request from GitHub had no number, head commit or base branch");
    }
    return succeed(pullRequest);
}

function parseCheckRun(value: unknown): ReviewerCheck {
    const json = asRecord(value);
    return {
        conclusion: typeof json.conclusion === "string" ? json.conclusion : null,
        externalId: asString(json.external_id),
        id: asNumber(json.id),
        isCompleted: json.status === COMPLETED_STATUS,
        title: asString(asRecord(json.output).title),
    };
}

/**
 * Picks the newest check run from a list. GitHub gives a re-run a higher ID.
 * @param body The body of GET /commits/{ref}/check-runs.
 * @returns The newest run, or null when there is none.
 */
export function parseLatestCheckRun(body: unknown): ReviewerCheck | null {
    const runs = asRecord(body).check_runs;
    if (!Array.isArray(runs) || runs.length === 0) {
        return null;
    }
    return runs.map(parseCheckRun).reduce((newest, run) => (run.id > newest.id ? run : newest));
}

/**
 * Turns the newest "ci / passed" run into the state the reviewer waits on.
 * @param check The newest run, or null when CI has not reported yet.
 * @returns passed only for a completed, successful run; failed for any other finished result.
 */
export function pipelineStateOf(check: ReviewerCheck | null): PipelineState {
    if (check === null || !check.isCompleted) {
        return "pending";
    }
    if (check.conclusion === SUCCESS_CONCLUSION) {
        return "passed";
    }
    return PIPELINE_WAITING_CONCLUSIONS.includes(check.conclusion ?? "") ? "pending" : "failed";
}

/**
 * Picks the App's newest review of one commit. It alone decides: when it was dismissed, an older
 * one does not count either.
 * @param reviews Every element of GET /pulls/{number}/reviews. GitHub lists them oldest first.
 * @param commitId The commit the review has to be about.
 * @param appLogin The App's login. A person's account never counts, whatever its login.
 * @returns The review, or null when there is none or the newest was dismissed.
 */
export function parseLatestReview(reviews: readonly unknown[], commitId: string, appLogin: string): PostedReview | null {
    const isFromApp = (user: JsonRecord) => user.type === BOT_TYPE && user.login === appLogin;
    const latest = reviews.map(asRecord).findLast((review) => isFromApp(asRecord(review.user)) && review.commit_id === commitId);
    const state = POSTED_REVIEW_STATES.find((known) => known === latest?.state);
    return state === undefined ? null : { body: asString(latest?.body), id: asNumber(latest?.id), state };
}

/**
 * Reads one conversation comment.
 * @param value One element of GET /issues/{number}/comments.
 * @param appId The reviewer App's ID, to mark its own comments.
 * @returns The comment.
 */
export function parseComment(value: unknown, appId: string): PullRequestComment {
    const json = asRecord(value);
    return {
        author: asString(asRecord(json.user).login),
        body: asString(json.body),
        isFromReviewer: String(asNumber(asRecord(json.performed_via_github_app).id)) === appId,
    };
}

/**
 * Reads one changed file as GitHub counts it.
 * @param value One element of GET /pulls/{number}/files.
 * @returns The file.
 */
export function parsePullRequestFile(value: unknown): PullRequestFile {
    const json = asRecord(value);
    return {
        additions: asNumber(json.additions),
        deletions: asNumber(json.deletions),
        patch: typeof json.patch === "string" ? json.patch : null,
        path: asString(json.filename),
        status: asString(json.status),
    };
}

/** A merged pull request, by its number and its last head commit. */
export interface MergedHeadCommit {
    commitId: string;
    pullRequestNumber: number;
}

/**
 * Lists the head commits of merged pull requests into one branch.
 * @param body The body of GET /commits/{sha}/pulls.
 * @param baseBranch The branch the pull requests must have merged into.
 * @returns The head commit and the number of each.
 */
export function mergedHeadCommits(body: unknown, baseBranch: string): MergedHeadCommit[] {
    if (!Array.isArray(body)) {
        return [];
    }
    return body
        .map(asRecord)
        .filter((pull) => typeof pull.merged_at === "string" && asRecord(pull.base).ref === baseBranch)
        .map((pull) => ({ commitId: asString(asRecord(pull.head).sha), pullRequestNumber: asNumber(pull.number) }))
        .filter(({ commitId, pullRequestNumber }) => isCommitId(commitId) && pullRequestNumber > 0);
}

/**
 * Counts the open (unresolved) review threads from a GraphQL answer.
 * @param body The body of the reviewThreads query.
 * @returns The count, or a failure when GraphQL reported an error or the answer has no threads.
 */
export function parseOpenThreadCount(body: unknown): Result<number> {
    const json = asRecord(body);
    if (Array.isArray(json.errors) && json.errors.length > 0) {
        return fail("rejected", "GitHub's GraphQL API refused the review-thread query");
    }
    const threads = asRecord(asRecord(asRecord(asRecord(json.data).repository).pullRequest).reviewThreads).nodes;
    if (!Array.isArray(threads)) {
        return fail("invalid-output", "the review-thread answer had no threads");
    }
    return succeed(threads.filter((thread) => asRecord(thread).isResolved === false).length);
}

/**
 * Reads the merge base from a compare response.
 * @param body The body of GET /compare/{base}...{head}.
 * @returns The merge base commit, or a failure when it is missing.
 */
export function parseMergeBase(body: unknown): Result<string> {
    const commitId = asString(asRecord(asRecord(body).merge_base_commit).sha);
    return !isCommitId(commitId) ? fail("invalid-output", "the compare response had no merge base") : succeed(commitId);
}

/**
 * Reads the commit a branch points at.
 * @param body The body of GET /git/ref/heads/{branch}.
 * @returns The commit, or a failure when it is missing.
 */
export function parseBranchHead(body: unknown): Result<string> {
    const commitId = asString(asRecord(asRecord(body).object).sha);
    return !isCommitId(commitId) ? fail("invalid-output", "the branch response had no commit") : succeed(commitId);
}

/**
 * Reads the ID of a check GitHub just created.
 * @param body The body of POST /check-runs.
 * @returns The ID, or a failure when it is missing.
 */
export function parseCreatedCheckId(body: unknown): Result<number> {
    const checkId = asNumber(asRecord(body).id);
    return checkId > 0 ? succeed(checkId) : fail("invalid-output", "the created check had no ID");
}
