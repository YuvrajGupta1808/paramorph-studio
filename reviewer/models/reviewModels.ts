/**
 * Which Claude model reviews a change. Change a model or the size limit here. The rules that use them are in
 * services/review/chooseModel.ts.
 */
export const REVIEW_MODEL_SETTINGS = {
    // From this many changed lines on, additions and deletions together, a change is large. The owner suggested the
    // size. 15 of the first 64 merged pull requests were this large, with a moved file counted twice.
    largeChangeLines: 500,
    // Also reviews a small change that is important.
    largeChangeModel: "claude-opus-5-6",
    smallChangeModel: "claude-sonnet-5-6",
} as const;

/** The model a review runs on. */
export interface ReviewModel {
    id: string;
    /** False for the model of large and important changes. */
    isForSmallChanges: boolean;
}
