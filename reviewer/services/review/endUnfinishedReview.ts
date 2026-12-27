import type { PostedReview } from "../../models/postedReview.ts";
import type { PullRequest } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { CLOSED_TITLE } from "./needsReview.ts";
import { formatReviewHeading, readReviewHeadline } from "./reviewHeading.ts";

const CHECK_TITLE = "The review could not finish";
// The review leaves the error out. The check shows it, with secrets masked.
const EXPLANATION = "This review ended without a decision. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.";
// Written the way readReviewHeadline returns it, or every poll would post this review again.
const HEADLINE = "the review could not finish";

// An approval stays the newest review: one review for each commit is enough, and a release counts the newest.
function needsNoMoreReview({ body, state }: PostedReview): boolean {
    return state === "APPROVED" || readReviewHeadline(body) === HEADLINE;
}

async function postOnce(gateway: ReviewGateway, { headCommitId, number }: PullRequest): Promise<Result<void>> {
    const latest = await gateway.readLatestReview(number, headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    if (latest.value !== null && needsNoMoreReview(latest.value)) {
        return succeed(undefined);
    }
    return gateway.postReview(number, { body: `${formatReviewHeading(HEADLINE)}\n\n${EXPLANATION}`, commitId: headCommitId, event: "COMMENT" });
}

/**
 * Fails the check of a pull request that was closed during its review. Its title lets a later run review it once it is open again.
 * @param gateway GitHub.
 * @param checkId The check to fail.
 * @param pullRequestUrl Where the check's link goes.
 * @returns A failure when the check could not be completed.
 */
export function failClosedCheck(gateway: ReviewGateway, checkId: number, pullRequestUrl: string): Promise<Result<void>> {
    return gateway.completeCheck(checkId, "failure", { summary: "No review was posted.", title: CLOSED_TITLE }, pullRequestUrl);
}

/**
 * Says on the pull request that the review of its head commit could not finish, then fails the
 * check. Only the check fails when the pull request was closed meanwhile, and when the commit's
 * newest review is an approval or says so already.
 * @param gateway GitHub.
 * @param pullRequest The pull request, with the commit that has no result.
 * @param checkId The check to fail.
 * @param checkSummary What the check says about the failed attempts.
 * @returns Success once all of it is done. A failure leaves the check in progress, so the next poll tries again.
 */
export async function endUnfinishedReview(gateway: ReviewGateway, pullRequest: PullRequest, checkId: number, checkSummary: string): Promise<Result<void>> {
    const current = await gateway.readPullRequest(pullRequest.number);
    if (!current.isOk) {
        return current;
    }
    if (!current.value.isOpen) {
        return failClosedCheck(gateway, checkId, pullRequest.url);
    }
    const posted = await postOnce(gateway, pullRequest);
    return posted.isOk ? gateway.completeCheck(checkId, "failure", { summary: checkSummary, title: CHECK_TITLE }, pullRequest.url) : posted;
}
