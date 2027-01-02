/** One comment in a review thread. */
export interface ThreadComment {
    /** Empty when the account is gone. */
    author: string;
    body: string;
}

/** A review thread of a pull request. The rulesets block a merge while one is not resolved. */
export interface ReviewThread {
    /** Oldest first. */
    comments: ThreadComment[];
    isResolved: boolean;
}
