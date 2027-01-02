import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { StateStore } from "../../../../services/state/stateStore.ts";
import { type Result, succeed } from "../../../../utils/result.ts";
import { IDLE_STATE } from "../../../fakes/builders.ts";
import { createStateStore, fixedClock, letOthersRun, takeFileLock } from "../../../fakes/fakeServices.ts";

// A file as the reviewer wrote it before "paused" became "isPaused". It does not follow later changes of the state.
const OLD_PAUSED_STATE = { attempts: {}, lastPollFinishedAt: null, lastPollSummary: null, limitedUntil: null, paused: true };

async function runWithStore(body: (store: StateStore, stateFile: string, lockFile: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    try {
        const stateFile = join(root, "state.json");
        const lockFile = join(root, "state.lock");
        await body(createStateStore(stateFile, lockFile), stateFile, lockFile);
    } finally {
        await rm(root, { force: true, recursive: true });
    }
}

test("a missing state file reads as not paused, with no attempts", async () => {
    await runWithStore(async (store) => {
        const state = await store.load();

        assert.deepEqual(state.isOk && [state.value.isPaused, state.value.attempts], [false, {}]);
    });
});

test("a state file from before the rename of paused keeps its pause", async () => {
    await runWithStore(async (store, stateFile) => {
        await writeFile(stateFile, JSON.stringify(OLD_PAUSED_STATE));

        const state = await store.load();

        assert.deepEqual(state, succeed({ ...IDLE_STATE, isPaused: true }));
    });
});

test("the next change writes a state file from before the rename in the new form", async () => {
    await runWithStore(async (store, stateFile) => {
        await writeFile(stateFile, JSON.stringify(OLD_PAUSED_STATE));

        await store.update((state) => ({ ...state, isPaused: false }));

        assert.deepEqual(JSON.parse(await readFile(stateFile, "utf8")), IDLE_STATE);
    });
});

test("failures of one review are counted", async () => {
    await runWithStore(async (store) => {
        await store.recordFailure("core#12");

        const count = await store.recordFailure("core#12");

        assert.equal(count.isOk && count.value, 2);
    });
});

test("counted failures are kept between runs", async () => {
    await runWithStore(async (store, stateFile, lockFile) => {
        await store.recordFailure("core#12");

        const state = await createStateStore(stateFile, lockFile).load();

        assert.deepEqual(state.isOk && state.value.attempts, { "core#12": 1 });
    });
});

test("counted failures are cleared for one review only", async () => {
    await runWithStore(async (store) => {
        await store.recordFailure("core#12");
        await store.recordFailure("core#13");

        await store.clearFailures("core#12");

        const state = await store.load();
        assert.deepEqual(state.isOk && state.value.attempts, { "core#13": 1 });
    });
});

test("the failed attempts of one review are read without counting one", async () => {
    await runWithStore(async (store) => {
        await store.recordFailure("core#12");

        const counts = [await store.readFailureCount("core#12"), await store.readFailureCount("core#12"), await store.readFailureCount("core#13")];

        assert.deepEqual(counts, [succeed(1), succeed(1), succeed(0)]);
    });
});

test("pause is saved", async () => {
    await runWithStore(async (store) => {
        await store.update((state) => ({ ...state, isPaused: true }));

        const state = await store.load();
        assert.equal(state.isOk && state.value.isPaused, true);
    });
});

test("a damaged state file is reported and never overwritten", async () => {
    await runWithStore(async (store, stateFile) => {
        const damagedText = JSON.stringify({ ...IDLE_STATE, isPaused: "maybe" });
        await writeFile(stateFile, damagedText);

        const updated = await store.update((state) => ({ ...state, isPaused: false }));

        assert.deepEqual([updated.isOk, await readFile(stateFile, "utf8")], [false, damagedText]);
    });
});

test("a state file with a list of attempts counts as damaged", async () => {
    await runWithStore(async (store, stateFile) => {
        await writeFile(stateFile, JSON.stringify({ ...IDLE_STATE, attempts: [] }));

        const state = await store.load();

        assert.equal(!state.isOk && state.error.category, "invalid-input");
    });
});

test("a state file that is not JSON says what to do", async () => {
    await runWithStore(async (store, stateFile) => {
        await writeFile(stateFile, "{");

        const state = await store.load();

        assert.equal(!state.isOk && state.error.message, "the reviewer's state file is damaged; delete it to start fresh");
    });
});

test("twenty changes at once, from two runs, are all kept", async () => {
    await runWithStore(async (store, stateFile, lockFile) => {
        const otherRun = createStateStore(stateFile, lockFile);

        await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2 === 0 ? store : otherRun).recordFailure(`core#${index}`)));

        const state = await store.load();
        assert.equal(state.isOk && Object.keys(state.value.attempts).length, 20);
    });
});

