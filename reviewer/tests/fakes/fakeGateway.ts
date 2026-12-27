import type { PostedReview, PostedReviewState } from "../../models/postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { PipelineState } from "../../models/reviewDecision.ts";
import type { CheckConclusion, CheckOutput, ReviewerCheck } from "../../models/reviewerCheck.ts";
import type { CheckToCreate, FetchSource, FinishedCheckToCreate, ReviewGateway, ReviewToPost } from "../../models/reviewGateway.ts";
import { fail, type Result, type ReviewerError, succeed } from "../../utils/result.ts";
import { aRepository } from "./builders.ts";

/** A check as the fake keeps it. */
export interface FakeCheck {
    commitId: string;
    conclusion: string | null;
    detailsUrl: string | null;
    externalId: string;
    id: number;
    output: CheckOutput;
    status: "completed" | "in_progress";
}

const ALLOWED_CONCLUSIONS: readonly string[] = ["action_required", "failure", "success"];
// GitHub gives a review a state that is named differently from the event that posted it.
const STATE_BY_EVENT: Record<ReviewToPost["event"], PostedReviewState> = { APPROVE: "APPROVED", COMMENT: "COMMENTED", REQUEST_CHANGES: "CHANGES_REQUESTED" };

/** An in-memory GitHub for one repo. It refuses neutral and skipped results outright. */
export class FakeGateway implements ReviewGateway {
    readonly repository: RepositoryIdentity;
    branchHeads = new Map<string, string>();
    changedFiles = new Map<number, PullRequestFile[]>();
    checks: FakeCheck[] = [];
    commentsByPullRequest = new Map<number, PullRequestComment[]>();
    commitIdsByPullRequest = new Map<number, string[] | null>();
    failures = new Map<string, ReviewerError>();
    fetchSource: FetchSource = { authorizationHeader: null, remoteUrl: "https://github.invalid/fake.git" };
    mergeBase = "e".repeat(40);
    /** Called before each readPullRequest, so a test can move the head mid-review. */
    onReadPullRequest: (readCount: number) => void = () => undefined;
    openThreads = new Map<number, number>();
    passedCommits = new Set<string>();
    pipelineStates = new Map<string, PipelineState>();
    postedReviews: { pullRequestNumber: number; review: ReviewToPost & Record<string, unknown> }[] = [];
    pullRequests = new Map<number, PullRequest>();
    readPullRequestCount = 0;
    standardsFiles = new Map<string, string>();

    constructor(repository: RepositoryIdentity = aRepository()) {
        this.repository = repository;
    }

    async countOpenThreads(pullRequestNumber: number): Promise<Result<number>> {
        return this.#outcome("countOpenThreads", this.openThreads.get(pullRequestNumber) ?? 0);
    }

    async completeCheck(checkId: number, conclusion: CheckConclusion, output: CheckOutput, detailsUrl: string): Promise<Result<void>> {
        this.#refuseNonPassingConclusion(conclusion);
        const check = this.#check(checkId);
        Object.assign(check, { conclusion, detailsUrl, output, status: "completed" });
        return this.#outcome("completeCheck", undefined);
    }

    async createCheck(check: CheckToCreate): Promise<Result<number>> {
        const failure = this.failures.get("createCheck");
        if (failure !== undefined) {
            return { error: failure, isOk: false };
        }
        const id = this.checks.length + 1;
        this.checks.push({ commitId: check.commitId, conclusion: null, detailsUrl: null, externalId: check.externalId, id, output: check.output, status: "in_progress" });
        return succeed(id);
    }

    async createFinishedCheck(check: FinishedCheckToCreate): Promise<Result<number>> {
        this.#refuseNonPassingConclusion(check.conclusion);
        const failure = this.failures.get("createFinishedCheck");
        if (failure !== undefined) {
            return { error: failure, isOk: false };
        }
        const id = this.checks.length + 1;
        this.checks.push({ commitId: check.commitId, conclusion: check.conclusion, detailsUrl: check.detailsUrl, externalId: check.externalId, id, output: check.output, status: "completed" });
        return succeed(id);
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
        const latest = this.postedReviews[index];
        const review = latest === undefined ? null : { body: latest.review.body, id: index + 1, state: STATE_BY_EVENT[latest.review.event] };
        return this.#outcome("readLatestReview", review);
    }

    async readLatestReviewerCheck(commitId: string): Promise<Result<ReviewerCheck | null>> {
        const latest = this.checks.filter((check) => check.commitId === commitId).at(-1);
        if (latest === undefined) {
            return this.#outcome("readLatestReviewerCheck", null);
        }
        const check = { conclusion: latest.conclusion, externalId: latest.externalId, id: latest.id, isCompleted: latest.status === "completed", title: latest.output.title };
        return this.#outcome("readLatestReviewerCheck", check);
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

    async updateCheck(checkId: number, output: CheckOutput): Promise<Result<void>> {
        const failure = this.failures.get("updateCheck");
        if (failure !== undefined) {
            return { error: failure, isOk: false };
        }
        this.#check(checkId).output = output;
        return succeed(undefined);
    }

    /** @returns The newest check on a commit, as the fake stores it. */
    latestCheckOn(commitId: string): FakeCheck | undefined {
        return this.checks.filter((check) => check.commitId === commitId).at(-1);
    }

    #check(checkId: number): FakeCheck {
        const check = this.checks.find((candidate) => candidate.id === checkId);
        if (check === undefined) {
            throw new Error(`no check ${checkId}`);
        }
        return check;
    }

    #outcome<Value>(method: string, value: Value): Result<Value> {
        const failure = this.failures.get(method);
        return failure === undefined ? succeed(value) : { error: failure, isOk: false };
    }

    #refuseNonPassingConclusion(conclusion: string): void {
        if (!ALLOWED_CONCLUSIONS.includes(conclusion)) {
            throw new Error(`the reviewer used the forbidden conclusion ${conclusion}`);
        }
    }
}
