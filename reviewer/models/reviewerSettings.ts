/** What setup records for every later run. Holds no secret: the App key stays in the Keychain. */
export interface ReviewerSettings {
    appId: string;
    claudePath: string;
    gitPath: string;
    nodePath: string;
}

/** What the reviewer remembers between runs. */
export interface ReviewerState {
    /** Failed attempts per review, keyed by repo, number, head and base. Overloads have their own keys, by repo, number and head. */
    attempts: Record<string, number>;
    /** When the last round of a poll ended. */
    lastPollFinishedAt: string | null;
    /** What that round did, and how many reviews ran at its end. */
    lastPollSummary: string | null;
    /** While set and in the future, polls start no review: Claude reported a plan limit or an overload. */
    limitedUntil: string | null;
    paused: boolean;
}