test("a change waits until another run releases the state", async () => {
    await runWithStore(async (_store, stateFile, lockFile) => {
        const held = await takeFileLock(lockFile);
        assert.ok(held.isOk);
        const waitingStore = createStateStore(stateFile, lockFile, held.value);

        const updated = await waitingStore.update((state) => ({ ...state, isPaused: true }));

        assert.equal(updated.isOk && updated.value.isPaused, true);
    });
});

test("a change fails after ten seconds when another run keeps the state, and changes nothing", async () => {
    await runWithStore(async (store, stateFile, lockFile) => {
        await takeFileLock(lockFile);
        let waitedMilliseconds = 0;
        const waitingStore = createStateStore(stateFile, lockFile, async (milliseconds) => {
            waitedMilliseconds += milliseconds;
        });

        const updated = await waitingStore.update((state) => ({ ...state, isPaused: true }));

        const state = await store.load();
        assert.deepEqual([updated.isOk, waitedMilliseconds, state.isOk && state.value.isPaused], [false, 10_000, false]);
    });
});

test("a state that stays taken is reported in the words the README tells the owner to look for", async () => {
    await runWithStore(async (_store, stateFile, lockFile) => {
        await takeFileLock(lockFile);
        const waitingStore = createStateStore(stateFile, lockFile, letOthersRun);

        const updated = await waitingStore.update((state) => state);

        assert.equal(updated.isOk ? null : updated.error.message, `the state was not changed: another reviewer run (process ${process.pid}) is in progress`);
    });
});

test("a change that ends in an exception throws it and gives the lock back", async () => {
    await runWithStore(async (store, _stateFile, lockFile) => {
        const change = store.update(() => {
            throw new Error("a bug");
        });

        await assert.rejects(change, /^Error: a bug$/);
        const lock = await takeFileLock(lockFile);
        assert.equal(lock.isOk, true);
    });
});

test("a change that finds a damaged file fails and gives the lock back", async () => {
    await runWithStore(async (store, stateFile, lockFile) => {
        await writeFile(stateFile, JSON.stringify({ ...IDLE_STATE, isPaused: "maybe" }));

        const updated = await store.update((state) => state);

        const lock = await takeFileLock(lockFile);
        assert.deepEqual([updated.isOk, lock.isOk], [false, true]);
    });
});

