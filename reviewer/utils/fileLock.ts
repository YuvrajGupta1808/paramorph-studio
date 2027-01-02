import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { failOnDiskError, readErrorCode } from "./diskError.ts";
import type { Logger } from "./logger.ts";
import { fail, type Result, type ReviewerError, succeed } from "./result.ts";
import { MILLISECONDS_PER_SECOND } from "./timeUnits.ts";

/** Releases a lock taken with acquireFileLock. It never fails: the work under the lock is done by then. */
export type ReleaseLock = () => Promise<void>;

/** Takes the lock at a path, or fails the way acquireFileLock does. */
export type FileLocker = (lockFile: string) => Promise<Result<ReleaseLock>>;

/** Waits. Passed in so a test does not have to. */
export type Sleep = (milliseconds: number) => Promise<unknown>;

interface LockHolder {
    isGone: boolean;
    modifiedMilliseconds: number;
    /** Null while the ID cannot be read. Such a lock counts as held. */
    processId: number | null;
}

const LOCK_FILE_SUBJECT = "its lock file";
const RETRY_DELAY_MILLISECONDS = 50;
// With the delay above, a wait of 10 seconds.
const RETRY_LIMIT = 200;
// The uptime comes in whole seconds on macOS, so the last start is known only to about a second.
const START_TOLERANCE_MILLISECONDS = 2000;
const TAKEOVER_SUFFIX = ".takeover";

function isProcessAlive(processId: number): boolean {
    try {
        process.kill(processId, 0);
        return true;
    } catch (error) {
        return readErrorCode(error) === "EPERM";
    }
}

async function readHolder(lockFile: string, lastStartMilliseconds: number): Promise<LockHolder | null> {
    try {
        const owner = Number.parseInt(await readFile(lockFile, "utf8"), 10);
        const modifiedMilliseconds = (await stat(lockFile)).mtimeMs;
        const processId = owner > 0 ? owner : null;
        const isOwnerDead = processId !== null && !isProcessAlive(processId);
        // After a restart another process can have the ID in an old lock, so the lock's age counts too.
        const isFromBeforeLastStart = modifiedMilliseconds < lastStartMilliseconds - START_TOLERANCE_MILLISECONDS;
        return { isGone: isOwnerDead || isFromBeforeLastStart, modifiedMilliseconds, processId };
    } catch (error) {
        if (readErrorCode(error) === "ENOENT") {
            return null;
        }
        throw error;
    }
}

// The lock appears under its name with the process ID already in it, so no run ever reads half a lock.
async function tryCreate(lockFile: string): Promise<boolean> {
    const draftFile = `${lockFile}.${randomUUID()}`;
    try {
        await writeFile(draftFile, String(process.pid));
        await link(draftFile, lockFile);
        return true;
    } catch (error) {
        if (readErrorCode(error) === "EEXIST") {
            return false;
        }
        throw error;
    } finally {
        await rm(draftFile, { force: true });
    }
}

async function deleteIfUnchanged(lockFile: string, expected: LockHolder | null, lastStartMilliseconds: number): Promise<void> {
    const holder = await readHolder(lockFile, lastStartMilliseconds);
    if (holder !== null && holder.processId === expected?.processId && holder.modifiedMilliseconds === expected.modifiedMilliseconds) {
        await rm(lockFile, { force: true });
    }
}

// The owner can delete a live lock by hand and another run can take it, so a release deletes only its own.
async function tryTake(lockFile: string, lastStartMilliseconds: number): Promise<ReleaseLock | null> {
    if (!(await tryCreate(lockFile))) {
        return null;
    }
    const own = await readHolder(lockFile, lastStartMilliseconds);
    return () => deleteIfUnchanged(lockFile, own, lastStartMilliseconds);
}

// Two runs can find the same dead lock. Only the one that holds the takeover file deletes it, and
// only while it is still the same lock, so neither can delete the one the other has just taken.
// Two gaps stay, and in both two runs could hold the lock:
// - A takeover file left by a run that died is read and then deleted, not in one step. Several runs
//   in that same moment could delete a live one.
// - A clock set forward by more than the time between the Mac's start and the lock makes a live lock
//   look older than the start.
async function removeDeadLock(lockFile: string, dead: LockHolder, lastStartMilliseconds: number): Promise<void> {
    const takeoverFile = `${lockFile}${TAKEOVER_SUFFIX}`;
    if (!(await tryCreate(takeoverFile))) {
        if ((await readHolder(takeoverFile, lastStartMilliseconds))?.isGone) {
            await rm(takeoverFile, { force: true });
        }
        return;
    }
    try {
        await deleteIfUnchanged(lockFile, dead, lastStartMilliseconds);
    } finally {
        await rm(takeoverFile, { force: true });
    }
}

