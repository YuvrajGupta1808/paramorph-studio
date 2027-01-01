/**
 * Says whether a parsed JSON value is an object, before its fields are read.
 * @param value The value to check.
 * @returns True for an object, and false for null, a list and every other value.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
