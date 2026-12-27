import type { ReviewEvent } from "../../models/reviewDecision.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Logger } from "../../utils/logger.ts";
import type { ErrorCategory, Result } from "../../utils/result.ts";
import type { ReviewReport } from "./reviewReport.ts";

/** A report, and where it goes. */
export interface ReportToPost {
    commitId: string;
    event: ReviewEvent;
    pullRequestNumber: number;
    report: ReviewReport;
}

// After these nothing was posted, and the review can still go through without its threads.
const LOST_THREADS_CATEGORIES: readonly ErrorCategory[] = ["unprocessable", "unsubmitted"];

/**
 * Posts the verdict and every thread in one request. When GitHub refuses that request for what is
 * in it, or keeps it as a draft and never submits it, the review is posted once more, with the
 * findings in the main comment. After any other failure, such as a timeout without a draft, it is
 * not: the first review may have arrived. The gateway posts each of the two once. Only a try that
 * arrives after the gateway has read the reviews again leaves two.
 * @param toPost The report, its verdict and the commit it is about.
 * @param services GitHub and the logger.
 * @returns A failure when no review was posted, or when that is not known.
 */
export async function postReport({ commitId, event, pullRequestNumber, report }: ReportToPost, { gateway, logger }: { gateway: ReviewGateway; logger: Logger }): Promise<Result<void>> {
    const postResult = await gateway.postReview(pullRequestNumber, { body: report.body, comments: report.comments, commitId, event });
    if (postResult.isOk || !LOST_THREADS_CATEGORIES.includes(postResult.error.category) || report.comments.length === 0) {
        return postResult;
    }
    logger.error(`GitHub did not take the threads, so the findings go in the main comment: ${postResult.error.message}`);
    return gateway.postReview(pullRequestNumber, { body: report.fullText, commitId, event });
}
