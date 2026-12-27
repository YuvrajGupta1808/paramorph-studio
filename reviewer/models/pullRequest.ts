/** One pull request, as the reviewer needs it. */
export interface PullRequest {
    author: string;
    /** GitHub's merge method when auto-merge is on, such as "squash"; null when it is off. */
    autoMergeMethod: string | null;
    baseBranch: string;
    baseRepository: string;
    body: string;
    headBranch: string;
    headCommitId: string;
    /** owner/name of the repo the branch lives in. Empty when a fork was deleted. */
    headRepository: string;
    isDraft: boolean;
    isOpen: boolean;
    number: number;
    title: string;
    url: string;
}

/** A pull request together with the commit its target branch pointed at when it was read. */
export interface PullRequestSnapshot {
    baseCommitId: string;
    pullRequest: PullRequest;
}

/** One comment in a pull request's conversation. */
export interface PullRequestComment {
    author: string;
    body: string;
    isFromReviewer: boolean;
}

/** One file in a pull request, as GitHub counts it. */
export interface PullRequestFile {
    additions: number;
    deletions: number;
    /** The hunks of the diff. Null when GitHub gives none: a binary or very large file, or a rename without edits. */
    patch: string | null;
    path: string;
    status: string;
}
