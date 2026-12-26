const COMMIT_ID_PATTERN = /^[0-9a-f]{40}$/;

/**
 * Says whether a value has the form of a git commit ID, before it goes into a URL or a git command.
 * @param value The value to check.
 * @returns True for exactly 40 lower-case hex characters.
 */
export function isCommitId(value: string): boolean {
    return COMMIT_ID_PATTERN.test(value);
}
