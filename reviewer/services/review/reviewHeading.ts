const HEADING_PREFIX = "## Paramorph Code Reviewer: ";
const NO_HEADLINE = "a review without a headline";

/**
 * Writes the first line of a review.
 * @param headline What the review says, in a few words.
 * @returns The heading, in Markdown.
 */
export function formatReviewHeading(headline: string): string {
    return `${HEADING_PREFIX}${headline}`;
}

/**
 * Reads the headline back out of a posted review.
 * @param body The review's text, as GitHub returns it.
 * @returns The headline, or a text that says there is none.
 */
export function readReviewHeadline(body: string): string {
    const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
    return firstLine.startsWith(HEADING_PREFIX) ? firstLine.slice(HEADING_PREFIX.length) : NO_HEADLINE;
}
