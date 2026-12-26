/** What setup records for every later run. Holds no secret: the App key stays in the Keychain. */
export interface ReviewerSettings {
    appId: string;
    claudePath: string;
    gitPath: string;
    nodePath: string;
}

/** What the reviewer remembers between runs. */
export interface ReviewerState {
    /** Failed attempts per review, keyed by repo, number, head and base. */
    attempts: Record<string, number>;
    lastPollFinishedAt: string | null;
    lastPollSummary: string | null;
    /** While set and in the future, polls wait: Claude reported a plan limit. */
    limitedUntil: string | null;
    paused: boolean;
}
