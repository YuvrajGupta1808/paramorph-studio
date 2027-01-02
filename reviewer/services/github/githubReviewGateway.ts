import { STANDARDS_REPOSITORY } from "../../models/paramorphRepositories.ts";
import type { PostedReview } from "../../models/postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { PipelineState } from "../../models/reviewDecision.ts";
import type { FetchSource, ReviewGateway, ReviewToPost } from "../../models/reviewGateway.ts";
import type { ReviewThread } from "../../models/reviewThread.ts";
import { isCommitId } from "../../utils/commitId.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../utils/result.ts";
import { INTEGRATION_BRANCH, RELEASE_BRANCH } from "../review/releaseException.ts";
import type { ApiRequest, GitHubApiClient } from "./githubApiClient.ts";
import {
    derivePipelineState,
    listDraftReviewIds,
    listMergedHeadCommits,
    listSubmittedReviewBodies,
    parseBranchHead,
    parseComment,
    parseLatestCheckRun,
    parseLatestReview,
    parseMergeBase,
    parsePullRequest,
    parsePullRequestFile,
} from "./githubParsers.ts";
import type { InstallationTokens, TokenPermissions } from "./installationTokens.ts";
import { parseTreePaths } from "./parseTreePaths.ts";
import { PAGE_SIZE } from "./readAllPages.ts";
import { readReviewThreads } from "./readReviewThreads.ts";

/** What the App has on a pull request. */
interface AppReviews {
    draftIds: number[];
    /** Its newest review of one commit. */
    latestReview: PostedReview | null;
    /** The text of each submitted review, oldest first. */
    submittedBodies: string[];
}

/** What the gateway is built from. */
export interface GatewayOptions {
    api: GitHubApiClient;
    appId: string;
    repository: RepositoryIdentity;
    tokens: InstallationTokens;
}

// GitHub lists at most 250 commits for a pull request, so a longer list cannot be checked whole.
const COMMIT_LIST_LIMIT = 250;
// The GitHub Actions App's ID is the same on every repo of github.com.
const GITHUB_ACTIONS_APP_ID = 15368;
const GRAPHQL_PATH = "/graphql";
const PIPELINE_CHECK_NAME = "ci / passed";
const RAW_MEDIA_TYPE = "application/vnd.github.raw+json";
// With these the answer itself says that nothing was posted. Any other failure can hide a review that arrived.
const REFUSED_CATEGORIES: readonly ErrorCategory[] = ["not-found", "rejected", "unprocessable"];
const REVIEW_PERMISSIONS: TokenPermissions = { checks: "read", contents: "read", pull_requests: "write" };
const REVIEW_POST_LIMIT = 3;
const STANDARDS_PERMISSIONS: TokenPermissions = { contents: "read" };
const STANDARDS_PREFIX = `/repos/${STANDARDS_REPOSITORY.owner}/${STANDARDS_REPOSITORY.name}`;

function encodePath(path: string): string {
    return path.split("/").map(encodeURIComponent).join("/");
}

/** Talks to GitHub as the reviewer App, with a fresh token limited to one repo. */
export class GitHubReviewGateway implements ReviewGateway {
    readonly repository: RepositoryIdentity;
    #options: GatewayOptions;
    #prefix: string;
    // The request for the list, kept so that reviews at the same time share one. A poll builds a new gateway for each round,
    // so the list is never older than one round and its reviews.
    #standardsPaths: Promise<Result<ReadonlySet<string> | null>> | null = null;

    /** @param options The API client, App ID, repo and token source. */
    constructor(options: GatewayOptions) {
        this.#options = options;
        this.repository = options.repository;
        this.#prefix = `/repos/${options.repository.owner}/${options.repository.name}`;
    }

