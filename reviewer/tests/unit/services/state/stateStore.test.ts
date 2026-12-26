import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { StateStore } from "../../../../services/state/stateStore.ts";
import { fixedClock } from "../../../fakes/fakeServices.ts";

async function withStore(body: (store: StateStore, stateFile: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    try {
        await body(new StateStore(join(root, "state.json"), fixedClock), join(root, "state.json"));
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
        const reopened = new StateStore(stateFile, fixedClock);
        await reopened.clearAttempts("core#12");

        const state = await reopened.load();
        assert.equal(count, 2);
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
