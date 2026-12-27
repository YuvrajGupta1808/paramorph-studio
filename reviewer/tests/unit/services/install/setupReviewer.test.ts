import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { setupReviewer, type SetupServices } from "../../../../services/install/setupReviewer.ts";
import { fail } from "../../../../utils/result.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";
import { aProcessOutcome, aRepository, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";
import { aCommandWorld, type FakeCommandWorld } from "../../../fakes/fakeCommandContext.ts";

const APP_ID = "424242";
const ENCODED_KEY = Buffer.from(TEST_PRIVATE_KEY_PEM).toString("base64");
// The first thing that setup does after the key, so these tests write no file outside a temporary folder.
const STOPPED_AFTER_KEY = fail("not-found", "setup needs claude and git on the PATH");

/** A Keychain that answers a search with this outcome, and keeps what security is told to save. */
function aKeychainWith(foundItem: Partial<ProcessOutcome>) {
    const savedInputs: string[] = [];
    const runProcess = async (request: ProcessRequest) => {
        if (request.arguments[0] === "find-generic-password") {
            return aProcessOutcome(foundItem);
        }
        savedInputs.push(request.input ?? "");
        return aProcessOutcome();
    };
    return { keyStore: new AppKeyStore(runProcess, {}), savedInputs };
}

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

    assert.deepEqual(outcome, fail("not-found", "no App ID yet"));
    assert.ok(commandWorld.terminal.printed.includes("  paramorph-core, paramorph-server\n"));
});

for (const [situation, foundItem, failure] of [
    ["does not answer in time", { exitCode: null, isTimedOut: true }, fail("timeout", "the Keychain did not answer within 30 seconds")],
    ["answers with an error", { exitCode: 36 }, fail("unavailable", "security could not look for the App key in the Keychain (exit code 36)")],
] as const) {
    test(`setup stops without asking for a key file when the Keychain ${situation}`, async (t) => {
        const commandWorld = await aCommandWorld();
        t.after(commandWorld.remove);
        const { keyStore } = aKeychainWith(foundItem);

        const outcome = await setupReviewer(setupServicesOf(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

        assert.deepEqual({ outcome, questions: commandWorld.terminal.questions }, { outcome: failure, questions: [] });
    });
}

test("setup keeps an App key that is in the Keychain and asks for none", async (t) => {
    const commandWorld = await aCommandWorld();
    t.after(commandWorld.remove);
    const { keyStore, savedInputs } = aKeychainWith({ standardOutput: `${ENCODED_KEY}\n` });

    const outcome = await setupReviewer(setupServicesOf(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

    const { printed, questions } = commandWorld.terminal;
    assert.deepEqual({ outcome, printed, questions, savedInputs }, { outcome: STOPPED_AFTER_KEY, printed: ["The App key is already in the Keychain."], questions: [], savedInputs: [] });
});

for (const [situation, foundItem] of [
    ["is missing", { exitCode: 44 }],
    ["is not a private key", { standardOutput: "bm90LWEta2V5\n" }],
] as const) {
    test(`setup asks once for the key file and saves its key when the App key ${situation}`, async (t) => {
        const commandWorld = await aCommandWorld();
        const keyDirectory = await mkdtemp(join(tmpdir(), "reviewer-setup-test-"));
        t.after(() => Promise.all([commandWorld.remove(), rm(keyDirectory, { force: true, recursive: true })]));
        const keyFile = join(keyDirectory, "app.pem");
        await writeFile(keyFile, TEST_PRIVATE_KEY_PEM);
        commandWorld.terminal.answers.push(keyFile);
        const { keyStore, savedInputs } = aKeychainWith(foundItem);

        const outcome = await setupReviewer(setupServicesOf(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

        const { questions } = commandWorld.terminal;
        assert.deepEqual([outcome, questions.length, savedInputs.map((input) => input.includes(` -w ${ENCODED_KEY}\n`))], [STOPPED_AFTER_KEY, 1, [true]]);
    });
}
