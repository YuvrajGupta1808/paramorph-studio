import type { PostedReview, PostedReviewState } from "../../models/postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { PipelineState } from "../../models/reviewDecision.ts";
import type { FetchSource, ReviewGateway, ReviewToPost } from "../../models/reviewGateway.ts";
import type { ReviewThread } from "../../models/reviewThread.ts";
import { fail, type Result, type ReviewerError, succeed } from "../../utils/result.ts";
import { aRepository } from "./builders.ts";

// GitHub gives a review a state that is named differently from the event that posted it.
const STATE_BY_EVENT: Record<ReviewToPost["event"], PostedReviewState> = { APPROVE: "APPROVED", COMMENT: "COMMENTED", REQUEST_CHANGES: "CHANGES_REQUESTED" };

/** An in-memory GitHub for one repo. It has no way to write a check. */
export class FakeGateway implements ReviewGateway {
    readonly repository: RepositoryIdentity;
    branchHeads = new Map<string, string>();
    changedFiles = new Map<number, PullRequestFile[]>();
    commentsByPullRequest = new Map<number, PullRequestComment[]>();
    commitIdsByPullRequest = new Map<number, string[] | null>();
    failures = new Map<string, ReviewerError>();
    fetchSource: FetchSource = { authorizationHeader: null, remoteUrl: "https://github.invalid/fake.git" };
    mergeBase = "e".repeat(40);
    /** Called before each readPullRequest, so a test can move the head mid-review. */
    onReadPullRequest: (readCount: number) => void = () => undefined;
    passedCommits = new Set<string>();
    pipelineStates = new Map<string, PipelineState>();
    postedReviews: { pullRequestNumber: number; review: ReviewToPost & Record<string, unknown> }[] = [];
    pullRequests = new Map<number, PullRequest>();
    readPullRequestCount = 0;
    standardsFiles = new Map<string, string>();
    threadsByPullRequest = new Map<number, ReviewThread[]>();

    constructor(repository: RepositoryIdentity = aRepository()) {
        this.repository = repository;
    }

    async isCommitFromPassedPullRequest(commitId: string): Promise<Result<boolean>> {
        return this.#outcome("isCommitFromPassedPullRequest", this.passedCommits.has(commitId));
    }

    async listChangedFiles(pullRequestNumber: number): Promise<Result<PullRequestFile[]>> {
        return this.#outcome("listChangedFiles", this.changedFiles.get(pullRequestNumber) ?? []);
    }

    async listComments(pullRequestNumber: number): Promise<Result<PullRequestComment[]>> {
        return this.#outcome("listComments", this.commentsByPullRequest.get(pullRequestNumber) ?? []);
    }

    async listCommitIds(pullRequestNumber: number): Promise<Result<string[] | null>> {
        return succeed(this.commitIdsByPullRequest.get(pullRequestNumber) ?? []);
    }

    async listOpenPullRequests(): Promise<Result<PullRequest[]>> {
        return this.#outcome("listOpenPullRequests", [...this.pullRequests.values()].filter((pull) => pull.isOpen));
    }

    async listReviewBodies(pullRequestNumber: number): Promise<Result<string[]>> {
        const posted = this.postedReviews.filter((review) => review.pullRequestNumber === pullRequestNumber);
        return this.#outcome("listReviewBodies", posted.map((review) => review.review.body));
    }

    async listReviewThreads(pullRequestNumber: number): Promise<Result<ReviewThread[]>> {
        return this.#outcome("listReviewThreads", this.threadsByPullRequest.get(pullRequestNumber) ?? []);
    }

    async postReview(pullRequestNumber: number, review: ReviewToPost): Promise<Result<void>> {
        const failure = this.failures.get("postReview");
        if (failure !== undefined) {
            return { error: failure, isOk: false };
        }
        this.postedReviews.push({ pullRequestNumber, review: { ...review } });
        return succeed(undefined);
    }

    async readBranchHead(branch: string): Promise<Result<string>> {
        const head = this.branchHeads.get(branch);
        return head === undefined ? fail("not-found", `no branch ${branch}`) : succeed(head);
    }

    async readFetchSource(): Promise<Result<FetchSource>> {
        return this.#outcome("readFetchSource", this.fetchSource);
    }

    async readLatestReview(pullRequestNumber: number, commitId: string): Promise<Result<PostedReview | null>> {
        const index = this.postedReviews.findLastIndex((posted) => posted.pullRequestNumber === pullRequestNumber && posted.review.commitId === commitId);
        const latestReview = this.postedReviews[index];
        const review = latestReview === undefined ? null : { body: latestReview.review.body, id: index + 1, state: STATE_BY_EVENT[latestReview.review.event] };
        return this.#outcome("readLatestReview", review);
    }

    async readMergeBase(_baseCommitId: string, _headCommitId: string): Promise<Result<string>> {
        return succeed(this.mergeBase);
    }

    async readPipelineState(commitId: string): Promise<Result<PipelineState>> {
        return this.#outcome("readPipelineState", this.pipelineStates.get(commitId) ?? "pending");
    }

    async readPullRequest(pullRequestNumber: number): Promise<Result<PullRequest>> {
        this.readPullRequestCount += 1;
        this.onReadPullRequest(this.readPullRequestCount);
        const pullRequest = this.pullRequests.get(pullRequestNumber);
        return pullRequest === undefined ? fail("not-found", "no such pull request") : succeed({ ...pullRequest });
    }

    async readStandardsFile(path: string): Promise<Result<string | null>> {
        return succeed(this.standardsFiles.get(path) ?? null);
    }

    #outcome<Value>(method: string, value: Value): Result<Value> {
        const failure = this.failures.get(method);
        return failure === undefined ? succeed(value) : { error: failure, isOk: false };
    }
}
