import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { acquireFileLock } from "../../../utils/fileLock.ts";
import { fixedClock } from "../../fakes/fakeServices.ts";

// No process has this ID on macOS or Linux: the kernel caps IDs far below it.
const DEAD_PROCESS_ID = 2 ** 30;
// The fixed clock says 12:00, so the last start was at 11:00.
const ONE_HOUR_SECONDS = 3600;

test("a second run cannot take the lock while the first holds it", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    const lockFile = join(root, "run.lock");

    const first = await acquireFileLock(lockFile, fixedClock);
    const second = await acquireFileLock(lockFile, fixedClock);
    assert.ok(first.isOk);
    assert.equal(second.isOk ? null : second.error.category, "held");
    await first.value();
    const third = await acquireFileLock(lockFile, fixedClock);

    assert.deepEqual([second.isOk, third.isOk], [false, true]);
    await rm(root, { force: true, recursive: true });
});

test("a lock left by a process that died is taken over", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    const lockFile = join(root, "run.lock");
    await writeFile(lockFile, String(DEAD_PROCESS_ID));

    const lock = await acquireFileLock(lockFile, fixedClock);

    assert.equal(lock.isOk, true);
    await rm(root, { force: true, recursive: true });
});

/** @returns The path of a lock that already holds the given text, in a folder deleted after the test. */
async function aLockHolding(t: TestContext, text: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    await writeFile(join(root, "run.lock"), text);
    return join(root, "run.lock");
}

test("a release leaves a lock that another run has taken since", async (t) => {
    const lockFile = await aLockHolding(t, String(DEAD_PROCESS_ID));
    const lock = await acquireFileLock(lockFile, fixedClock);
    assert.ok(lock.isOk);
    await rm(lockFile);
    await writeFile(lockFile, String(process.ppid));

    await lock.value();

    assert.equal(await readFile(lockFile, "utf8"), String(process.ppid));
});

test("a lock whose owner is still being written is never taken over", async (t) => {
    const lock = await acquireFileLock(await aLockHolding(t, ""), fixedClock);

    assert.equal(lock.isOk, false);
});

test("a lock from before the last start is taken over, even when a live process now has its ID", async (t) => {
    const lockFile = await aLockHolding(t, String(process.pid));
    const pastTolerance = new Date("2026-12-25T10:59:57.999Z");
    await utimes(lockFile, pastTolerance, pastTolerance);

    const lock = await acquireFileLock(lockFile, fixedClock, () => ONE_HOUR_SECONDS);

    assert.equal(lock.isOk, true);
});

test("a lock two seconds older than the last start is still held, because the start is not known exactly", async (t) => {
    const lockFile = await aLockHolding(t, String(process.pid));
    const atTolerance = new Date("2026-12-25T10:59:58Z");
    await utimes(lockFile, atTolerance, atTolerance);

    const lock = await acquireFileLock(lockFile, fixedClock, () => ONE_HOUR_SECONDS);

    assert.equal(lock.isOk, false);
});

test("a takeover file left by a run that died is cleared, and the next try takes the lock", async (t) => {
    const lockFile = await aLockHolding(t, String(DEAD_PROCESS_ID));
    await writeFile(`${lockFile}.takeover`, String(DEAD_PROCESS_ID));

    const first = await acquireFileLock(lockFile, fixedClock);
    const second = await acquireFileLock(lockFile, fixedClock);

    assert.deepEqual([first.isOk, second.isOk], [false, true]);
    assert.deepEqual(await readdir(dirname(lockFile)), ["run.lock"]);
});

test("of many runs that find the same dead lock, exactly one takes it", async (t) => {
    const lockFile = await aLockHolding(t, String(DEAD_PROCESS_ID));

    const locks = await Promise.all(Array.from({ length: 50 }, () => acquireFileLock(lockFile, fixedClock)));

    assert.equal(locks.filter((lock) => lock.isOk).length, 1);
});

test("a lock that cannot be used is a failure, never a lock", async (t) => {
    const fileInsteadOfFolder = await aLockHolding(t, "");

    const lock = await acquireFileLock(join(fileInsteadOfFolder, "core-12.lock"), fixedClock);

    assert.ok(!lock.isOk);
    assert.equal(lock.error.category, "unavailable");
    assert.match(lock.error.message, /cannot be used/);
});
