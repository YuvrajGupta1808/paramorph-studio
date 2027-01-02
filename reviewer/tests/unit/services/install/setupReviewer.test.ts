import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { REVIEWER_DENY_RULES } from "../../../../services/install/claudeDenyRules.ts";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { LaunchAgentControl } from "../../../../services/install/launchAgent.ts";
import { setupReviewer, type SetupServices } from "../../../../services/install/setupReviewer.ts";
import { loadSettings } from "../../../../services/state/settingsStore.ts";
import { fail, type Result, succeed } from "../../../../utils/result.ts";
import type { ReviewerPaths } from "../../../../utils/reviewerPaths.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";
import { buildProcessOutcome, buildRepository, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";
import { createCommandWorld, type FakeCommandWorld } from "../../../fakes/fakeCommandContext.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";

const APP_ID = "424242";
const ENCODED_KEY = Buffer.from(TEST_PRIVATE_KEY_PEM).toString("base64");
const REPLACE_KEY_QUESTION = "The App key is already in the Keychain. Replace it with another one? [y/N] ";
// The first thing that setup does after the key, so these tests write no file outside a temporary folder.
const STOPPED_AFTER_KEY = fail("not-found", "setup needs claude and git on the PATH");

/** A Keychain that answers a search with this outcome, and keeps what security is told to save. */
function createKeychainWith(foundItem: Partial<ProcessOutcome>) {
    const savedInputs: string[] = [];
    const runProcess = async (request: ProcessRequest) => {
        if (request.arguments[0] === "find-generic-password") {
            return buildProcessOutcome(foundItem);
        }
        savedInputs.push(request.input ?? "");
        return buildProcessOutcome();
    };
    return { keyStore: new AppKeyStore(runProcess, {}), savedInputs };
}

function buildSetupServices({ context, terminal, world }: FakeCommandWorld, overrides: Partial<SetupServices> = {}): SetupServices {
    return {
        appIdFromEnvironment: undefined,
        claudeSettingsFile: "/unused/settings.json",
        createGateway: () => world.gateway,
        findCommand: async () => null,
        keyStore: context.keyStore,
        launchAgent: context.launchAgent,
        nodePath: "/node",
        nodeVersion: "24.0.0",
        paths: context.paths,
        repositories: [buildRepository({ name: "paramorph-core" }), buildRepository({ name: "paramorph-server" })],
        sourceDirectory: context.sourceDirectory,
        terminal,
        ...overrides,
    };
}

test("setup without an App ID names the repos to install the App on", async (t) => {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);

    const outcome = await setupReviewer(buildSetupServices(commandWorld));

    assert.deepEqual(outcome, fail("not-found", "no App ID yet"));
    assert.ok(commandWorld.terminal.printed.includes("  paramorph-core, paramorph-server\n"));
    assert.equal(commandWorld.terminal.printed.at(-1), "  PARAMORPH_REVIEWER_APP_ID=<the App ID> <node 24> main.ts setup");
});

for (const [situation, foundItem, failure] of [
    ["does not answer in time", { exitCode: null, isTimedOut: true }, fail("timeout", "the Keychain did not answer within 30 seconds")],
    ["answers with an error", { exitCode: 36 }, fail("unavailable", "security could not look for the App key in the Keychain (exit code 36)")],
] as const) {
    test(`setup stops without asking for a key file when the Keychain ${situation}`, async (t) => {
        const commandWorld = await createCommandWorld();
        t.after(commandWorld.remove);
        const { keyStore } = createKeychainWith(foundItem);

        const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

        assert.deepEqual({ outcome, questions: commandWorld.terminal.questions }, { outcome: failure, questions: [] });
    });
}

test("setup keeps an App key that is in the Keychain when the owner does not replace it", async (t) => {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);
    const { keyStore, savedInputs } = createKeychainWith({ standardOutput: `${ENCODED_KEY}\n` });

    const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

    const { questions } = commandWorld.terminal;
    assert.deepEqual({ outcome, questions, savedInputs }, { outcome: STOPPED_AFTER_KEY, questions: [REPLACE_KEY_QUESTION], savedInputs: [] });
});

