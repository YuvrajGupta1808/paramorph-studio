import type { PullRequest } from "../../models/pullRequest.ts";

/**
 * Says whether a result reached for a pull request still applies to it. A target branch that only
 * moved is the same change, because the pull request's own code did not change.
 * @param reviewed The pull request as the review used it.
 * @param current The pull request as read just before posting.
 * @returns True when the head commit and the target branch are unchanged and the pull request is still open.
 */
export function isSameChange(reviewed: PullRequest, current: PullRequest): boolean {
    return current.isOpen && current.headCommitId === reviewed.headCommitId && current.baseBranch === reviewed.baseBranch;
}
