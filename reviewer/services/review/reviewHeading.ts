const HEADING_PREFIX = "## Paramorph Code Reviewer: ";
const NO_HEADLINE = "a review without a headline";
// Open pull requests still have reviews from before the rename.
const OLD_HEADING_PREFIX = "## Claude reviewer: ";

/**
 * Writes the first line of a review.
 * @param headline What the review says, in a few words. Its first letter becomes a small one, because it follows a colon.
 * @returns The heading, in Markdown.
 */
export function formatReviewHeading(headline: string): string {
    return `${HEADING_PREFIX}${headline.charAt(0).toLowerCase()}${headline.slice(1)}`;
}

/**
 * Reads the headline back out of a posted review, also when the review has the reviewer's old name.
 * @param body The review's text, as GitHub returns it.
 * @returns The headline, or a text that says there is none.
 */
export function readReviewHeadline(body: string): string {
    const firstLine = body.split(/\r?\n/, 1)[0] ?? "";
    const prefix = [HEADING_PREFIX, OLD_HEADING_PREFIX].find((candidate) => firstLine.startsWith(candidate));
    return prefix === undefined ? NO_HEADLINE : firstLine.slice(prefix.length);
}
