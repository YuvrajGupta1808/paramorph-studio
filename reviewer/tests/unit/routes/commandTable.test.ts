import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { runCommand } from "../../../routes/commandTable.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

// "constructor" is a name that every object has, also the table of commands.
for (const commandLine of [[], ["approve"], ["constructor"]]) {
    test(`'${commandLine.join(" ")}' is no command and gets the usage of every command`, async (t) => {
        const { context, remove, terminal } = await aCommandWorld();
        t.after(remove);

        const exitCode = await runCommand(commandLine, context);

        assert.equal(exitCode, EXIT_CODES.usage);
        assert.match(terminal.printed.join("\n"), /\n {2}accept <repo> <number>\n[\s\S]*\n {2}review <repo> <number> \[--dry-run\]\n/);
    });
}

test("a command gets the arguments after its name", async (t) => {
    const { context, openedRepositories, remove } = await aCommandWorld();
    t.after(remove);

    await runCommand(["review", "core", "12"], context);

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});

test("the exit code of a command is given back", async (t) => {
    const { context, remove } = await aCommandWorld();
    t.after(remove);

    const exitCode = await runCommand(["pause"], context);

    assert.equal(exitCode, EXIT_CODES.success);
});