/** @returns The path of a new .pem file with this text. */
async function createKeyFile(t: TestContext, text: string): Promise<string> {
    const keyDirectory = await mkdtemp(join(tmpdir(), "reviewer-setup-test-"));
    t.after(() => rm(keyDirectory, { force: true, recursive: true }));
    const keyFile = join(keyDirectory, "app.pem");
    await writeFile(keyFile, text);
    return keyFile;
}

for (const [situation, foundItem, earlierAnswers] of [
    ["is missing", { exitCode: 44 }, []],
    ["is not a private key", { standardOutput: "bm90LWEta2V5\n" }, []],
    ["is there and the owner replaces it", { standardOutput: `${ENCODED_KEY}\n` }, ["y"]],
] as const) {
    test(`setup asks once for the key file and saves its key when the App key ${situation}`, async (t) => {
        const commandWorld = await createCommandWorld();
        t.after(commandWorld.remove);
        commandWorld.terminal.answers.push(...earlierAnswers, await createKeyFile(t, TEST_PRIVATE_KEY_PEM));
        const { keyStore, savedInputs } = createKeychainWith(foundItem);

        const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

        const fileQuestions = commandWorld.terminal.questions.filter((question) => question !== REPLACE_KEY_QUESTION);
        assert.deepEqual([outcome, fileQuestions.length, savedInputs.map((input) => input.includes(` -w ${ENCODED_KEY}\n`))], [STOPPED_AFTER_KEY, 1, [true]]);
    });
}

test("setup saves nothing from a file that is not a private key", async (t) => {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);
    commandWorld.terminal.answers.push(await createKeyFile(t, "not a key"));
    const { keyStore, savedInputs } = createKeychainWith({ exitCode: 44 });

    const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

    assert.deepEqual({ outcome, savedInputs }, { outcome: fail("invalid-input", "that file is not a private key"), savedInputs: [] });
});

test("setup saves nothing when the key file cannot be read", async (t) => {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);
    commandWorld.terminal.answers.push(join(tmpdir(), "reviewer-no-such-folder", "app.pem"));
    const { keyStore, savedInputs } = createKeychainWith({ exitCode: 44 });

    const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, keyStore }));

    assert.deepEqual({ outcome, savedInputs }, { outcome: fail("invalid-input", "that file could not be read"), savedInputs: [] });
});

test("setup stops before any question on a Node version that is too old", async (t) => {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);

    const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, nodeVersion: "22.20.0" }));

    assert.deepEqual([outcome, commandWorld.terminal.questions], [fail("invalid-input", "setup needs Node 24 or later; this is Node 22.20.0"), []]);
});

test("setup refuses to run from the installed copy", async (t) => {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);

    const outcome = await setupReviewer(buildSetupServices(commandWorld, { appIdFromEnvironment: APP_ID, sourceDirectory: commandWorld.context.paths.installDirectory }));

    assert.deepEqual(outcome, fail("invalid-input", "run setup from the repo's reviewer/ folder, not from the installed copy"));
});

/** @returns The folder of a program that setup can copy. */
async function createSourceDirectory(t: TestContext): Promise<string> {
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
    /** Builds GitHub's gateway for each repo that setup reports on. */
    createGateway?: SetupServices["createGateway"];
    /** Where the PATH has the command. */
    findCommandFile?: (paths: ReviewerPaths) => string | null;
    /** The exit code of launchctl's bootstrap. */
    loadExitCode?: number;
    /** Changes the Mac before setup runs. */
    prepare?: (paths: ReviewerPaths, claudeSettingsFile: string) => Promise<void>;
}

/** What one run of setup left. */
interface SetupRun {
    claudeSettingsFile: string;
    /** The launchctl commands, in order. */
    launchCommands: string[];
    outcome: Result<void>;
    paths: ReviewerPaths;
    printed: string;
}

