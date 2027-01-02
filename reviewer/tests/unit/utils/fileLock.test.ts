import assert from "node:assert/strict";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { readErrorCode } from "../../../utils/diskError.ts";
import { calculateLastStartMilliseconds } from "../../../utils/fileLock.ts";
import { createFileLocker, fixedClock, RecordingLogger, takeFileLock as acquire } from "../../fakes/fakeServices.ts";

// No process has this ID on macOS or Linux: the kernel caps IDs far below it.
const DEAD_PROCESS_ID = 2 ** 30;
// The first process of the system. It belongs to root, so a signal to it is refused.
const OTHER_USERS_PROCESS_ID = 1;

test("a second run cannot take the lock while the first holds it", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    const lockFile = join(root, "run.lock");

    const first = await acquire(lockFile);
    const second = await acquire(lockFile);
    assert.ok(first.isOk);
    assert.equal(second.isOk ? null : second.error.category, "held");
    await first.value();
    const third = await acquire(lockFile);

    assert.deepEqual([second.isOk, third.isOk], [false, true]);
    await rm(root, { force: true, recursive: true });
});

test("a lock left by a process that died is taken over", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    const lockFile = join(root, "run.lock");
    await writeFile(lockFile, String(DEAD_PROCESS_ID));

    const lock = await acquire(lockFile);

    assert.equal(lock.isOk, true);
    await rm(root, { force: true, recursive: true });
});

/** @returns The path of a lock that already holds the given text, in a folder deleted after the test. */
async function createLockHolding(t: TestContext, text: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    await writeFile(join(root, "run.lock"), text);
    return join(root, "run.lock");
}

test("a release leaves a lock that another run has taken since", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    const lock = await acquire(lockFile);
    assert.ok(lock.isOk);
    await rm(lockFile);
    await writeFile(lockFile, String(process.ppid));

    await lock.value();

    assert.equal(await readFile(lockFile, "utf8"), String(process.ppid));
});

test("a release leaves a lock that the same process has taken again since", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    const lock = await acquire(lockFile);
    assert.ok(lock.isOk);
    await utimes(lockFile, fixedClock.now(), fixedClock.now());

    await lock.value();

    assert.equal(await readFile(lockFile, "utf8"), String(process.pid));
});

test("a release of a lock that is gone already does nothing and logs nothing", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    const logger = new RecordingLogger();
    const lock = await createFileLocker(logger)(lockFile);
    assert.ok(lock.isOk);
    await rm(lockFile);

    await lock.value();

    assert.deepEqual(logger.lines, []);
});

test("a lock whose owner is still being written is never taken over", async (t) => {
    const lock = await acquire(await createLockHolding(t, ""));

    assert.equal(lock.isOk ? null : lock.error.message, "another reviewer run (process unknown) is in progress");
});

/** @returns The file's text, or null while there is no file. */
function readIfPresent(file: string): string | null {
    try {
        return readFileSync(file, "utf8");
    } catch (error) {
        if (readErrorCode(error) === "ENOENT") {
            return null;
        }
        throw error;
    }
}

test("a lock never appears without its process ID", async (t) => {
    const lockFile = join(dirname(await createLockHolding(t, "")), "core-12.lock");
    const seenTexts = new Set<string | null>();
    let isTaking = true;
    const takeAndRelease = async () => {
        for (let round = 0; round < 100; round += 1) {
            const lock = await acquire(lockFile);
            assert.ok(lock.isOk);
            await lock.value();
        }
    };
    // One read in each turn of the event loop falls between every two steps of a take.
    const readEveryTurn = async () => {
        while (isTaking) {
            seenTexts.add(readIfPresent(lockFile));
            await nextTurn();
        }
    };

    await Promise.all([takeAndRelease().finally(() => (isTaking = false)), readEveryTurn()]);

    assert.deepEqual(seenTexts, new Set([null, String(process.pid)]));
});

test("a lock of another user's live process is never taken over", async (t) => {
    const lock = await acquire(await createLockHolding(t, String(OTHER_USERS_PROCESS_ID)));

    assert.equal(lock.isOk, false);
});

