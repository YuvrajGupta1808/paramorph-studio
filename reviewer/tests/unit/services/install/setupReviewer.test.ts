import assert from "node:assert/strict";
import { test } from "node:test";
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
