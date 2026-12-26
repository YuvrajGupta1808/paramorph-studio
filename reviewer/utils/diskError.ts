import { fail, type Result } from "./result.ts";

/**
 * Reads the system code of an error, such as ENOSPC for a full disk.
 * @param error What was thrown.
 * @returns The code, or undefined for an error that did not come from the system.
 */
export function errorCodeOf(error: unknown): string | undefined {
    return (error as NodeJS.ErrnoException).code;
}

/**
 * Turns a disk error into a failed result. An error without a system code is a bug and is thrown on.
 * @param work Uses the disk.
 * @param subject What cannot be used then, for the message.
 * @returns The work's result, or "unavailable" when the disk refused it.
 */
export async function failOnDiskError<Value>(work: () => Promise<Result<Value>>, subject: string): Promise<Result<Value>> {
    try {
        return await work();
    } catch (error) {
        const code = errorCodeOf(error);
        if (code === undefined) {
            throw error;
        }
        return fail("unavailable", `${subject} cannot be used (${code})`);
    }
}