// A lock that is gone, or free again, has no holder to name.
function describeHolder(holder: LockHolder | null): string {
    if (holder === null || holder.isGone) {
        return "the lock was changing hands; run the command again";
    }
    return `another reviewer run (process ${holder.processId ?? "unknown"}) is in progress`;
}

/**
 * Works out when the Mac last started.
 * @param now The current time.
 * @param uptimeSeconds How long the Mac has been up.
 * @returns The start, in milliseconds since 1970 like the time of a file.
 */
export function calculateLastStartMilliseconds(now: Date, uptimeSeconds: number): number {
    return now.getTime() - uptimeSeconds * MILLISECONDS_PER_SECOND;
}

async function takeOrTakeOver(lockFile: string, lastStartMilliseconds: number): Promise<Result<ReleaseLock>> {
    await mkdir(dirname(lockFile), { recursive: true });
    const release = await tryTake(lockFile, lastStartMilliseconds);
    if (release !== null) {
        return succeed(release);
    }
    const holder = await readHolder(lockFile, lastStartMilliseconds);
    if (holder?.isGone) {
        await removeDeadLock(lockFile, holder, lastStartMilliseconds);
        const releaseAfterTakeover = await tryTake(lockFile, lastStartMilliseconds);
        if (releaseAfterTakeover !== null) {
            return succeed(releaseAfterTakeover);
        }
    }
    // Another run can have won the takeover since the first read, so the holder is read again.
    return fail("held", describeHolder(await readHolder(lockFile, lastStartMilliseconds)));
}

async function releaseOrLog(release: ReleaseLock, lockFile: string, logger: Logger): Promise<void> {
    const released = await failOnDiskError(async () => succeed(await release()), LOCK_FILE_SUBJECT);
    if (!released.isOk) {
        logger.error(`${basename(lockFile)} was not released: ${released.error.message}`);
    }
}

/**
 * Takes a lock that only one reviewer run can hold at a time. A lock left by a process that has died,
 * or from before the Mac's last start, is taken over.
 * @param lockFile Where the lock lives.
 * @param lastStartMilliseconds When the Mac last started.
 * @param logger Records a lock that the disk does not release. A later run takes it over once this process has ended.
 * @returns A function that releases the lock, "held" while another run holds it, or "unavailable" when the file cannot be used.
 */
export async function acquireFileLock(lockFile: string, lastStartMilliseconds: number, logger: Logger): Promise<Result<ReleaseLock>> {
    const lock = await failOnDiskError(() => takeOrTakeOver(lockFile, lastStartMilliseconds), LOCK_FILE_SUBJECT);
    return lock.isOk ? succeed(() => releaseOrLog(lock.value, lockFile, logger)) : lock;
}

/**
 * Takes a lock that others hold only for a moment, trying for up to 10 seconds.
 * @param takeLock Tries once to take the lock.
 * @param sleep Waits between two tries.
 * @returns A function that releases the lock, or the last try's failure.
 */
export async function waitForFileLock(takeLock: () => Promise<Result<ReleaseLock>>, sleep: Sleep): Promise<Result<ReleaseLock>> {
    let lock = await takeLock();
    for (let retry = 0; !lock.isOk && retry < RETRY_LIMIT; retry += 1) {
        await sleep(RETRY_DELAY_MILLISECONDS);
        lock = await takeLock();
    }
    return lock;
}

/**
 * Logs a lock that was not taken.
 * @param logger Where the line goes.
 * @param error Why the lock was not taken.
 * @param consequence What does not happen without the lock, for example "poll not started".
 */
export function logUntakenLock(logger: Logger, error: ReviewerError, consequence: string): void {
    // A lock that another run holds is no error, but one whose file cannot be used is.
    const level = error.category === "held" ? "info" : "error";
    logger[level](`${consequence}: ${error.message}`);
}
