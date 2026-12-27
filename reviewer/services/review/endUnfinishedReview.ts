import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { formatReviewHeading, readReviewHeadline } from "./reviewHeading.ts";

// The error stays in the log, because it can name things that do not belong on a public page.
const EXPLANATION = "Nothing was decided about this commit. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.";
// Written the way readReviewHeadline returns it, or every poll would post this review again.
const HEADLINE = "the review could not finish";

/**
 * Says on the pull request that the review of its head commit could not finish. A commit whose
 * newest review says so already gets no second one.
 * @param gateway GitHub.
 * @param pullRequest The pull request, with the commit that has no result.
 * @returns Success once the pull request says so. After a failure the next poll tries again.
 */
export async function endUnfinishedReview(gateway: ReviewGateway, { headCommitId, number }: PullRequest): Promise<Result<void>> {
    const latest = await gateway.readLatestReview(number, headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    if (latest.value !== null && readReviewHeadline(latest.value.body) === HEADLINE) {
        return succeed(undefined);
    }
    return gateway.postReview(number, { body: `${formatReviewHeading(HEADLINE)}\n\n${EXPLANATION}`, commitId: headCommitId, event: "COMMENT" });
}
