/**
 * Why an expected failure happened. The category decides how a caller reacts. A held lock is left to
 * its run (waitForFileLock tries again first). Once a review started, a plan limit and an overload
 * keep polls from starting reviews for a while, and every other failure counts as a failed attempt,
 * which polls repeat until the third one. A failure before that, or in a dry run, is not counted.
 * A review that GitHub cannot process, or keeps as a draft and never submits, is first posted once
 * more without its threads. A sealed machine whose seal does not hold is never used.
 */
export type ErrorCategory =
    | "held"
    | "invalid-input"
    | "invalid-output"
    | "not-found"
    | "overloaded"
    | "plan-limit"
    | "rejected"
    | "timeout"
    | "unavailable"
    | "unprocessable"
    | "unsealed"
    | "unsubmitted";

/** An expected failure. The message is safe to log and to print: it never holds a secret. */
export interface ReviewerError {
    category: ErrorCategory;
    message: string;
}

/** A failed result. */
export interface Failure {
    error: ReviewerError;
    isOk: false;
}

/** A successful result. */
export interface Success<Value> {
    isOk: true;
    value: Value;
}

/** The outcome of an operation that can fail in an expected way. */
export type Result<Value> = Failure | Success<Value>;

/**
 * Wraps a value as a successful result.
 * @param value The value the operation produced.
 * @returns A successful result holding the value.
 */
export function succeed<Value>(value: Value): Success<Value> {
    return { isOk: true, value };
}

/**
 * Builds a failed result.
 * @param category Why it failed.
 * @param message What failed, without secrets.
 * @returns A failed result.
 */
export function fail(category: ErrorCategory, message: string): Failure {
    return { error: { category, message }, isOk: false };
}
