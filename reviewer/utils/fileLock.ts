import { mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { fail, type Result, succeed } from "./result.ts";

/** Releases a lock taken with acquireFileLock. */
export type ReleaseLock = () => Promise<void>;

const EXCLUSIVE_CREATE = "wx";

function isProcessAlive(processId: number): boolean {
    try {
        process.kill(processId, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

async function readOwner(lockFile: string): Promise<number | null> {
    try {
        const owner = Number.parseInt(await readFile(lockFile, "utf8"), 10);
        return Number.isInteger(owner) ? owner : null;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
}

async function tryCreate(lockFile: string): Promise<boolean> {
    try {
        const handle = await open(lockFile, EXCLUSIVE_CREATE);
        await handle.writeFile(String(process.pid));
        await handle.close();
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
            return false;
        }
        throw error;
    }
}

/**
 * Takes the one lock that keeps reviewer runs from overlapping. A lock left by a process that has died is taken over.
 * @param lockFile Where the lock lives.
 * @returns A function that releases the lock, or a failure while another live run holds it.
 */
export async function acquireFileLock(lockFile: string): Promise<Result<ReleaseLock>> {
    await mkdir(dirname(lockFile), { recursive: true });
    if (!(await tryCreate(lockFile))) {
        const owner = await readOwner(lockFile);
        if (owner !== null && isProcessAlive(owner)) {
            return fail("unavailable", `another reviewer run (process ${owner}) is in progress`);
        }
        await rm(lockFile, { force: true });
        if (!(await tryCreate(lockFile))) {
            return fail("unavailable", "another reviewer run started at the same moment");
        }
    }
    return succeed(() => rm(lockFile, { force: true }));
}
