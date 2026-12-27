import type { ReviewEffort } from "./reviewEffort.ts";

/** What one Claude review cost. */
export interface ClaudeUsage {
    costUsd: number;
    durationMilliseconds: number;
    effort: ReviewEffort;
    inputTokens: number;
    outputTokens: number;
    turnCount: number;
}
