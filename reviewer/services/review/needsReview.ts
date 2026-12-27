import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";

/**
 * Says whether a pull request's head commit has no review by the App yet. One is enough, whatever
 * it says and wherever the target branch moves. A dismissed one counts as none.
 * @param pullRequest The pull request.
 * @param gateway GitHub.
 * @returns True to review it, or a failure when the reviews cannot be read.
 */
export async function needsReview({ headCommitId, number }: PullRequest, gateway: ReviewGateway): Promise<Result<boolean>> {
    const latestReview = await gateway.readLatestReview(number, headCommitId);
    return latestReview.isOk ? succeed(latestReview.value === null) : latestReview;
}
