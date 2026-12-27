import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { runCommand } from "../../../routes/commandTable.ts";
import { setupCommand } from "../../../routes/setupCommand.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

// setup never runs here: if the refusal were lost, it would change the Mac that runs the tests.
test("the usage of setup names no argument, which makes runCommand refuse one", () => {
    assert.equal(setupCommand.usage, "setup");
});

for (const name of ["pause", "poll", "resume", "status", "waiting"]) {
    test(`${name} refuses an argument, because it knows none`, async (t) => {
        const { context, remove, terminal } = await aCommandWorld();
        t.after(remove);

        const exitCode = await runCommand([name, "--help"], context);

        assert.equal(exitCode, EXIT_CODES.usage);
        assert.deepEqual(terminal.printed, [`unknown argument '--help'. Usage: ${name}`]);
    });
}

test("a poll with an unknown argument looks in no repo", async (t) => {
    const { context, openedRepositories, remove } = await aCommandWorld();
    t.after(remove);

    await runCommand(["poll", "--dry-run"], context);

    assert.deepEqual(openedRepositories, []);
});

test("pause with an unknown argument pauses nothing", async (t) => {
    const { context, remove } = await aCommandWorld();
    t.after(remove);

    await runCommand(["pause", "--help"], context);

    const state = await context.stateStore.load();
    assert.equal(state.isOk && state.value.paused, false);
});

test("a command that takes arguments still gets them", async (t) => {
    const { context, openedRepositories, remove } = await aCommandWorld();
    t.after(remove);

    await runCommand(["review", "core", "12"], context);

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});