    async isCommitFromPassedPullRequest(commitId: string): Promise<Result<boolean>> {
        const pulls = await this.#send({ method: "GET", path: `${this.#prefix}/commits/${commitId}/pulls` });
        if (!pulls.isOk) {
            return pulls;
        }
        for (const { commitId: headCommitId, pullRequestNumber } of listMergedHeadCommits(pulls.value, INTEGRATION_BRANCH)) {
            const review = await this.readLatestReview(pullRequestNumber, headCommitId);
            if (!review.isOk) {
                return review;
            }
            if (review.value?.state === "APPROVED") {
                return succeed(true);
            }
        }
        return succeed(false);
    }

    async listChangedFiles(pullRequestNumber: number): Promise<Result<PullRequestFile[]>> {
        const files = await this.#sendAllPages(`${this.#prefix}/pulls/${pullRequestNumber}/files?per_page=${PAGE_SIZE}`);
        return files.isOk ? succeed(files.value.map(parsePullRequestFile)) : files;
    }

    async listComments(pullRequestNumber: number): Promise<Result<PullRequestComment[]>> {
        const comments = await this.#sendAllPages(`${this.#prefix}/issues/${pullRequestNumber}/comments?per_page=${PAGE_SIZE}`);
        return comments.isOk ? succeed(comments.value.map((comment) => parseComment(comment, this.#options.appId))) : comments;
    }

    async listCommitIds(pullRequestNumber: number): Promise<Result<string[] | null>> {
        const commits = await this.#sendAllPages(`${this.#prefix}/pulls/${pullRequestNumber}/commits?per_page=${PAGE_SIZE}`);
        if (!commits.isOk) {
            return commits;
        }
        if (commits.value.length >= COMMIT_LIST_LIMIT) {
            return succeed(null);
        }
        const commitIds = commits.value.map((commit) => String((commit as { sha?: unknown } | null)?.sha ?? ""));
        if (!commitIds.every(isCommitId)) {
            return fail("invalid-output", "a commit in the pull request had no valid ID");
        }
        return succeed(commitIds);
    }

    async listOpenPullRequests(): Promise<Result<PullRequest[]>> {
        const pulls = await this.#sendAllPages(`${this.#prefix}/pulls?state=open&per_page=${PAGE_SIZE}`);
        if (!pulls.isOk) {
            return pulls;
        }
        const parsed: PullRequest[] = [];
        for (const pull of pulls.value) {
            const pullRequest = parsePullRequest(pull);
            if (!pullRequest.isOk) {
                return pullRequest;
            }
            parsed.push(pullRequest.value);
        }
        return succeed(parsed);
    }

    async listReviewBodies(pullRequestNumber: number): Promise<Result<string[]>> {
        // No commit: only the latest review depends on one.
        const reviews = await this.#readAppReviews(pullRequestNumber, "");
        return reviews.isOk ? succeed(reviews.value.submittedBodies) : reviews;
    }

    listReviewThreads(pullRequestNumber: number): Promise<Result<ReviewThread[]>> {
        const sendQuery = (query: string, variables: Record<string, unknown>) => this.#send({ body: { query, variables }, method: "POST", path: GRAPHQL_PATH });
        return readReviewThreads(sendQuery, this.repository, pullRequestNumber);
    }

    async postReview(pullRequestNumber: number, review: ReviewToPost): Promise<Result<void>> {
        const reviewsBefore = await this.#readAppReviews(pullRequestNumber, review.commitId);
        if (!reviewsBefore.isOk) {
            return reviewsBefore;
        }
        const firstDeletion = await this.#deleteDrafts(pullRequestNumber, reviewsBefore.value.draftIds);
        if (!firstDeletion.isOk) {
            return firstDeletion;
        }
        let postResult: Result<void> = fail("unavailable", "no review sent");
        for (let attempt = 1; attempt <= REVIEW_POST_LIMIT; attempt += 1) {
            postResult = await this.#sendReview(pullRequestNumber, review);
            if (postResult.isOk) {
                return postResult;
            }
            const isRefused = REFUSED_CATEGORIES.includes(postResult.error.category);
            // GitHub can still be storing a review whose answer was lost.
            await this.#options.api.waitBeforeRetry(attempt);
            // Also after a refusal: an earlier try whose answer was lost can have arrived late.
            const reviewsAfter = await this.#readAppReviews(pullRequestNumber, review.commitId);
            if (!reviewsAfter.isOk) {
                // Not the refusal, because the caller could then post the findings in another form beside a review that arrived.
                return isRefused ? reviewsAfter : postResult;
            }
            if (reviewsAfter.value.latestReview !== null && reviewsAfter.value.latestReview.id > (reviewsBefore.value.latestReview?.id ?? 0)) {
                return succeed(undefined);
            }
            const draftDeletion = await this.#deleteDrafts(pullRequestNumber, reviewsAfter.value.draftIds);
            if (!draftDeletion.isOk) {
                return draftDeletion;
            }
            const hasDraft = reviewsAfter.value.draftIds.length > 0;
            if (isRefused && !hasDraft) {
                return postResult;
            }
            if (hasDraft) {
                // Beside a draft GitHub refuses every review, so that refusal says nothing about this one.
                postResult = fail(isRefused ? "unavailable" : "unsubmitted", postResult.error.message);
            }
        }
        return postResult;
    }

    async readBranchHead(branch: string): Promise<Result<string>> {
        const reference = await this.#send({ method: "GET", path: `${this.#prefix}/git/ref/heads/${encodePath(branch)}` });
        return reference.isOk ? parseBranchHead(reference.value) : reference;
    }

    async readFetchSource(): Promise<Result<FetchSource>> {
        const token = await this.#options.tokens.obtainToken(this.repository, REVIEW_PERMISSIONS);
        if (!token.isOk) {
            return token;
        }
        const credentials = Buffer.from(`x-access-token:${token.value}`).toString("base64");
        return succeed({
            authorizationHeader: `Authorization: Basic ${credentials}`,
            remoteUrl: `https://github.com/${this.repository.owner}/${this.repository.name}.git`,
        });
    }

    async readLatestReview(pullRequestNumber: number, commitId: string): Promise<Result<PostedReview | null>> {
        const reviews = await this.#readAppReviews(pullRequestNumber, commitId);
        return reviews.isOk ? succeed(reviews.value.latestReview) : reviews;
    }

    async readMergeBase(baseCommitId: string, headCommitId: string): Promise<Result<string>> {
        const comparison = await this.#send({ method: "GET", path: `${this.#prefix}/compare/${baseCommitId}...${headCommitId}?per_page=1` });
        return comparison.isOk ? parseMergeBase(comparison.value) : comparison;
    }

    async readPipelineState(commitId: string): Promise<Result<PipelineState>> {
        const query = `check_name=${encodeURIComponent(PIPELINE_CHECK_NAME)}&app_id=${GITHUB_ACTIONS_APP_ID}&filter=all&per_page=${PAGE_SIZE}`;
        const runs = await this.#send({ method: "GET", path: `${this.#prefix}/commits/${commitId}/check-runs?${query}` });
        return runs.isOk ? succeed(derivePipelineState(parseLatestCheckRun(runs.value))) : runs;
    }

    async readPullRequest(pullRequestNumber: number): Promise<Result<PullRequest>> {
        const pull = await this.#send({ method: "GET", path: `${this.#prefix}/pulls/${pullRequestNumber}` });
        return pull.isOk ? parsePullRequest(pull.value) : pull;
    }

    async readStandardsFile(path: string): Promise<Result<string | null>> {
        const token = await this.#options.tokens.obtainToken(STANDARDS_REPOSITORY, STANDARDS_PERMISSIONS);
        if (!token.isOk) {
            return token;
        }
        const authorization = `Bearer ${token.value}`;
        const paths = await this.#listStandardsPaths(authorization);
        if (!paths.isOk) {
            return paths;
        }
        if (paths.value !== null && !paths.value.has(path)) {
            return succeed(null);
        }
        const response = await this.#options.api.request({
            accept: RAW_MEDIA_TYPE,
            authorization,
            method: "GET",
            path: `${STANDARDS_PREFIX}/contents/${encodePath(path)}?ref=${RELEASE_BRANCH}`,
        });
        if (!response.isOk) {
            return response.error.category === "not-found" ? succeed(null) : response;
        }
        return typeof response.value.body === "string" ? succeed(response.value.body) : succeed(null);
    }

    async #buildAuthorization(): Promise<Result<string>> {
        const token = await this.#options.tokens.obtainToken(this.repository, REVIEW_PERMISSIONS);
        return token.isOk ? succeed(`Bearer ${token.value}`) : token;
    }