test("the last start is the uptime before now, in milliseconds", () => {
    const lastStart = calculateLastStartMilliseconds(fixedClock.now(), 90);

    assert.equal(new Date(lastStart).toISOString(), "2026-12-25T11:58:30.000Z");
});

test("a lock from before the last start is taken over, even when a live process now has its ID", async (t) => {
    const lockFile = await createLockHolding(t, String(process.pid));
    const pastTolerance = new Date("2020-01-01T10:59:57.999Z");
    await utimes(lockFile, pastTolerance, pastTolerance);

    const lock = await acquire(lockFile);

    assert.equal(lock.isOk, true);
});

test("a lock two seconds older than the last start is still held, because the start is not known exactly", async (t) => {
    const lockFile = await createLockHolding(t, String(process.pid));
    const atTolerance = new Date("2020-01-01T10:59:58Z");
    await utimes(lockFile, atTolerance, atTolerance);

    const lock = await acquire(lockFile);

    assert.equal(lock.isOk, false);
});

test("a takeover file left by a run that died is cleared, and the next try takes the lock", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    await writeFile(`${lockFile}.takeover`, String(DEAD_PROCESS_ID));

    const first = await acquire(lockFile);
    const second = await acquire(lockFile);

    assert.deepEqual([first.isOk, second.isOk], [false, true]);
    assert.equal(first.isOk ? null : first.error.message, "the lock was changing hands; run the command again");
    assert.deepEqual(await readdir(dirname(lockFile)), ["run.lock"]);
});

test("a takeover file of a live run is left alone", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    await writeFile(`${lockFile}.takeover`, String(process.ppid));

    const lock = await acquire(lockFile);

    assert.equal(lock.isOk, false);
    assert.equal(await readFile(`${lockFile}.takeover`, "utf8"), String(process.ppid));
});

test("a run that loses a takeover names the run that won it, not the dead one", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    // Both locks get the same time, so only the process ID tells them apart.
    await utimes(lockFile, fixedClock.now(), fixedClock.now());
    const kill = process.kill.bind(process);
    t.mock.method(process, "kill", (processId: number, signal: number) => {
        if (processId === DEAD_PROCESS_ID) {
            // The other run takes the lock right after this run has read the dead one.
            writeFileSync(lockFile, String(process.ppid));
            utimesSync(lockFile, fixedClock.now(), fixedClock.now());
        }
        return kill(processId, signal);
    });

    const lock = await acquire(lockFile);

    assert.equal(lock.isOk ? null : lock.error.message, `another reviewer run (process ${process.ppid}) is in progress`);
});

test("of many runs that find the same dead lock, exactly one takes it", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));

    const locks = await Promise.all(Array.from({ length: 50 }, () => acquire(lockFile)));

    assert.equal(locks.filter((lock) => lock.isOk).length, 1);
});

for (const [reason, placeLock] of Object.entries<(existingFile: string) => Promise<string>>({
    "its folder is a file": async (existingFile) => join(existingFile, "core-12.lock"),
    "its folder is read-only": async (existingFile) => {
        await mkdir(`${existingFile}.folder`, { mode: 0o500 });
        return join(`${existingFile}.folder`, "core-12.lock");
    },
    "it is a folder": async (existingFile) => {
        await mkdir(`${existingFile}.folder`);
        return `${existingFile}.folder`;
    },
})) {
    test(`a lock that cannot be used because ${reason} is a failure, never a lock`, async (t) => {
        const lockFile = await placeLock(await createLockHolding(t, ""));

        const lock = await acquire(lockFile);

        assert.ok(!lock.isOk);
        assert.equal(lock.error.category, "unavailable");
        assert.match(lock.error.message, /^its lock file cannot be used \(E[A-Z]+\)$/);
    });
}

test("a release that the disk refuses is logged and not thrown", async (t) => {
    const lockFile = await createLockHolding(t, String(DEAD_PROCESS_ID));
    const logger = new RecordingLogger();
    const lock = await createFileLocker(logger)(lockFile);
    assert.ok(lock.isOk);
    await rm(lockFile);
    await mkdir(lockFile);

    await lock.value();

    assert.deepEqual(logger.lines, ["error run.lock was not released: its lock file cannot be used (EISDIR)"]);
});
