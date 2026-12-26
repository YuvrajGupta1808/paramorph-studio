import type { PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";

/**
 * Reads a pull request and the commit its target branch points at now.
 * @param gateway GitHub.
 * @param pullRequestNumber The pull request.
 * @returns The snapshot, or the first failure.
 */
export async function readSnapshot(gateway: ReviewGateway, pullRequestNumber: number): Promise<Result<PullRequestSnapshot>> {
    const pullRequest = await gateway.readPullRequest(pullRequestNumber);
    if (!pullRequest.isOk) {
        return pullRequest;
    }
    const baseCommitId = await gateway.readBranchHead(pullRequest.value.baseBranch);
    if (!baseCommitId.isOk) {
        return baseCommitId;
    }
    return succeed({ baseCommitId: baseCommitId.value, pullRequest: pullRequest.value });
}

/**
 * Says whether a result reached for one snapshot still applies to another.
 * @param reviewed The snapshot the review used.
 * @param current The snapshot read just before posting.
 * @returns True when the head commit, the target branch and its tip are unchanged and the pull request is still open.
 */
export function isSameSnapshot(reviewed: PullRequestSnapshot, current: PullRequestSnapshot): boolean {
    return (
        current.pullRequest.isOpen &&
        current.pullRequest.headCommitId === reviewed.pullRequest.headCommitId &&
        current.pullRequest.baseBranch === reviewed.pullRequest.baseBranch &&
        current.baseCommitId === reviewed.baseCommitId
    );
}
