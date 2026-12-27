/** The states of a posted review that say something. GitHub's other states, such as a dismissed review, count as no review. */
export type PostedReviewState = "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";

/** A review that the reviewer App posted, as GitHub reports it. */
export interface PostedReview {
    body: string;
    /** A later review of the same pull request has a higher one. */
    id: number;
    state: PostedReviewState;
}
