import type { PullRequest, PullRequestComment, PullRequestFile } from "../../models/pullRequest.ts";
import { STANDARDS_REPOSITORY } from "../../models/paramorphRepositories.ts";
import type { PostedReview } from "../../models/postedReview.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { PipelineState } from "../../models/reviewDecision.ts";
import type { CheckConclusion, CheckOutput, ReviewerCheck } from "../../models/reviewerCheck.ts";
import type {
    CheckToCreate,
    FetchSource,
    FinishedCheckToCreate,
    ReviewGateway,
    ReviewToPost,
} from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { isCommitId } from "../../utils/commitId.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../utils/result.ts";
import type { ApiRequest, GitHubApiClient } from "./githubApiClient.ts";
import {
    mergedHeadCommits,
    parseBranchHead,
    parseComment,
    parseCreatedCheckId,
    parseLatestCheckRun,
    parseLatestReview,
    parseMergeBase,
    parseOpenThreadCount,
    parsePullRequest,
    parsePullRequestFile,
    pipelineStateOf,
} from "./githubParsers.ts";
import type { InstallationTokens, TokenPermissions } from "./installationTokens.ts";

/** What the gateway is built from. */
export interface GatewayOptions {
    api: GitHubApiClient;
    appId: string;
    clock: Clock;
    repository: RepositoryIdentity;
    tokens: InstallationTokens;
}

// The GitHub Actions App's ID is the same on every repo of github.com.
const GITHUB_ACTIONS_APP_ID = 15368;
// GitHub lists at most 250 commits for a pull request, so a longer list cannot be checked whole.
const COMMIT_LIST_LIMIT = 250;
const GRAPHQL_PATH = "/graphql";
// The first 100 threads are counted; a pull request with more open threads than that is held either way.
const OPEN_THREADS_QUERY =
    "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100) { nodes { isResolved } } } } }";
const INTEGRATION_BRANCH = "develop";
const PAGE_SIZE = 100;
const PIPELINE_CHECK_NAME = "ci / passed";
const RAW_MEDIA_TYPE = "application/vnd.github.raw+json";
// With these the answer itself says that nothing was posted. Any other failure can hide a review that arrived.
const REFUSED_CATEGORIES: readonly ErrorCategory[] = ["not-found", "rejected", "unprocessable"];
const REVIEW_PERMISSIONS: TokenPermissions = { checks: "write", contents: "read", pull_requests: "write" };
const REVIEW_POST_LIMIT = 3;
const REVIEWER_CHECK_NAME = "Paramorph Code Reviewer";
const STANDARDS_BRANCH = "main";
const STANDARDS_PERMISSIONS: TokenPermissions = { contents: "read" };

function encodePath(path: string): string {
    return path.split("/").map(encodeURIComponent).join("/");
}

/** Talks to GitHub as the reviewer App, with a fresh token limited to one repo. */
export class GitHubReviewGateway implements ReviewGateway {
    readonly repository: RepositoryIdentity;
    #options: GatewayOptions;
    #prefix: string;

    /** @param options The API client, App ID, clock, repo and token source. */
    constructor(options: GatewayOptions) {
        this.#options = options;
        this.repository = options.repository;
        this.#prefix = `/repos/${options.repository.owner}/${options.repository.name}`;
    }

    async countOpenThreads(pullRequestNumber: number): Promise<Result<number>> {
        const variables = { name: this.repository.name, number: pullRequestNumber, owner: this.repository.owner };
        const response = await this.#send({ body: { query: OPEN_THREADS_QUERY, variables }, method: "POST", path: GRAPHQL_PATH });
        return response.isOk ? parseOpenThreadCount(response.value) : response;
    }

    async completeCheck(checkId: number, conclusion: CheckConclusion, output: CheckOutput, detailsUrl: string): Promise<Result<void>> {
        const body = {
            completed_at: this.#options.clock.now().toISOString(),
            conclusion,
            details_url: detailsUrl,
            output,
            status: "completed",
        };
        return this.#discard(this.#send({ body, method: "PATCH", path: `${this.#prefix}/check-runs/${checkId}` }));
    }

    async createCheck(check: CheckToCreate): Promise<Result<number>> {
        const body = {
            external_id: check.externalId,
            head_sha: check.commitId,
            name: REVIEWER_CHECK_NAME,
            output: check.output,
            started_at: this.#options.clock.now().toISOString(),
            status: "in_progress",
        };
        const response = await this.#send({ body, method: "POST", path: `${this.#prefix}/check-runs` });
        return response.isOk ? parseCreatedCheckId(response.value) : response;
    }

    async createFinishedCheck(check: FinishedCheckToCreate): Promise<Result<number>> {
        const now = this.#options.clock.now().toISOString();
        const body = {
            completed_at: now,
            conclusion: check.conclusion,
            details_url: check.detailsUrl,
            external_id: check.externalId,
            head_sha: check.commitId,
            name: REVIEWER_CHECK_NAME,
            output: check.output,
            started_at: now,
            status: "completed",
        };
        const response = await this.#send({ body, method: "POST", path: `${this.#prefix}/check-runs` });
        return response.isOk ? parseCreatedCheckId(response.value) : response;
    }

