import assert from "node:assert/strict";
import { test } from "node:test";
import { statusCommand } from "../../../routes/statusCommand.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("status prints that nothing waits for Claude when no wait is saved", async (t) => {
    const { context, remove, terminal } = await createCommandWorld();
    t.after(remove);

    await statusCommand.run([], context);

    assert.match(terminal.printed.join("\n"), /^Waiting for Claude until: not waiting$/m);
});
