import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { pauseCommand, resumeCommand } from "../../../routes/pauseCommands.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("pause says that running reviews finish", async (t) => {
    const { context, remove, terminal } = await createCommandWorld();
    t.after(remove);

    await pauseCommand.run([], context);

    assert.deepEqual(terminal.printed, ["Paused: no new review starts until resume, and running reviews finish. review and accept still work."]);
});

test("pause saves that no new review may start", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);

    await pauseCommand.run([], context);

    const state = await context.stateStore.load();
    assert.equal(state.isOk && state.value.isPaused, true);
});

test("resume ends a pause and keeps the counted failures", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);
    await context.stateStore.recordFailure("core#12");
    await pauseCommand.run([], context);

    await resumeCommand.run([], context);

    const state = await context.stateStore.load();
    assert.deepEqual(state.isOk && [state.value.isPaused, state.value.attempts], [false, { "core#12": 1 }]);
});

test("resume says that the next poll reviews", async (t) => {
    const { context, remove, terminal } = await createCommandWorld();
    t.after(remove);

    await resumeCommand.run([], context);

    assert.deepEqual(terminal.printed, ["Resumed: the next poll reviews as usual."]);
});

test("resume fails and says why when the state cannot be changed", async (t) => {
    const { context, remove, terminal } = await createCommandWorld();
    t.after(remove);
    await mkdir(context.paths.stateFile, { recursive: true });

    const exitCode = await resumeCommand.run([], context);

    assert.equal(exitCode, EXIT_CODES.failure);
    assert.deepEqual(terminal.printed, ["the state file cannot be used (EISDIR)"]);
});
