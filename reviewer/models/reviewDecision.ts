/** The kinds of review the reviewer posts. */
export type ReviewEvent = "APPROVE" | "COMMENT" | "REQUEST_CHANGES";

/** The result plain code reached for one head commit. */
export interface ReviewDecision {
    /** What the review says when its findings do not explain the result. Empty when they do. */
    reasons: string[];
    reviewEvent: ReviewEvent;
}

/** The state of "ci / passed" on one commit. */
export type PipelineState = "failed" | "passed" | "pending";
