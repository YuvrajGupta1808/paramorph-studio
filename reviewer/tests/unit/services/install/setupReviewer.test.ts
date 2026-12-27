import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { REVIEWER_DENY_RULES } from "../../../../services/install/claudeDenyRules.ts";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { setupReviewer, type SetupServices } from "../../../../services/install/setupReviewer.ts";
import { fail, type Result } from "../../../../utils/result.ts";
import type { ReviewerPaths } from "../../../../utils/reviewerPaths.ts";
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

/** @returns The folder of a program that setup can copy. */
async function aSourceDirectory(t: TestContext): Promise<string> {
    const source = await mkdtemp(join(tmpdir(), "reviewer-setup-test-"));
    t.after(() => rm(source, { force: true, recursive: true }));
    await Promise.all(["models", "routes", "services", "utils"].map((folder) => mkdir(join(source, folder))));
    await Promise.all(["main.ts", "package.json"].map((file) => writeFile(join(source, file), "")));
    return source;
}

/** What one run of setup meets. */
interface SetupSituation {
    /** Undefined when PARAMORPH_REVIEWER_APP_ID is not set. */
    appId?: string | undefined;
    /** What the owner answers to the question about deny rules. */
    denyRulesAnswer?: string;
    /** Where the PATH has the command. */
    findCommandFile?: (paths: ReviewerPaths) => string | null;
    /** Changes the Mac before setup runs. */
    prepare?: (paths: ReviewerPaths, claudeSettingsFile: string) => Promise<void>;
}

/** What one run of setup left. */
interface SetupRun {
    claudeSettingsFile: string;
    outcome: Result<void>;
    paths: ReviewerPaths;
    printed: string;
}

/** @returns What setup did in a new temporary home. */
async function runSetup(t: TestContext, situation: SetupSituation = {}): Promise<SetupRun> {
    const { appId, denyRulesAnswer = "", findCommandFile = ({ commandFile }: ReviewerPaths) => commandFile, prepare = async () => {} } = { appId: APP_ID, ...situation };
    const commandWorld = await aCommandWorld();
    t.after(commandWorld.remove);
    const { context: { paths }, terminal } = commandWorld;
    const claudeSettingsFile = join(dirname(paths.settingsFile), "claude-settings.json");
    await prepare(paths, claudeSettingsFile);
    terminal.answers = [denyRulesAnswer];
    const outcome = await setupReviewer(
        setupServicesOf(commandWorld, {
            appIdFromEnvironment: appId,
            claudeSettingsFile,
            findCommand: async (name) => (name === "claude-reviewer" ? findCommandFile(paths) : `/tools/${name}`),
            keyStore: aKeychainWith({ standardOutput: `${ENCODED_KEY}\n` }).keyStore,
            sourceDirectory: await aSourceDirectory(t),
        }),
    );
    return { claudeSettingsFile, outcome, paths, printed: terminal.printed.join("\n") };
}

/** Puts a folder where a file belongs, so that the file cannot be read. */
async function blockFile(file: string): Promise<void> {
    await mkdir(file, { recursive: true });
}

test("setup links the short command to the launcher", async (t) => {
    const { paths } = await runSetup(t);

    assert.equal(await readlink(paths.commandFile), paths.launcherFile);
});

test("setup shows the short command and no folder of the owner", async (t) => {
    const { paths, printed } = await runSetup(t);

    assert.match(printed, /^Run it from any folder, for example: claude-reviewer status$/m);
    assert.ok(!printed.includes(dirname(dirname(dirname(paths.commandFile)))));
    assert.doesNotMatch(printed, /Library/);
});

test("setup counts the command as found when the launcher's own folder is on the PATH", async (t) => {
    const { printed } = await runSetup(t, { findCommandFile: ({ launcherFile }) => launcherFile });

    assert.match(printed, /^Run it from any folder, for example: claude-reviewer status$/m);
});