/** @returns What setup did in a new temporary home. */
async function runSetup(t: TestContext, situation: SetupSituation = {}): Promise<SetupRun> {
    const { appId, denyRulesAnswer = "", findCommandFile = ({ commandFile }: ReviewerPaths) => commandFile, loadExitCode = 0, prepare = async () => {} } = { appId: APP_ID, ...situation };
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);
    const { context: { paths }, terminal } = commandWorld;
    const claudeSettingsFile = join(dirname(paths.settingsFile), "claude-settings.json");
    await prepare(paths, claudeSettingsFile);
    // The first answer keeps the key.
    terminal.answers = ["", denyRulesAnswer];
    const launchCommands: string[] = [];
    const runLaunchctl = async ({ arguments: [command = ""] }: ProcessRequest) => {
        launchCommands.push(command);
        return buildProcessOutcome({ exitCode: command === "bootstrap" ? loadExitCode : 0 });
    };
    const outcome = await setupReviewer(
        buildSetupServices(commandWorld, {
            appIdFromEnvironment: appId,
            claudeSettingsFile,
            ...(situation.createGateway === undefined ? {} : { createGateway: situation.createGateway }),
            findCommand: async (name) => (name === "claude-reviewer" ? findCommandFile(paths) : `/tools/${name}`),
            keyStore: createKeychainWith({ standardOutput: `${ENCODED_KEY}\n` }).keyStore,
            launchAgent: new LaunchAgentControl(runLaunchctl, 501, async () => {}),
            sourceDirectory: await createSourceDirectory(t),
        }),
    );
    return { claudeSettingsFile, launchCommands, outcome, paths, printed: terminal.printed.join("\n") };
}

/** Puts a folder where a file belongs, so that the file cannot be read. */
async function blockFile(file: string): Promise<void> {
    await mkdir(file, { recursive: true });
}

test("a whole setup saves the settings, installs the copy and loads the LaunchAgent", async (t) => {
    const { launchCommands, outcome, paths, printed } = await runSetup(t);

    assert.ok(outcome.isOk);
    assert.deepEqual(await loadSettings(paths.settingsFile), succeed({ appId: APP_ID, claudePath: "/tools/claude", gitPath: "/tools/git", nodePath: "/node" }));
    assert.deepEqual((await readdir(paths.installDirectory)).sort(), ["main.ts", "models", "package.json", "routes", "services", "utils"]);
    assert.match(await readFile(paths.launchAgentFile, "utf8"), /<string>poll<\/string>/);
    assert.deepEqual(launchCommands, ["bootout", "bootstrap"]);
    assert.match(printed, /^Installed\. It polls every 2 minutes\.$/m);
});

test("setup does not say that it is installed when launchd refuses the LaunchAgent", async (t) => {
    const { outcome, printed } = await runSetup(t, { loadExitCode: 5 });

    assert.deepEqual(outcome, fail("rejected", "launchctl bootstrap failed with exit code 5"));
    assert.doesNotMatch(printed, /Installed\./);
});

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

test("setup says for each repo whether the App reaches it", async (t) => {
    const reachable = new FakeGateway(buildRepository());
    const unreachable = new FakeGateway(buildRepository());
    unreachable.failures.set("readFetchSource", { category: "not-found", message: "no installation" });

    const { printed } = await runSetup(t, { createGateway: (_settings, repository) => (repository.name === "paramorph-core" ? reachable : unreachable) });

    assert.match(printed, /^ {2}paramorph-core: installed$/m);
    assert.match(printed, /^ {2}paramorph-server: not reachable \(no installation\)$/m);
});

test("setup refuses an App ID that is not a number", async (t) => {
    const { outcome } = await runSetup(t, { appId: "not-a-number" });

    assert.deepEqual(outcome, fail("invalid-input", "PARAMORPH_REVIEWER_APP_ID must be the App's numeric ID"));
});
