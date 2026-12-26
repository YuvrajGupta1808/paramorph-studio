import assert from "node:assert/strict";
import { test } from "node:test";
import { pauseCommand } from "../../../routes/pauseCommands.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("pause says that running reviews finish", async (t) => {
    const { context, remove, terminal } = await aCommandWorld();
    t.after(remove);

    await pauseCommand.run([], context);

    assert.deepEqual(terminal.printed, ["Paused: no new review starts until resume, and running reviews finish. review and accept still work."]);
});
