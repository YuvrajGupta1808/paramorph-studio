import type { Result } from "../../utils/result.ts";

/**
 * Remembers failed attempts, overloads and waits for Claude between runs. The state store is the real
 * one; tests pass a fake. Each change fails, and changes nothing, when the state cannot be used.
 */
export interface ReviewLedger {
    /** Keeps polls from starting reviews until this time, after Claude reported a plan limit or an overload. A later time that is already set stays. */
    backOffUntil(until: Date): Promise<Result<void>>;
    /** Forgets one count of failed attempts or overloads, once a review that reached a verdict is posted. An accept clears none. */
    clearFailures(failureKey: string): Promise<Result<void>>;
    /** Gives one count of failed attempts or overloads, zero when there is none. */
    readFailureCount(failureKey: string): Promise<Result<number>>;
    /** Adds one to a count of failed attempts or overloads and returns the new count. The keys come from failureKeys.ts. */
    recordFailure(failureKey: string): Promise<Result<number>>;
}
