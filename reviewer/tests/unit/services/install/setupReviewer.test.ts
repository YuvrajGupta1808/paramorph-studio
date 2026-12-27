import assert from "node:assert/strict";
import { test } from "node:test";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { setupReviewer, type SetupServices } from "../../../../services/install/setupReviewer.ts";
import { fail } from "../../../../utils/result.ts";
import { aProcessOutcome, aRepository } from "../../../fakes/builders.ts";
import { aCommandWorld, type FakeCommandWorld } from "../../../fakes/fakeCommandContext.ts";

function setupServicesOf({ context, terminal, world }: FakeCommandWorld, overrides: Partial<SetupServices> = {}): SetupServices {
    return {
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
        ...overrides,
    };
}

test("setup without an App ID names the repos to install the App on", async (t) => {
    const commandWorld = await aCommandWorld();
    t.after(commandWorld.remove);

    const outcome = await setupReviewer(setupServicesOf(commandWorld));

    assert.equal(outcome.isOk, false);
    assert.ok(commandWorld.terminal.printed.includes("  paramorph-core, paramorph-server\n"));
});

test("setup stops without asking for a key file when the Keychain does not answer", async (t) => {
    const commandWorld = await aCommandWorld();
    t.after(commandWorld.remove);
    const keyStore = new AppKeyStore(async () => aProcessOutcome({ exitCode: null, isTimedOut: true }), {});

    const outcome = await setupReviewer(setupServicesOf(commandWorld, { appIdFromEnvironment: "424242", keyStore }));

    assert.deepEqual({ outcome, questions: commandWorld.terminal.questions }, { outcome: fail("timeout", "the Keychain did not answer within 30 seconds"), questions: [] });
});
