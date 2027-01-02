/** What setup records for every later run. Holds no secret: the App key stays in the Keychain. */
export interface ReviewerSettings {
    appId: string;
    claudePath: string;
    gitPath: string;
    nodePath: string;
}

/** What the reviewer remembers between runs. */
export interface ReviewerState {
    /** Failed attempts per head commit, keyed by repo, number and head. Overloads have their own keys beside them. */
    attempts: Record<string, number>;
    /** True while polls start no review, until resume. */
    isPaused: boolean;
    /** When the last round of a poll ended. The key keeps its old name, because a state file without it counts as damaged. */
    lastPollFinishedAt: string | null;
    /** What that round did, which pull requests stay out after an exception, and how many reviews ran at its end. The key keeps its old name too. */
    lastPollSummary: string | null;
    /** While set and in the future, polls start no review: Claude reported a plan limit or an overload. */
    limitedUntil: string | null;
}
