import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { formatReviewHeading, readReviewHeadline } from "./reviewHeading.ts";

const CHECK_TITLE = "The review could not finish";
// The error stays in the log, because it can name things that do not belong on a public page.
const EXPLANATION = "Nothing was decided about this commit. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.";
// Written the way readReviewHeadline returns it, or every poll would post this review again.
const HEADLINE = "the review could not finish";

async function postOnce(gateway: ReviewGateway, { headCommitId, number }: PullRequest): Promise<Result<void>> {
    const latest = await gateway.readLatestReview(number, headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    if (latest.value !== null && readReviewHeadline(latest.value.body) === HEADLINE) {
        return succeed(undefined);
    }
    return gateway.postReview(number, { body: `${formatReviewHeading(HEADLINE)}\n\n${EXPLANATION}`, commitId: headCommitId, event: "COMMENT" });
}

/**
 * Says on the pull request that the review of its head commit could not finish, then fails the
 * check. A commit whose newest review says so already gets no second one.
 * @param gateway GitHub.
 * @param pullRequest The pull request, with the commit that has no result.
 * @param checkId The check to fail.
 * @param checkSummary What the check says about the failed attempts.
 * @returns Success once both are done. A failure leaves the check in progress, so the next poll tries again.
 */
export async function endUnfinishedReview(gateway: ReviewGateway, pullRequest: PullRequest, checkId: number, checkSummary: string): Promise<Result<void>> {
    const posted = await postOnce(gateway, pullRequest);
    return posted.isOk ? gateway.completeCheck(checkId, "failure", { summary: checkSummary, title: CHECK_TITLE }, pullRequest.url) : posted;
}
