import type { PostedReview, PostedReviewState } from "../../models/postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "../../models/pullRequest.ts";
import type { PipelineState } from "../../models/reviewDecision.ts";
import type { ThreadComment } from "../../models/reviewThread.ts";
import { isCommitId } from "../../utils/commitId.ts";
import { isRecord } from "../../utils/isRecord.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { Page } from "./readAllPages.ts";

// GitHub's JSON is untrusted input: every field is read through these guards.
type JsonRecord = Record<string, unknown>;

/** One run of a check, as GitHub reports it. */
export interface CheckRun {
    conclusion: string | null;
    id: number;
    isCompleted: boolean;
}

const BOT_TYPE = "Bot";
const COMPLETED_STATUS = "completed";
const DRAFT_REVIEW_STATE = "PENDING";
// A cancelled or stale "ci / passed" is waiting for a newer run, not a failed one.
const PIPELINE_WAITING_CONCLUSIONS: readonly string[] = ["cancelled", "stale"];
const POSTED_REVIEW_STATES: readonly PostedReviewState[] = ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"];
const SUCCESS_CONCLUSION = "success";

function readRecord(value: unknown): JsonRecord {
    return isRecord(value) ? value : {};
}

function readText(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function readNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Reads a pull request from GitHub's JSON.
 * @param value One element of GET /pulls, or GET /pulls/{number}.
 * @returns The pull request, or a failure when a field the reviewer relies on is missing.
 */
export function parsePullRequest(value: unknown): Result<PullRequest> {
    const json = readRecord(value);
    const base = readRecord(json.base);
    const head = readRecord(json.head);
    const pullRequest: PullRequest = {
        author: readText(readRecord(json.user).login),
        baseBranch: readText(base.ref),
        baseRepository: readText(readRecord(base.repo).full_name),
        body: readText(json.body),
        headBranch: readText(head.ref),
        headCommitId: readText(head.sha),
        headRepository: readText(readRecord(head.repo).full_name),
        isDraft: json.draft === true,
        isOpen: json.state === "open",
        number: readNumber(json.number),
        title: readText(json.title),
        url: readText(json.html_url),
    };
    if (pullRequest.number <= 0 || !isCommitId(pullRequest.headCommitId) || pullRequest.baseBranch === "") {
        return fail("invalid-output", "a pull request from GitHub had no number, head commit or base branch");
    }
    return succeed(pullRequest);
}

function parseCheckRun(value: unknown): CheckRun {
    const json = readRecord(value);
    return {
        conclusion: typeof json.conclusion === "string" ? json.conclusion : null,
        id: readNumber(json.id),
        isCompleted: json.status === COMPLETED_STATUS,
    };
}

/**
 * Picks the newest check run from a list. GitHub gives a re-run a higher ID.
 * @param body The body of GET /commits/{ref}/check-runs.
 * @returns The newest run, or null when there is none.
 */
export function parseLatestCheckRun(body: unknown): CheckRun | null {
    const runs = readRecord(body).check_runs;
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
export function derivePipelineState(check: CheckRun | null): PipelineState {
    if (check === null || !check.isCompleted) {
        return "pending";
    }
    if (check.conclusion === SUCCESS_CONCLUSION) {
        return "passed";
    }
    return PIPELINE_WAITING_CONCLUSIONS.includes(check.conclusion ?? "") ? "pending" : "failed";
}

// A person's account never counts, whatever its login.
function listAppReviews(reviews: readonly unknown[], appLogin: string): JsonRecord[] {
    return reviews.map(readRecord).filter((review) => {
        const user = readRecord(review.user);
        return user.type === BOT_TYPE && user.login === appLogin;
    });
}

/**
 * Lists the reviews that the App has written but not submitted. Only the App itself sees them.
 * @param reviews Every element of GET /pulls/{number}/reviews.
 * @param appLogin The App's login.
 * @returns The ID of each draft, whatever its commit.
 */
export function listDraftReviewIds(reviews: readonly unknown[], appLogin: string): number[] {
    return listAppReviews(reviews, appLogin)
        .filter((review) => review.state === DRAFT_REVIEW_STATE)
        .map((review) => readNumber(review.id));
}

/**
 * Lists the texts of the reviews that the App has submitted, dismissed ones too: a dismissal does not change what was read.
 * @param reviews Every element of GET /pulls/{number}/reviews. GitHub lists them oldest first.
 * @param appLogin The App's login.
 * @returns The text of each, whatever its commit, in GitHub's order.
 */
export function listSubmittedReviewBodies(reviews: readonly unknown[], appLogin: string): string[] {
    return listAppReviews(reviews, appLogin)
        .filter((review) => review.state !== DRAFT_REVIEW_STATE)
        .map((review) => readText(review.body));
}

/**
 * Picks the App's newest review of one commit. It alone decides: when it was dismissed, an older
 * one does not count either. A draft is no review yet, so it hides none.
 * @param reviews Every element of GET /pulls/{number}/reviews. GitHub lists them oldest first.
 * @param commitId The commit the review has to be about.
 * @param appLogin The App's login.
 * @returns The review, or null when there is none or the newest was dismissed.
 */
export function parseLatestReview(reviews: readonly unknown[], commitId: string, appLogin: string): PostedReview | null {
    const latestReview = listAppReviews(reviews, appLogin).findLast((review) => review.commit_id === commitId && review.state !== DRAFT_REVIEW_STATE);
    const state = POSTED_REVIEW_STATES.find((known) => known === latestReview?.state);
    return state === undefined ? null : { body: readText(latestReview?.body), id: readNumber(latestReview?.id), state };
}

/**
 * Reads one conversation comment.
 * @param value One element of GET /issues/{number}/comments.
 * @param appId The reviewer App's ID, to mark its own comments.
 * @returns The comment.
 */
export function parseComment(value: unknown, appId: string): PullRequestComment {
    const json = readRecord(value);
    return {
        author: readText(readRecord(json.user).login),
        body: readText(json.body),
        isFromReviewer: String(readNumber(readRecord(json.performed_via_github_app).id)) === appId,
    };
}

/**
 * Reads one changed file as GitHub counts it.
 * @param value One element of GET /pulls/{number}/files.
 * @returns The file.
 */
export function parsePullRequestFile(value: unknown): PullRequestFile {
    const json = readRecord(value);
    return {
        additions: readNumber(json.additions),
        deletions: readNumber(json.deletions),
        patch: typeof json.patch === "string" ? json.patch : null,
        path: readText(json.filename),
        status: readText(json.status),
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
export function listMergedHeadCommits(body: unknown, baseBranch: string): MergedHeadCommit[] {
    if (!Array.isArray(body)) {
        return [];
    }
    return body
        .map(readRecord)
        .filter((pull) => typeof pull.merged_at === "string" && readRecord(pull.base).ref === baseBranch)
        .map((pull) => ({ commitId: readText(readRecord(pull.head).sha), pullRequestNumber: readNumber(pull.number) }))
        .filter(({ commitId, pullRequestNumber }) => isCommitId(commitId) && pullRequestNumber > 0);
}

/** A review thread as a page of threads lists it, with the first page of its comments. */
export interface ListedThread {
    firstComments: Page<ThreadComment>;
    id: string;
    isResolved: boolean;
}

function readGraphqlData(body: unknown): Result<JsonRecord> {
    const { data, errors } = readRecord(body);
    if (Array.isArray(errors) && errors.length > 0) {
        return fail("rejected", "GitHub's GraphQL API refused the review-thread query");
    }
    return succeed(readRecord(data));
}

// A page that names no way to the next one is a failure, never the end of the list.
function parseGraphqlPage(value: unknown, listName: string): Result<Page<JsonRecord>> {
    const { nodes, pageInfo } = readRecord(value);
    const { endCursor, hasNextPage } = readRecord(pageInfo);
    const cursor = readText(endCursor);
    if (!Array.isArray(nodes) || typeof hasNextPage !== "boolean" || (hasNextPage && cursor === "")) {
        return fail("invalid-output", `the review-thread answer had no full page of ${listName}`);
    }
    return succeed({ elements: nodes.map(readRecord), nextPage: hasNextPage ? cursor : null });
}

function parseCommentsOf(thread: JsonRecord): Result<Page<ThreadComment>> {
    const page = parseGraphqlPage(thread.comments, "comments");
    if (!page.isOk) {
        return page;
    }
    const { elements, nextPage } = page.value;
    return succeed({ elements: elements.map(({ author, body }) => ({ author: readText(readRecord(author).login), body: readText(body) })), nextPage });
}

/**
 * Reads one page of a pull request's review threads from a GraphQL answer.
 * @param body The body of the answer. Each thread holds its first page of comments.
 * @returns The page, or a failure when GraphQL reported an error or a list in the answer is not whole.
 */
export function parseThreadPage(body: unknown): Result<Page<ListedThread>> {
    const data = readGraphqlData(body);
    if (!data.isOk) {
        return data;
    }
    const page = parseGraphqlPage(readRecord(readRecord(data.value.repository).pullRequest).reviewThreads, "threads");
    if (!page.isOk) {
        return page;
    }
    const threads: ListedThread[] = [];
    for (const thread of page.value.elements) {
        const firstComments = parseCommentsOf(thread);
        if (!firstComments.isOk) {
            return firstComments;
        }
        threads.push({ firstComments: firstComments.value, id: readText(thread.id), isResolved: thread.isResolved === true });
    }
    return succeed({ elements: threads, nextPage: page.value.nextPage });
}

/**
 * Reads a later page of one review thread's comments from a GraphQL answer.
 * @param body The body of the answer. Its node is the thread.
 * @returns The page, or a failure when GraphQL reported an error or the answer holds no full page.
 */
export function parseThreadCommentPage(body: unknown): Result<Page<ThreadComment>> {
    const data = readGraphqlData(body);
    return data.isOk ? parseCommentsOf(readRecord(data.value.node)) : data;
}

/**
 * Reads the merge base from a compare response.
 * @param body The body of GET /compare/{base}...{head}.
 * @returns The merge base commit, or a failure when it is missing.
 */
export function parseMergeBase(body: unknown): Result<string> {
    const commitId = readText(readRecord(readRecord(body).merge_base_commit).sha);
    return !isCommitId(commitId) ? fail("invalid-output", "the compare response had no merge base") : succeed(commitId);
}

/**
 * Reads the commit a branch points at.
 * @param body The body of GET /git/ref/heads/{branch}.
 * @returns The commit, or a failure when it is missing.
 */
export function parseBranchHead(body: unknown): Result<string> {
    const commitId = readText(readRecord(readRecord(body).object).sha);
    return !isCommitId(commitId) ? fail("invalid-output", "the branch response had no commit") : succeed(commitId);
}