for (const [description, first, second] of [["earlier", "2026-12-25T12:30:00.000Z", "2026-12-25T12:10:00.000Z"], ["later", "2026-12-25T12:10:00.000Z", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a second wait that ends ${description} leaves the longer wait in force`, async () => {
        await runWithStore(async (store) => {
            await store.backOffUntil(new Date(first));
            await store.backOffUntil(new Date(second));

            const state = await store.load();
            assert.equal(state.isOk && state.value.limitedUntil, "2026-12-25T12:30:00.000Z");
        });
    });
}

test("a saved wait whose date cannot be read is replaced by the next one", async () => {
    await runWithStore(async (store) => {
        await store.update((state) => ({ ...state, limitedUntil: "not a date" }));

        await store.backOffUntil(new Date("2026-12-25T12:10:00.000Z"));

        const state = await store.load();
        assert.equal(state.isOk && state.value.limitedUntil, "2026-12-25T12:10:00.000Z");
    });
});

test("a wait for Claude is read back", async () => {
    await runWithStore(async (store) => {
        await store.backOffUntil(new Date("2026-12-25T12:30:00Z"));

        const state = await store.load();
        assert.deepEqual(state.isOk && state.value, { ...IDLE_STATE, limitedUntil: "2026-12-25T12:30:00.000Z" });
    });
});

test("a wait for Claude does not end a pause", async () => {
    await runWithStore(async (store) => {
        await store.update((state) => ({ ...state, isPaused: true }));

        await store.backOffUntil(new Date("2026-12-25T12:30:00Z"));

        const state = await store.load();
        assert.equal(state.isOk && state.value.isPaused, true);
    });
});

for (const [countedReviews, droppedReviews] of [[500, 0], [501, 1]] as const) {
    test(`of ${countedReviews} counted reviews the oldest ${droppedReviews} are dropped`, async () => {
        await runWithStore(async (store) => {
            const reviewKeys = Array.from({ length: countedReviews }, (_, index) => `core#${index}`);

            await store.update((state) => ({ ...state, attempts: Object.fromEntries(reviewKeys.map((key) => [key, 1])) }));

            const state = await store.load();
            assert.deepEqual(state.isOk && Object.keys(state.value.attempts), reviewKeys.slice(droppedReviews));
        });
    });
}

test("a round of a poll is read back", async () => {
    await runWithStore(async (store) => {
        await store.recordRound("polled every repo");

        const state = await store.load();
        assert.deepEqual(state.isOk && state.value, { ...IDLE_STATE, lastPollFinishedAt: "2026-12-25T12:00:00.000Z", lastPollSummary: "polled every repo" });
    });
});

test("the ledger and the record of a poll report a state that stays taken, and never throw", async () => {
    await runWithStore(async (_store, stateFile, lockFile) => {
        await takeFileLock(lockFile);
        const waitingStore = createStateStore(stateFile, lockFile, letOthersRun);

        const results = [
            await waitingStore.backOffUntil(fixedClock.now()),
            await waitingStore.clearFailures("core#12"),
            await waitingStore.recordFailure("core#12"),
            await waitingStore.recordRound("polled"),
        ];

        assert.deepEqual(results.map((result) => (result.isOk ? null : result.error.category)), Array(4).fill("unavailable"));
    });
});

const DISK_FAILURE = { error: { category: "unavailable", message: "the state file cannot be used (EISDIR)" }, isOk: false };

test("a state file that cannot be read is a failure", async () => {
    await runWithStore(async (store, stateFile) => {
        await mkdir(stateFile);

        const results = [await store.load(), await store.readFailureCount("core#12"), await store.recordFailure("core#12")];

        assert.deepEqual(results, [DISK_FAILURE, DISK_FAILURE, DISK_FAILURE]);
    });
});

/** Counts a failure, then another one while the state file cannot be written, and hands over the second result. */
async function runWithUnwritableState(body: (store: StateStore, count: Result<number>) => Promise<void>): Promise<void> {
    await runWithStore(async (store, stateFile) => {
        await store.recordFailure("core#12");
        await mkdir(`${stateFile}.${process.pid}.partial`);
        await body(store, await store.recordFailure("core#12"));
    });
}

test("a state file that cannot be written is a failure", async () => {
    await runWithUnwritableState(async (_store, count) => {
        assert.deepEqual(count, DISK_FAILURE);
    });
});

test("a state file that cannot be written keeps the old state", async () => {
    await runWithUnwritableState(async (store) => {
        const state = await store.load();

        assert.deepEqual(state.isOk && state.value.attempts, { "core#12": 1 });
    });
});
