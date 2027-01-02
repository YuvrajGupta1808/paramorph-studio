import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { setupCommand } from "../../../routes/setupCommand.ts";
import { AppKeyStore } from "../../../services/install/keychain.ts";
import { buildDiskError, buildProcessOutcome, TEST_PRIVATE_KEY_PEM } from "../../fakes/builders.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

const PROGRAM_MODE = 0o755;

test("setup that cannot copy the program stops without showing a path", async (t) => {
    const { context, remove, terminal } = await createCommandWorld();
    t.after(remove);
    const toolsDirectory = await mkdtemp(join(tmpdir(), "reviewer-tools-test-"));
    t.after(() => rm(toolsDirectory, { force: true, recursive: true }));
    await Promise.all(["claude", "git"].map((name) => writeFile(join(toolsDirectory, name), "", { mode: PROGRAM_MODE })));
    const encodedKey = Buffer.from(TEST_PRIVATE_KEY_PEM).toString("base64");
    const keyStore = new AppKeyStore(async () => buildProcessOutcome({ standardOutput: encodedKey }), {});

    // The fake context's source folder does not exist, so the copy fails.
    const exitCode = await setupCommand.run([], { ...context, environment: { PARAMORPH_REVIEWER_APP_ID: "424242", PATH: toolsDirectory }, keyStore });

    assert.equal(exitCode, EXIT_CODES.failure);
    assert.equal(terminal.printed.at(-1), "Setup stopped: the installed copy or the LaunchAgent cannot be used (ENOENT).");
});

test("a disk error that no step of setup expects shows no path", async (t) => {
    const { context, remove, terminal } = await createCommandWorld();
    t.after(remove);
    const keyStore = new AppKeyStore(() => Promise.reject(buildDiskError("EACCES")), {});

    const exitCode = await setupCommand.run([], { ...context, environment: { PARAMORPH_REVIEWER_APP_ID: "424242" }, keyStore });

    assert.equal(exitCode, EXIT_CODES.failure);
    assert.deepEqual(terminal.printed, ["Setup stopped: a file or folder that setup needs cannot be used (EACCES)."]);
});
