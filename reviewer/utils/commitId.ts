const COMMIT_ID_PATTERN = /^[0-9a-f]{40}$/;
const SHORT_LENGTH = 7;

/**
 * Says whether a value has the form of a git commit ID, before it goes into a URL or a git
 * command, or stays unmasked in a posted review.
 * @param value The value to check.
 * @returns True for exactly 40 lower-case hex characters.
 */
export function isCommitId(value: string): boolean {
    return COMMIT_ID_PATTERN.test(value);
}

/**
 * Shortens a commit ID for people to read.
 * @param commitId The full ID.
 * @returns Its first 7 characters, the way git and GitHub show a commit.
 */
export function shortenCommitId(commitId: string): string {
    return commitId.slice(0, SHORT_LENGTH);
}
