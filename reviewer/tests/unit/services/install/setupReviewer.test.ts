import assert from "node:assert/strict";
import { mkdir, mkdtemp, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import type { CommandContext } from "../../../../routes/commandContext.ts";
import { setupReviewer } from "../../../../services/install/setupReviewer.ts";
import { aRepository } from "../../../fakes/builders.ts";
import { aCommandWorld } from "../../../fakes/fakeCommandContext.ts";

test("setup without an App ID names the repos to install the App on", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);

    const outcome = await setupReviewer({
        appIdFromEnvironment: undefined,
        claudeSettingsFile: "/unused/settings.json",
        findCommand: async () => null,
        gatewayFor: () => world.gateway,
        keyStore: context.keyStore,
        launchAgent: context.launchAgent,
        nodePath: "/node",
        nodeVersion: "24.0.0",
        paths: context.paths,
        repositories: [aRepository({ name: "paramorph-core" }), aRepository({ name: "paramorph-server" })],
        sourceDirectory: context.sourceDirectory,
        terminal,
    });

    assert.equal(outcome.isOk, false);
    assert.ok(terminal.printed.includes("  paramorph-core, paramorph-server\n"));
});

/** @returns The folder of a program that setup can copy. */
async function aSourceDirectory(t: TestContext): Promise<string> {
    const source = await mkdtemp(join(tmpdir(), "reviewer-setup-test-"));
    t.after(() => rm(source, { force: true, recursive: true }));
    await Promise.all(["models", "routes", "services", "utils"].map((folder) => mkdir(join(source, folder))));
    await Promise.all(["main.ts", "package.json"].map((file) => writeFile(join(source, file), "")));
    return source;
}

/** @returns What a finished setup printed, and its context. On its PATH the command is found at the place that findCommandFile gives. */
async function runSetup(t: TestContext, findCommandFile: (context: CommandContext) => string | null, prepare: (context: CommandContext) => Promise<void> = async () => {}): Promise<{ context: CommandContext; printed: string }> {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    await prepare(context);
    const outcome = await setupReviewer({
        appIdFromEnvironment: "424242",
        claudeSettingsFile: "/unused/settings.json",
        findCommand: async (name) => (name === "claude-reviewer" ? findCommandFile(context) : `/tools/${name}`),
        gatewayFor: () => world.gateway,
        keyStore: context.keyStore,
        launchAgent: context.launchAgent,
        nodePath: "/node",
        nodeVersion: "24.0.0",
        paths: context.paths,
        repositories: [aRepository()],
        sourceDirectory: await aSourceDirectory(t),
        terminal,
    });
    assert.ok(outcome.isOk);
    return { context, printed: terminal.printed.join("\n") };
}

test("setup links the short command to the launcher", async (t) => {
    const { context } = await runSetup(t, ({ paths }) => paths.commandFile);

    assert.equal(await readlink(context.paths.commandFile), context.paths.launcherFile);
});

test("setup shows the short command and no folder of the owner", async (t) => {
    const { context, printed } = await runSetup(t, ({ paths }) => paths.commandFile);

    assert.match(printed, /^Run it from any folder, for example: claude-reviewer status$/m);
    assert.ok(!printed.includes(dirname(dirname(dirname(context.paths.commandFile)))));
    assert.doesNotMatch(printed, /Library/);
});

for (const [situation, foundFile] of [
    ["is not found", null],
    ["is another program", "/another/claude-reviewer"],
] as const) {
    test(`setup says what to change when the command on the PATH ${situation}`, async (t) => {
        const { printed } = await runSetup(t, () => foundFile);

        assert.match(printed, /^To run claude-reviewer from any folder, put ~\/\.local\/bin first on your PATH\.$/m);
    });
}

test("setup finishes and says so when another program has the command's name", async (t) => {
    const { printed } = await runSetup(
        t,
        ({ paths }) => paths.commandFile,
        async ({ paths }) => {
            await mkdir(dirname(paths.commandFile), { recursive: true });
            await writeFile(paths.commandFile, "another program");
        },
    );

    assert.match(printed, /^The command claude-reviewer could not be put in ~\/\.local\/bin: another program already has that name there\.$/m);
});
