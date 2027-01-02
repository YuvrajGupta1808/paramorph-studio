import type { ReviewModel } from "./reviewModels.ts";

/** What one Claude review cost. */
export interface ClaudeUsage {
    costUsd: number;
    durationMilliseconds: number;
    inputTokens: number;
    model: ReviewModel;
    outputTokens: number;
    turnCount: number;
}
