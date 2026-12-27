/**
 * Why an expected failure happened. The category decides how a caller reacts:
 * a plan limit waits, a held lock is left to its run (waitForFileLock tries again first), a timeout
 * and an unavailable service retry, a review that GitHub cannot process is posted once more without
 * its threads, the rest stop.
 */
export type ErrorCategory =
    | "held"
    | "invalid-input"
    | "invalid-output"
    | "not-found"
    | "plan-limit"
    | "rejected"
    | "timeout"
    | "unavailable"
    | "unprocessable";

/** An expected failure. The message is safe to log and to show on a check: it never holds a secret. */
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
