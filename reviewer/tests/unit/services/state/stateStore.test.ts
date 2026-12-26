import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { StateStore } from "../../../../services/state/stateStore.ts";
import { aStateStore, fixedClock, takeFileLock } from "../../../fakes/fakeServices.ts";

async function withStore(body: (store: StateStore, stateFile: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    try {
        await body(aStateStore(join(root, "state.json")), join(root, "state.json"));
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
    await withStore(async (store, stateFile) => {
        await store.recordAttempt("core#12");
        const count = await store.recordAttempt("core#12");
        const reopened = aStateStore(stateFile);
        await reopened.clearAttempts("core#12");

        const state = await reopened.load();
        assert.equal(count.isOk && count.value, 2);
        assert.deepEqual(state.isOk && state.value.attempts, {});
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
    await withStore(async (store, stateFile) => {
        const otherRun = aStateStore(stateFile);

        await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2 === 0 ? store : otherRun).recordAttempt(`core#${index}`)));

        const state = await store.load();
        assert.equal(state.isOk && Object.keys(state.value.attempts).length, 20);
    });
});

test("a change waits until another run releases the state", async () => {
    await withStore(async (_store, stateFile) => {
        const held = await takeFileLock(`${stateFile}.lock`);
        assert.ok(held.isOk);
        const waitingStore = aStateStore(stateFile, fixedClock, held.value);

        const updated = await waitingStore.update((state) => ({ ...state, paused: true }));

        assert.equal(updated.isOk && updated.value.paused, true);
    });
});

test("a change fails after ten seconds when another run keeps the state, and changes nothing", async () => {
    await withStore(async (store, stateFile) => {
        await takeFileLock(`${stateFile}.lock`);
        let waitedMilliseconds = 0;
        const waitingStore = aStateStore(stateFile, fixedClock, async (milliseconds) => {
            waitedMilliseconds += milliseconds;
        });

        const updated = await waitingStore.update((state) => ({ ...state, paused: true }));

        const state = await store.load();
        assert.deepEqual([updated.isOk, waitedMilliseconds, state.isOk && state.value.paused], [false, 10_000, false]);
    });
});

test("a state that stays taken is reported in the words the README tells the owner to look for", async () => {
    await withStore(async (store, stateFile) => {
        await takeFileLock(`${stateFile}.lock`);

        const updated = await store.update((state) => state);

        assert.equal(updated.isOk ? null : updated.error.message, `the state was not changed: another reviewer run (process ${process.pid}) is in progress`);
    });
});

test("a change that ends in an exception throws it and gives the lock back", async () => {
    await withStore(async (store, stateFile) => {
        const change = store.update(() => {
            throw new Error("a bug");
        });

        await assert.rejects(change, /^Error: a bug$/);
        const lock = await takeFileLock(`${stateFile}.lock`);
        assert.equal(lock.isOk, true);
    });
});

test("a change that finds a damaged file fails and gives the lock back", async () => {
    await withStore(async (store, stateFile) => {
        await writeFile(stateFile, '{"paused":"maybe"}');

        const updated = await store.update((state) => state);

        const lock = await takeFileLock(`${stateFile}.lock`);
        assert.deepEqual([updated.isOk, lock.isOk], [false, true]);
    });
});

test("the ledger and the record of a poll report a state that stays taken, and never throw", async () => {
    await withStore(async (store, stateFile) => {
        await takeFileLock(`${stateFile}.lock`);

        const results = [await store.backOffUntil(fixedClock.now()), await store.clearAttempts("core#12"), await store.recordAttempt("core#12"), await store.recordPoll("polled")];

        assert.deepEqual(results.map((result) => (result.isOk ? null : result.error.category)), Array(4).fill("unavailable"));
    });
});

const DISK_FAILURE = { error: { category: "unavailable", message: "the state file cannot be used (EISDIR)" }, isOk: false };

test("a state file that cannot be read is a failure", async () => {
    await withStore(async (store, stateFile) => {
        await mkdir(stateFile);

        const results = [await store.load(), await store.recordAttempt("core#12")];

        assert.deepEqual(results, [DISK_FAILURE, DISK_FAILURE]);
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
