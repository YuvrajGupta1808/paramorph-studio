import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { isSameChange } from "./isSameChange.ts";
import { formatReviewHeading } from "./reviewHeading.ts";

// The review leaves the error out, because it can name things that do not belong on a public page.
const EXPLANATION = "This review ended without a decision. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.";
const HEADLINE = "the review could not finish";

/**
 * Says on the pull request that the review of its head commit could not finish. It posts nothing
 * when the pull request was closed or got another head commit or target branch meanwhile, and when
 * the commit has a review by the App, which then stays the newest.
 * @param gateway GitHub.
 * @param pullRequest The pull request, with the commit that has no result.
 * @returns True when it posted that. After a failure the next poll tries again.
 */
export async function endUnfinishedReview(gateway: ReviewGateway, pullRequest: PullRequest): Promise<Result<boolean>> {
    const { headCommitId, number } = pullRequest;
    const currentPullRequest = await gateway.readPullRequest(number);
    if (!currentPullRequest.isOk) {
        return currentPullRequest;
    }
    if (!isSameChange(pullRequest, currentPullRequest.value)) {
        return succeed(false);
    }
    const latestReview = await gateway.readLatestReview(number, headCommitId);
    if (!latestReview.isOk) {
        return latestReview;
    }
    if (latestReview.value !== null) {
        return succeed(false);
    }
    const postResult = await gateway.postReview(number, { body: `${formatReviewHeading(HEADLINE)}\n\n${EXPLANATION}`, commitId: headCommitId, event: "COMMENT" });
    return postResult.isOk ? succeed(true) : postResult;
}
