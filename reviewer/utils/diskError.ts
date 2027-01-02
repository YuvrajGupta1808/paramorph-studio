import { fail, type Result } from "./result.ts";

/**
 * Reads the system code of an error, such as ENOSPC for a full disk.
 * @param error What was thrown.
 * @returns The code, or undefined for anything that did not come from a system call.
 */
export function readErrorCode(error: unknown): string | undefined {
    if (!(error instanceof Error)) {
        return undefined;
    }
    const { code, syscall } = error as NodeJS.ErrnoException;
    // Node's own argument errors have a code as well, but only a system error names its call.
    return syscall === undefined ? undefined : code;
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
        const code = readErrorCode(error);
        if (code === undefined) {
            throw error;
        }
        return fail("unavailable", `${subject} cannot be used (${code})`);
    }
}
