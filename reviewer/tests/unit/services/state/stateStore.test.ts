import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { StateStore } from "../../../../services/state/stateStore.ts";
import { succeed } from "../../../../utils/result.ts";
import { aStateStore, fixedClock, takeFileLock } from "../../../fakes/fakeServices.ts";

async function withStore(body: (store: StateStore, stateFile: string, lockFile: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    try {
        const stateFile = join(root, "state.json");
        const lockFile = join(root, "state.lock");
        await body(aStateStore(stateFile, lockFile), stateFile, lockFile);
    } finally {
        await rm(root, { force: true, recursive: true });
    }
}

test("a missing state file reads as not paused, with no attempts", async () => {
    await withStore(async (store) => {
        const state = await store.load();

        assert.deepEqual(state.isOk && [state.value.paused, state.value.attempts], [false, {}]);
    });
});

test("attempts are counted, kept between runs and cleared", async () => {
    await withStore(async (store, stateFile, lockFile) => {
        await store.recordAttempt("core#12");
        const count = await store.recordAttempt("core#12");
        const reopened = aStateStore(stateFile, lockFile);
        await reopened.clearAttempts("core#12");

        const state = await reopened.load();
        assert.equal(count.isOk && count.value, 2);
        assert.deepEqual(state.isOk && state.value.attempts, {});
    });
});

test("the failed attempts of one review are read without counting one", async () => {
    await withStore(async (store) => {
        await store.recordAttempt("core#12");

        const counts = [await store.readAttemptCount("core#12"), await store.readAttemptCount("core#12"), await store.readAttemptCount("core#13")];

        assert.deepEqual(counts, [succeed(1), succeed(1), succeed(0)]);
    });
});

test("pause is saved", async () => {
    await withStore(async (store) => {
        await store.update((state) => ({ ...state, paused: true }));

        const state = await store.load();
        assert.equal(state.isOk && state.value.paused, true);
    });
});

test("a damaged state file is reported and never overwritten", async () => {
    await withStore(async (store, stateFile) => {
        await writeFile(stateFile, '{"paused":"maybe"}');

        const updated = await store.update((state) => ({ ...state, paused: false }));

        assert.equal(updated.isOk, false);
    });
});

test("twenty changes at once, from two runs, are all kept", async () => {
    await withStore(async (store, stateFile, lockFile) => {
        const otherRun = aStateStore(stateFile, lockFile);

        await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2 === 0 ? store : otherRun).recordAttempt(`core#${index}`)));

        const state = await store.load();
        assert.equal(state.isOk && Object.keys(state.value.attempts).length, 20);
    });
});

test("a change waits until another run releases the state", async () => {
    await withStore(async (_store, stateFile, lockFile) => {
        const held = await takeFileLock(lockFile);
        assert.ok(held.isOk);
        const waitingStore = aStateStore(stateFile, lockFile, held.value);

        const updated = await waitingStore.update((state) => ({ ...state, paused: true }));

        assert.equal(updated.isOk && updated.value.paused, true);
    });
});

test("a change fails after ten seconds when another run keeps the state, and changes nothing", async () => {
    await withStore(async (store, stateFile, lockFile) => {
        await takeFileLock(lockFile);
        let waitedMilliseconds = 0;
        const waitingStore = aStateStore(stateFile, lockFile, async (milliseconds) => {
            waitedMilliseconds += milliseconds;
        });

        const updated = await waitingStore.update((state) => ({ ...state, paused: true }));

        const state = await store.load();
        assert.deepEqual([updated.isOk, waitedMilliseconds, state.isOk && state.value.paused], [false, 10_000, false]);
    });
});

test("a state that stays taken is reported in the words the README tells the owner to look for", async () => {
    await withStore(async (store, _stateFile, lockFile) => {
        await takeFileLock(lockFile);

        const updated = await store.update((state) => state);

        assert.equal(updated.isOk ? null : updated.error.message, `the state was not changed: another reviewer run (process ${process.pid}) is in progress`);
    });
});

test("a change that ends in an exception throws it and gives the lock back", async () => {
    await withStore(async (store, _stateFile, lockFile) => {
        const change = store.update(() => {
            throw new Error("a bug");
        });

        await assert.rejects(change, /^Error: a bug$/);
        const lock = await takeFileLock(lockFile);
        assert.equal(lock.isOk, true);
    });
});

test("a change that finds a damaged file fails and gives the lock back", async () => {
    await withStore(async (store, stateFile, lockFile) => {
        await writeFile(stateFile, '{"paused":"maybe"}');

        const updated = await store.update((state) => state);

        const lock = await takeFileLock(lockFile);
        assert.deepEqual([updated.isOk, lock.isOk], [false, true]);
    });
});

for (const [description, first, second] of [["earlier", "2026-12-25T12:30:00.000Z", "2026-12-25T12:10:00.000Z"], ["later", "2026-12-25T12:10:00.000Z", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a second wait that ends ${description} leaves the longer wait in force`, async () => {
        await withStore(async (store) => {
            await store.backOffUntil(new Date(first));
            await store.backOffUntil(new Date(second));

            const state = await store.load();
            assert.equal(state.isOk && state.value.limitedUntil, "2026-12-25T12:30:00.000Z");
        });
    });
}

test("a saved wait whose date cannot be read is replaced by the next one", async () => {
    await withStore(async (store) => {
        await store.update((state) => ({ ...state, limitedUntil: "not a date" }));

        await store.backOffUntil(new Date("2026-12-25T12:10:00.000Z"));

        const state = await store.load();
        assert.equal(state.isOk && state.value.limitedUntil, "2026-12-25T12:10:00.000Z");
    });
});

test("a wait for the plan limit and a finished poll are both read back", async () => {
    await withStore(async (store) => {
        await store.backOffUntil(new Date("2026-12-25T12:30:00Z"));
        await store.recordPoll("polled every repo");

        const state = await store.load();
        assert.deepEqual(state.isOk && state.value, {
            attempts: {},
            lastPollFinishedAt: "2026-12-25T12:00:00.000Z",
            lastPollSummary: "polled every repo",
            limitedUntil: "2026-12-25T12:30:00.000Z",
            paused: false,
        });
    });
});

test("the ledger and the record of a poll report a state that stays taken, and never throw", async () => {
    await withStore(async (store, _stateFile, lockFile) => {
        await takeFileLock(lockFile);

        const results = [await store.backOffUntil(fixedClock.now()), await store.clearAttempts("core#12"), await store.recordAttempt("core#12"), await store.recordPoll("polled")];

        assert.deepEqual(results.map((result) => (result.isOk ? null : result.error.category)), Array(4).fill("unavailable"));
    });
});

const DISK_FAILURE = { error: { category: "unavailable", message: "the state file cannot be used (EISDIR)" }, isOk: false };

test("a state file that cannot be read is a failure", async () => {
    await withStore(async (store, stateFile) => {
        await mkdir(stateFile);

        const results = [await store.load(), await store.readAttemptCount("core#12"), await store.recordAttempt("core#12")];

        assert.deepEqual(results, [DISK_FAILURE, DISK_FAILURE, DISK_FAILURE]);
    });
});

test("a state file that cannot be written is a failure and keeps the old state", async () => {
    await withStore(async (store, stateFile) => {
        await store.recordAttempt("core#12");
        await mkdir(`${stateFile}.${process.pid}.partial`);

        const count = await store.recordAttempt("core#12");

        const state = await store.load();
        assert.deepEqual(count, DISK_FAILURE);
        assert.deepEqual(state.isOk && state.value.attempts, { "core#12": 1 });
    });
});
