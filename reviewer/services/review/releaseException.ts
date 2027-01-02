import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";

// Both names stand in this file because it is protected, so a change to them waits for the owner.
/** The branch that finished work is merged into. */
export const INTEGRATION_BRANCH = "develop";
/** The branch that holds released code. */
export const RELEASE_BRANCH = "main";

/**
 * Says whether a pull request is the weekly develop-to-main merge of work that already passed:
 * every commit in it came from a merged pull request whose last commit the reviewer approved.
 * @param pullRequest The pull request.
 * @param gateway GitHub, for the commits and their pull requests.
 * @returns True only when every commit can be traced. Any gap means a normal review.
 */
export async function isReleaseOfPassedWork(pullRequest: PullRequest, gateway: ReviewGateway): Promise<Result<boolean>> {
    const isRelease =
        pullRequest.baseBranch === RELEASE_BRANCH &&
        pullRequest.headBranch === INTEGRATION_BRANCH &&
        pullRequest.headRepository === pullRequest.baseRepository;
    if (!isRelease) {
        return succeed(false);
    }
    const commitIds = await gateway.listCommitIds(pullRequest.number);
    if (!commitIds.isOk) {
        return commitIds;
    }
    if (commitIds.value === null || commitIds.value.length === 0) {
        return succeed(false);
    }
    for (const commitId of commitIds.value) {
        const passed = await gateway.isCommitFromPassedPullRequest(commitId);
        if (!passed.isOk || !passed.value) {
            return passed;
        }
    }
    return succeed(true);
}
