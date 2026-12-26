/**
 * Remembers failed attempts and plan-limit waits between runs. The state store is the real
 * one; tests pass a fake.
 */
export interface ReviewLedger {
    /** Stops polls until this time, after Claude reported a plan limit. */
    backOffUntil(until: Date): Promise<void>;
    clearAttempts(reviewKey: string): Promise<void>;
    /** Counts one more failed attempt and returns the new count. */
    recordAttempt(reviewKey: string): Promise<number>;
}
