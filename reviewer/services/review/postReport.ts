import type { ReviewEvent } from "../../models/reviewDecision.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Logger } from "../../utils/logger.ts";
import type { Result } from "../../utils/result.ts";
import type { ReviewReport } from "./reviewReport.ts";

/** A report, and where it goes. */
export interface ReportToPost {
    commitId: string;
    event: ReviewEvent;
    pullRequestNumber: number;
    report: ReviewReport;
}

/**
 * Posts the verdict and every thread in one request. When GitHub refuses that request for what is
 * in it, the review is posted once more, with the findings in the main comment. After any other
 * failure, such as a timeout, it is not: the first review may have arrived. The gateway posts each
 * of the two once. Only a try that arrives after the gateway has read the reviews again leaves two.
 * @param toPost The report, its verdict and the commit it is about.
 * @param services GitHub and the logger.
 * @returns A failure when no review was posted, or when that is not known.
 */
export async function postReport({ commitId, event, pullRequestNumber, report }: ReportToPost, { gateway, logger }: { gateway: ReviewGateway; logger: Logger }): Promise<Result<void>> {
    const posted = await gateway.postReview(pullRequestNumber, { body: report.body, comments: report.comments, commitId, event });
    if (posted.isOk || posted.error.category !== "unprocessable" || report.comments.length === 0) {
        return posted;
    }
    logger.error(`GitHub refused the threads, so the findings go in the main comment: ${posted.error.message}`);
    return gateway.postReview(pullRequestNumber, { body: report.fullText, commitId, event });
}
