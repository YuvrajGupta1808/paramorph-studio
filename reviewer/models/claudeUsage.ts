/** What one Claude review cost. */
export interface ClaudeUsage {
    costUsd: number;
    durationMilliseconds: number;
    inputTokens: number;
    outputTokens: number;
    turnCount: number;
}
