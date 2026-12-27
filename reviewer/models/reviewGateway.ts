import type { Result } from "../utils/result.ts";
import type { PostedReview } from "./postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "./pullRequest.ts";
import type { RepositoryIdentity } from "./repositoryIdentity.ts";
import type { PipelineState, ReviewEvent } from "./reviewDecision.ts";
import type { CheckConclusion, CheckOutput, ReviewerCheck } from "./reviewerCheck.ts";

/** A line of the diff that a comment can stand on. */
export interface CommentPlace {
    line: number;
    path: string;
    /** As GitHub names it: LEFT is the old file, RIGHT the new one. */
    side: "LEFT" | "RIGHT";
}

/** A comment on one line. It opens a thread, and a merge waits until that is resolved. */
export interface ReviewComment extends CommentPlace {
    body: string;
}

/** A review to post. */
export interface ReviewToPost {
    body: string;
    /** Left out when the review opens no thread. */
    comments?: readonly ReviewComment[];
    commitId: string;
    event: ReviewEvent;
}

/** A check to create on a head commit. */
export interface CheckToCreate {
    commitId: string;
    externalId: string;
    output: CheckOutput;
}

/** A check to create already finished, as accept does. */
export interface FinishedCheckToCreate extends CheckToCreate {
    conclusion: CheckConclusion;
    detailsUrl: string;
}

/** Where git fetches a repo from, and the header that signs it in. */
export interface FetchSource {
    authorizationHeader: string | null;
    remoteUrl: string;
}

/**
 * Everything the reviewer asks of GitHub for one repo. The real one signs in as the App
 * with a token limited to that repo; tests pass a fake.
 */
export interface ReviewGateway {
    /** Counts the review threads that are still open. A merge waits while any is open. */
    countOpenThreads(pullRequestNumber: number): Promise<Result<number>>;
    completeCheck(checkId: number, conclusion: CheckConclusion, output: CheckOutput, detailsUrl: string): Promise<Result<void>>;
    createCheck(check: CheckToCreate): Promise<Result<number>>;
    createFinishedCheck(check: FinishedCheckToCreate): Promise<Result<number>>;
    /** True when a merged pull request into the integration branch brought this commit, and the reviewer approved its last head commit. */
    isCommitFromPassedPullRequest(commitId: string): Promise<Result<boolean>>;
    listChangedFiles(pullRequestNumber: number): Promise<Result<PullRequestFile[]>>;
    listComments(pullRequestNumber: number): Promise<Result<PullRequestComment[]>>;
    /** Every commit of a pull request, or null when GitHub cannot list them all. */
    listCommitIds(pullRequestNumber: number): Promise<Result<string[] | null>>;
    listOpenPullRequests(): Promise<Result<PullRequest[]>>;
    /**
     * Posts one review. When GitHub's answer is lost, it waits, reads the reviews and posts again only when the first is not
     * there. A first one that arrives still later leaves two.
     */
    postReview(pullRequestNumber: number, review: ReviewToPost): Promise<Result<void>>;
    readBranchHead(branch: string): Promise<Result<string>>;
    readFetchSource(): Promise<Result<FetchSource>>;
    /** The App's newest review of a commit, or null when there is none or it was dismissed. */
    readLatestReview(pullRequestNumber: number, commitId: string): Promise<Result<PostedReview | null>>;
    readLatestReviewerCheck(commitId: string): Promise<Result<ReviewerCheck | null>>;
    readMergeBase(baseCommitId: string, headCommitId: string): Promise<Result<string>>;
    readPipelineState(commitId: string): Promise<Result<PipelineState>>;
    readPullRequest(pullRequestNumber: number): Promise<Result<PullRequest>>;
    /** A file from paramorph-studio's main branch, or null when it is not there. */
    readStandardsFile(path: string): Promise<Result<string | null>>;
    readonly repository: RepositoryIdentity;
    updateCheck(checkId: number, output: CheckOutput): Promise<Result<void>>;
}
