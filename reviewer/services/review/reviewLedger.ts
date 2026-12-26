import type { Result } from "../../utils/result.ts";

/**
 * Remembers failed attempts and waits for Claude between runs. The state store is the real
 * one; tests pass a fake. Each change fails, and changes nothing, when the state cannot be used.
 */
export interface ReviewLedger {
    /** Stops polls until this time, after Claude reported a plan limit or an overload. A later time that is already set stays. */
    backOffUntil(until: Date): Promise<Result<void>>;
    /** Forgets the failed attempts at one review, once it is posted. */
    clearAttempts(reviewKey: string): Promise<Result<void>>;
    /** Gives the number of failed attempts at one review. */
    readAttemptCount(reviewKey: string): Promise<Result<number>>;
    /** Counts one more failed attempt and returns the new count. */
    recordAttempt(reviewKey: string): Promise<Result<number>>;
}
