import type { ReviewModel } from "../../models/reviewModels.ts";

// The last line of a review that Claude did. It is written and read here only, because a later review reads from it
// which model the first one ran on. Reviews from before the choice of a model name none.
const CLOSING_LINE_PATTERN = /\nReviewed locally by Claude(?: \([^\n]*, for (?<purpose>large or important|small) changes\))?\.$/;

/**
 * Writes the line that ends a review that Claude did.
 * @param model The model it ran on.
 * @returns The line.
 */
export function writeClosingLine({ id, isForSmallChanges }: ReviewModel): string {
    return `Reviewed locally by Claude (${id}, for ${isForSmallChanges ? "small" : "large or important"} changes).`;
}

/**
 * Says whether the first review that Claude did ran on the model for large and important changes. A review that
 * names no model counts as one, because every review ran on that model then.
 * @param reviewBodies The text of each of the App's reviews of a pull request, the oldest first.
 * @returns False also when Claude has not reviewed it yet.
 */
export function wasFirstReviewOnLargeModel(reviewBodies: readonly string[]): boolean {
    // Only the end of a text counts, so that no finding that quotes the line can choose the model.
    const firstMatch = reviewBodies.map((body) => CLOSING_LINE_PATTERN.exec(body)).find((match) => match !== null);
    return firstMatch !== undefined && firstMatch.groups?.purpose !== "small";
}