    // GitHub allows one draft for each author on a pull request and refuses their next review beside it.
    // It may leave one behind when it cuts off a slow request.
    async #deleteDrafts(pullRequestNumber: number, draftIds: readonly number[]): Promise<Result<void>> {
        for (const draftId of draftIds) {
            const draftDeletion = await this.#send({ method: "DELETE", path: `${this.#prefix}/pulls/${pullRequestNumber}/reviews/${draftId}` });
            // A draft that is not found is gone, for example after a delete whose answer was lost.
            if (!draftDeletion.isOk && draftDeletion.error.category !== "not-found") {
                // Not GitHub's own category: "unprocessable" would tell the caller that the threads were refused.
                return fail("unavailable", draftDeletion.error.message);
            }
        }
        return succeed(undefined);
    }

    // Most changed files have no standard of their name. One list answers that for all of them, in place of a request for each.
    async #listStandardsPaths(authorization: string): Promise<Result<ReadonlySet<string> | null>> {
        const request = this.#standardsPaths ?? this.#requestStandardsPaths(authorization);
        this.#standardsPaths = request;
        const paths = await request;
        // A failed request is not kept, so the next file asks again, unless another review has done so already.
        if (!paths.isOk && this.#standardsPaths === request) {
            this.#standardsPaths = null;
        }
        return paths;
    }

    async #readAppReviews(pullRequestNumber: number, commitId: string): Promise<Result<AppReviews>> {
        const appLogin = await this.#options.tokens.readAppLogin(this.repository);
        if (!appLogin.isOk) {
            return appLogin;
        }
        const reviews = await this.#sendAllPages(`${this.#prefix}/pulls/${pullRequestNumber}/reviews?per_page=${PAGE_SIZE}`);
        if (!reviews.isOk) {
            return reviews;
        }
        return succeed({
            draftIds: listDraftReviewIds(reviews.value, appLogin.value),
            latestReview: parseLatestReview(reviews.value, commitId, appLogin.value),
            submittedBodies: listSubmittedReviewBodies(reviews.value, appLogin.value),
        });
    }

    async #requestStandardsPaths(authorization: string): Promise<Result<ReadonlySet<string> | null>> {
        const tree = await this.#options.api.request({ authorization, method: "GET", path: `${STANDARDS_PREFIX}/git/trees/${RELEASE_BRANCH}?recursive=1` });
        return tree.isOk ? parseTreePaths(tree.value.body) : tree;
    }

    async #send(request: Omit<ApiRequest, "authorization">): Promise<Result<unknown>> {
        const authorization = await this.#buildAuthorization();
        if (!authorization.isOk) {
            return authorization;
        }
        const response = await this.#options.api.request({ ...request, authorization: authorization.value });
        return response.isOk ? succeed(response.value.body) : response;
    }

    async #sendReview(pullRequestNumber: number, review: ReviewToPost): Promise<Result<void>> {
        const body = { body: review.body, comments: review.comments ?? [], commit_id: review.commitId, event: review.event };
        return this.#discard(this.#send({ body, isSentOnce: true, method: "POST", path: `${this.#prefix}/pulls/${pullRequestNumber}/reviews` }));
    }

    async #sendAllPages(path: string): Promise<Result<unknown[]>> {
        const authorization = await this.#buildAuthorization();
        if (!authorization.isOk) {
            return authorization;
        }
        return this.#options.api.requestAllPages({ authorization: authorization.value, method: "GET", path });
    }

    async #discard(response: Promise<Result<unknown>>): Promise<Result<void>> {
        const settled = await response;
        return settled.isOk ? succeed(undefined) : settled;
    }
}

