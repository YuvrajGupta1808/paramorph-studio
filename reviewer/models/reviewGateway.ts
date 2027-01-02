import type { Result } from "../utils/result.ts";
import type { PostedReview } from "./postedReview.ts";
import type { PullRequest, PullRequestComment, PullRequestFile } from "./pullRequest.ts";
import type { RepositoryIdentity } from "./repositoryIdentity.ts";
import type { PipelineState, ReviewEvent } from "./reviewDecision.ts";
import type { ReviewThread } from "./reviewThread.ts";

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

/** Where git fetches a repo from, and the header that signs it in. */
export interface FetchSource {
    authorizationHeader: string | null;
    remoteUrl: string;
}

/**
 * Everything the reviewer asks of GitHub for one repo. The real one signs in as the App
 * with a token limited to that repo; tests pass a fake. Each method fails when GitHub cannot
 * be reached or refuses the request. An answer that cannot be read is a failure too, except in
 * isCommitFromPassedPullRequest (false), readPipelineState (pending) and readStandardsFile (null).
 * The list of the standards' files, which readStandardsFile reads first, fails as the others do.
 * A list that is read page by page and has more than 3,000 entries is a failure. In a shorter one,
 * a changed file or a comment, in the conversation or in a thread, that cannot be read is given with
 * empty fields, and such a review is skipped.
 */
export interface ReviewGateway {
    /** True when a merged pull request into the integration branch brought this commit, and the reviewer approved its last head commit. */
    isCommitFromPassedPullRequest(commitId: string): Promise<Result<boolean>>;
    /** Every file that a pull request changes, with its status, its counts of lines and its patch, which is null when GitHub gives none. GitHub ends the list after 3,000 files. */
    listChangedFiles(pullRequestNumber: number): Promise<Result<PullRequestFile[]>>;
    /** Every comment in the pull request's conversation, oldest first. Those in review threads are not among them. */
    listComments(pullRequestNumber: number): Promise<Result<PullRequestComment[]>>;
    /** Every commit of a pull request, or null when GitHub cannot list them all. */
    listCommitIds(pullRequestNumber: number): Promise<Result<string[] | null>>;
    /** Every open pull request of the repo, drafts and those from forks too. */
    listOpenPullRequests(): Promise<Result<PullRequest[]>>;
    /** The text of every review the App posted on a pull request, whatever its commit, dismissed ones too, oldest first. */
    listReviewBodies(pullRequestNumber: number): Promise<Result<string[]>>;
    /** Every review thread with every comment in it, resolved ones too. */
    listReviewThreads(pullRequestNumber: number): Promise<Result<ReviewThread[]>>;
    /**
     * Posts one review. When GitHub's answer is lost, it waits, reads the reviews and posts again only when the first is not
     * there. A first one that arrives still later leaves two. It deletes the App's own drafts on the pull request before each
     * try, because GitHub refuses a review beside one, and fails when it cannot. The category "unprocessable" says that
     * GitHub refused what is in the review, and "unsubmitted" that the last try left only a draft, which is deleted.
     * Nothing was posted in either case.
     */
    postReview(pullRequestNumber: number, review: ReviewToPost): Promise<Result<void>>;
    /** The commit at the tip of a branch. A missing branch is a failure. */
    readBranchHead(branch: string): Promise<Result<string>>;
    /** Where git fetches this repo from, signed in with a token for this repo only. A failure when the App cannot reach the repo. */
    readFetchSource(): Promise<Result<FetchSource>>;
    /** The App's newest review of a commit, or null when there is none or it was dismissed. */
    readLatestReview(pullRequestNumber: number, commitId: string): Promise<Result<PostedReview | null>>;
    /** The commit where the head commit left the target branch. */
    readMergeBase(baseCommitId: string, headCommitId: string): Promise<Result<string>>;
    /** The state of the newest "ci / passed" from GitHub Actions on a commit. It is pending when there is none yet, and when it was cancelled or is stale. */
    readPipelineState(commitId: string): Promise<Result<PipelineState>>;
    /** A pull request as it is now, open or not. */
    readPullRequest(pullRequestNumber: number): Promise<Result<PullRequest>>;
    /**
     * A file from paramorph-studio's main branch, or null when it is not there. The list of its files is read
     * once for each gateway, so a file that is added to main later counts as not there. When GitHub cuts that
     * list short, each file is asked for.
     */
    readStandardsFile(path: string): Promise<Result<string | null>>;
    readonly repository: RepositoryIdentity;
}
