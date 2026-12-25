import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acquireFileLock } from "../../../utils/fileLock.ts";

// No process has this ID on macOS or Linux: the kernel caps IDs far below it.
const DEAD_PROCESS_ID = 2 ** 30;

test("a second run cannot take the lock while the first holds it", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    const lockFile = join(root, "run.lock");

    const first = await acquireFileLock(lockFile);
    const second = await acquireFileLock(lockFile);
    assert.ok(first.isOk);
    await first.value();
    const third = await acquireFileLock(lockFile);

    assert.deepEqual([second.isOk, third.isOk], [false, true]);
    await rm(root, { force: true, recursive: true });
});

test("a lock left by a process that died is taken over", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-lock-test-"));
    const lockFile = join(root, "run.lock");
    await writeFile(lockFile, String(DEAD_PROCESS_ID));

    const lock = await acquireFileLock(lockFile);

    assert.equal(lock.isOk, true);
    await rm(root, { force: true, recursive: true });
});
