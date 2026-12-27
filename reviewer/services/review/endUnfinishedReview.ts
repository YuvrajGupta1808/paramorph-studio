import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { isSameChange } from "./isSameChange.ts";
import { formatReviewHeading, readReviewHeadline } from "./reviewHeading.ts";

// The review leaves the error out, because it can name things that do not belong on a public page.
const EXPLANATION = "This review ended without a decision. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.";
// Written the way readReviewHeadline returns it, or every poll would post this review again.
const HEADLINE = "the review could not finish";

/**
 * Says on the pull request that the review of its head commit could not finish. It posts nothing
 * when the pull request was closed or got another head commit or target branch meanwhile, and when
 * the commit's newest review is an approval, which has to stay the newest, or says so already.
 * @param gateway GitHub.
 * @param pullRequest The pull request, with the commit that has no result.
 * @returns True when the pull request now says so. After a failure the next poll tries again.
 */
export async function endUnfinishedReview(gateway: ReviewGateway, pullRequest: PullRequest): Promise<Result<boolean>> {
    const { headCommitId, number } = pullRequest;
    const current = await gateway.readPullRequest(number);
    if (!current.isOk) {
        return current;
    }
    if (!isSameChange(pullRequest, current.value)) {
        return succeed(false);
    }
    const latest = await gateway.readLatestReview(number, headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    if (latest.value?.state === "APPROVED") {
        return succeed(false);
    }
    if (latest.value !== null && readReviewHeadline(latest.value.body) === HEADLINE) {
        return succeed(true);
    }
    const posted = await gateway.postReview(number, { body: `${formatReviewHeading(HEADLINE)}\n\n${EXPLANATION}`, commitId: headCommitId, event: "COMMENT" });
    return posted.isOk ? succeed(true) : posted;
}