    async isCommitFromPassedPullRequest(commitId: string): Promise<Result<boolean>> {
        const pulls = await this.#send({ method: "GET", path: `${this.#prefix}/commits/${commitId}/pulls` });
        if (!pulls.isOk) {
            return pulls;
        }
        for (const { commitId: headCommitId, pullRequestNumber } of mergedHeadCommits(pulls.value, INTEGRATION_BRANCH)) {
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
        const comments = await this.#send({ method: "GET", path: `${this.#prefix}/issues/${pullRequestNumber}/comments?per_page=${PAGE_SIZE}` });
        if (!comments.isOk) {
            return comments;
        }
        const list = Array.isArray(comments.value) ? comments.value : [];
        return succeed(list.map((comment) => parseComment(comment, this.#options.appId)));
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

    async postReview(pullRequestNumber: number, review: ReviewToPost): Promise<Result<void>> {
        const before = await this.readLatestReview(pullRequestNumber, review.commitId);
        if (!before.isOk) {
            return before;
        }
        let posted: Result<void> = fail("unavailable", "no review sent");
        for (let attempt = 1; attempt <= REVIEW_POST_LIMIT; attempt += 1) {
            posted = await this.#sendReview(pullRequestNumber, review);
            if (posted.isOk) {
                return posted;
            }
            const isRefused = REFUSED_CATEGORIES.includes(posted.error.category);
            // GitHub can still be storing a review whose answer was lost.
            await this.#options.api.waitBeforeRetry(attempt);
            // Also after a refusal: an earlier try whose answer was lost can have arrived late.
            const after = await this.readLatestReview(pullRequestNumber, review.commitId);
            if (!after.isOk) {
                // Not the refusal, because the caller could then post the findings in another form beside a review that arrived.
                return isRefused ? after : posted;
            }
            if (after.value !== null && after.value.id > (before.value?.id ?? 0)) {
                return succeed(undefined);
            }
            if (isRefused) {
                return posted;
            }
        }
        return posted;
    }

    async readBranchHead(branch: string): Promise<Result<string>> {
        const reference = await this.#send({ method: "GET", path: `${this.#prefix}/git/ref/heads/${encodePath(branch)}` });
        return reference.isOk ? parseBranchHead(reference.value) : reference;
    }

    async readFetchSource(): Promise<Result<FetchSource>> {
        const token = await this.#options.tokens.tokenFor(this.repository, REVIEW_PERMISSIONS);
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
        const appLogin = await this.#options.tokens.readAppLogin(this.repository);
        if (!appLogin.isOk) {
            return appLogin;
        }
        const reviews = await this.#sendAllPages(`${this.#prefix}/pulls/${pullRequestNumber}/reviews?per_page=${PAGE_SIZE}`);
        return reviews.isOk ? succeed(parseLatestReview(reviews.value, commitId, appLogin.value)) : reviews;
    }

    async readLatestReviewerCheck(commitId: string): Promise<Result<ReviewerCheck | null>> {
        // Without a name: the App creates no other check, and those from before the rename have its old name.
        return this.#readLatestCheck(commitId, `app_id=${this.#options.appId}`);
    }

    async readMergeBase(baseCommitId: string, headCommitId: string): Promise<Result<string>> {
        const comparison = await this.#send({ method: "GET", path: `${this.#prefix}/compare/${baseCommitId}...${headCommitId}?per_page=1` });
        return comparison.isOk ? parseMergeBase(comparison.value) : comparison;
    }

    async readPipelineState(commitId: string): Promise<Result<PipelineState>> {
        const check = await this.#readLatestCheck(commitId, `app_id=${GITHUB_ACTIONS_APP_ID}&check_name=${encodeURIComponent(PIPELINE_CHECK_NAME)}`);
        return check.isOk ? succeed(pipelineStateOf(check.value)) : check;
    }

    async readPullRequest(pullRequestNumber: number): Promise<Result<PullRequest>> {
        const pull = await this.#send({ method: "GET", path: `${this.#prefix}/pulls/${pullRequestNumber}` });
        return pull.isOk ? parsePullRequest(pull.value) : pull;
    }

    async readStandardsFile(path: string): Promise<Result<string | null>> {
        const token = await this.#options.tokens.tokenFor(STANDARDS_REPOSITORY, STANDARDS_PERMISSIONS);
        if (!token.isOk) {
            return token;
        }
        const response = await this.#options.api.request({
            accept: RAW_MEDIA_TYPE,
            authorization: `Bearer ${token.value}`,
            method: "GET",
            path: `/repos/${STANDARDS_REPOSITORY.owner}/${STANDARDS_REPOSITORY.name}/contents/${encodePath(path)}?ref=${STANDARDS_BRANCH}`,
        });
        if (!response.isOk) {
            return response.error.category === "not-found" ? succeed(null) : response;
        }
        return typeof response.value.body === "string" ? succeed(response.value.body) : succeed(null);
    }

    async updateCheck(checkId: number, output: CheckOutput): Promise<Result<void>> {
        return this.#discard(this.#send({ body: { output, status: "in_progress" }, method: "PATCH", path: `${this.#prefix}/check-runs/${checkId}` }));
    }

    async #readLatestCheck(commitId: string, filter: string): Promise<Result<ReviewerCheck | null>> {
        const query = `${filter}&filter=all&per_page=${PAGE_SIZE}`;
        const runs = await this.#send({ method: "GET", path: `${this.#prefix}/commits/${commitId}/check-runs?${query}` });
        return runs.isOk ? succeed(parseLatestCheckRun(runs.value)) : runs;
    }

    async #authorization(): Promise<Result<string>> {
        const token = await this.#options.tokens.tokenFor(this.repository, REVIEW_PERMISSIONS);
        return token.isOk ? succeed(`Bearer ${token.value}`) : token;
    }

    async #send(request: Omit<ApiRequest, "authorization">): Promise<Result<unknown>> {
        const authorization = await this.#authorization();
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
        const authorization = await this.#authorization();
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

