import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { runCommand } from "../../../routes/commandTable.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

const USAGE_OF_EVERY_COMMAND = `Usage: claude-reviewer <command>
  accept <repo> <number>
  pause
  poll
  resume
  review <repo> <number> [--dry-run]
  setup
  status
  waiting`;

// "constructor" is a name that every object has, also the table of commands.
for (const commandLine of [[], ["approve"], ["constructor"]]) {
    test(`'${commandLine.join(" ")}' is no command and gets the usage of every command`, async (t) => {
        const { context, remove, terminal } = await createCommandWorld();
        t.after(remove);

        const exitCode = await runCommand(commandLine, context);

        assert.equal(exitCode, EXIT_CODES.usage);
        assert.deepEqual(terminal.printed, [USAGE_OF_EVERY_COMMAND]);
    });
}

test("the exit code of a command that works is given back", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);

    const exitCode = await runCommand(["pause"], context);

    assert.equal(exitCode, EXIT_CODES.success);
});

test("the exit code of a command that fails is given back", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);

    // The fake GitHub has no pull request 12, so the review fails.
    const exitCode = await runCommand(["review", "core", "12"], context);

    assert.equal(exitCode, EXIT_CODES.failure);
});
