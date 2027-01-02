import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { runCommand } from "../../../routes/commandTable.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

for (const name of ["pause", "poll", "resume", "setup", "status", "waiting"]) {
    test(`${name} refuses an argument, because it knows none`, async (t) => {
        const { context, remove, terminal } = await createCommandWorld();
        t.after(remove);

        const exitCode = await runCommand([name, "--help"], context);

        assert.equal(exitCode, EXIT_CODES.usage);
        assert.deepEqual(terminal.printed, [`unknown argument '--help'. Usage: ${name}`]);
    });
}

test("a poll with an unknown argument looks in no repo", async (t) => {
    const { context, openedRepositories, remove } = await createCommandWorld();
    t.after(remove);

    await runCommand(["poll", "--dry-run"], context);

    assert.deepEqual(openedRepositories, []);
});

test("pause with an unknown argument pauses nothing", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);

    await runCommand(["pause", "--help"], context);

    const state = await context.stateStore.load();
    assert.deepEqual(state.isOk && [state.value.isPaused], [false]);
});

test("a command that takes arguments still gets them", async (t) => {
    const { context, openedRepositories, remove } = await createCommandWorld();
    t.after(remove);

    await runCommand(["review", "core", "12"], context);

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});