for (const [situation, foundFile] of [
    ["is not found", null],
    ["is another program", "/another/claude-reviewer"],
] as const) {
    test(`setup says what to change when the command on the PATH ${situation}`, async (t) => {
        const { printed } = await runSetup(t, { findCommandFile: () => foundFile });

        assert.match(printed, /^To run claude-reviewer from any folder, put ~\/\.local\/bin first on your PATH\.$/m);
    });
}

test("setup finishes and says what to do when another program has the command's name", async (t) => {
    const { outcome, printed } = await runSetup(t, {
        prepare: async ({ commandFile }) => {
            await mkdir(dirname(commandFile), { recursive: true });
            await writeFile(commandFile, "another program");
        },
    });

    assert.ok(outcome.isOk);
    assert.match(printed, /^The command claude-reviewer could not be put in ~\/\.local\/bin: another program already has that name there\. Fix that and run setup again\.$/m);
});

test("setup writes the deny rules when the owner answers yes", async (t) => {
    const { claudeSettingsFile } = await runSetup(t, { denyRulesAnswer: "y" });

    assert.deepEqual(JSON.parse(await readFile(claudeSettingsFile, "utf8")), { permissions: { deny: REVIEWER_DENY_RULES } });
});

test("setup leaves the Claude Code settings alone without a yes", async (t) => {
    const { claudeSettingsFile } = await runSetup(t);

    await assert.rejects(readFile(claudeSettingsFile), { code: "ENOENT" });
});

test("setup says how many deny rules it added", async (t) => {
    const { printed } = await runSetup(t, { denyRulesAnswer: "y" });

    assert.match(printed, new RegExp(`^Added ${REVIEWER_DENY_RULES.length} deny rule\\(s\\)\\.$`, "m"));
});

test("setup stops without a path when the Claude Code settings cannot be read", async (t) => {
    const { outcome } = await runSetup(t, { denyRulesAnswer: "y", prepare: (_paths, claudeSettingsFile) => blockFile(claudeSettingsFile) });

    assert.equal(!outcome.isOk && outcome.error.message, "~/.claude/settings.json cannot be used (EISDIR)");
});

test("setup names the Claude Code settings of the home folder when they are not valid JSON", async (t) => {
    const { outcome } = await runSetup(t, {
        denyRulesAnswer: "y",
        prepare: async (_paths, claudeSettingsFile) => {
            await mkdir(dirname(claudeSettingsFile), { recursive: true });
            await writeFile(claudeSettingsFile, "{");
        },
    });

    assert.equal(!outcome.isOk && outcome.error.message, "~/.claude/settings.json is not valid JSON");
});

test("setup without an App ID stops at settings that cannot be read, and does not ask for a new App", async (t) => {
    const { outcome, printed } = await runSetup(t, { appId: undefined, prepare: ({ settingsFile }) => blockFile(settingsFile) });

    assert.equal(!outcome.isOk && outcome.error.message, "the reviewer's settings file cannot be used (EISDIR)");
    assert.equal(printed, "");
});

test("setup without an App ID says that damaged settings need the App ID, and does not ask for a new App", async (t) => {
    const { outcome, printed } = await runSetup(t, {
        appId: undefined,
        prepare: async ({ settingsFile }) => {
            await mkdir(dirname(settingsFile), { recursive: true });
            await writeFile(settingsFile, "{");
        },
    });

    assert.equal(!outcome.isOk && outcome.error.message, "the reviewer's settings file is damaged. Run setup again with PARAMORPH_REVIEWER_APP_ID=<the App ID>");
    assert.equal(printed, "");
});

test("setup names the settings file when it cannot save the settings", async (t) => {
    const { outcome } = await runSetup(t, { prepare: ({ settingsFile }) => blockFile(settingsFile) });

    // Linux and macOS give this case different codes.
    assert.match(outcome.isOk ? "" : outcome.error.message, /^the reviewer's settings file cannot be used \(E[A-Z]+\)$/);
});
