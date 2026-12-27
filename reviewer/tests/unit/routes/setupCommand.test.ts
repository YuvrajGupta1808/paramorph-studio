import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { setupCommand } from "../../../routes/setupCommand.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

const PROGRAM_MODE = 0o755;

test("setup that cannot copy the program stops without showing a path", async (t) => {
    const { context, remove, terminal } = await aCommandWorld();
    t.after(remove);
    const toolsDirectory = await mkdtemp(join(tmpdir(), "reviewer-tools-test-"));
    t.after(() => rm(toolsDirectory, { force: true, recursive: true }));
    await Promise.all(["claude", "git"].map((name) => writeFile(join(toolsDirectory, name), "", { mode: PROGRAM_MODE })));

    // The fake context's source folder does not exist, so the copy fails.
    const exitCode = await setupCommand.run([], { ...context, environment: { PARAMORPH_REVIEWER_APP_ID: "424242", PATH: toolsDirectory } });

    assert.equal(exitCode, EXIT_CODES.failure);
    assert.equal(terminal.printed.at(-1), "Setup stopped: the installed copy or the LaunchAgent cannot be used (ENOENT).");
});
