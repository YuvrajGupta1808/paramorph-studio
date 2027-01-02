import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewerSettings } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { failOnDiskError } from "../../utils/diskError.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../utils/result.ts";
import { COMMAND_FOLDER, COMMAND_NAME, type ReviewerPaths } from "../../utils/reviewerPaths.ts";
import type { Terminal } from "../../utils/terminal.ts";
import { readJsonFile, writeJsonFile } from "../state/jsonFile.ts";
import { isAppId, loadSettings, saveSettings } from "../state/settingsStore.ts";
import { buildAppRegistrationLink } from "./appRegistrationLink.ts";
import { mergeDenyRules } from "./claudeDenyRules.ts";
import { installCopy, isInsideInstall } from "./installCopy.ts";
import { type AppKeyStore, isPrivateKey } from "./keychain.ts";
import type { LaunchAgentControl } from "./launchAgent.ts";
import { linkCommand } from "./linkCommand.ts";

/** What setup uses. */
export interface SetupServices {
    /** PARAMORPH_REVIEWER_APP_ID. */
    appIdFromEnvironment: string | undefined;
    claudeSettingsFile: string;
    /** Builds the access to one repo on GitHub with the settings that setup has just saved. */
    createGateway: (settings: ReviewerSettings, repository: RepositoryIdentity) => ReviewGateway;
    /** Finds a program by its name. Gives its absolute path, or null when it is not on the PATH. */
    findCommand: (name: string) => Promise<string | null>;
    keyStore: AppKeyStore;
    launchAgent: LaunchAgentControl;
    nodePath: string;
    nodeVersion: string;
    paths: ReviewerPaths;
    repositories: readonly RepositoryIdentity[];
    sourceDirectory: string;
    terminal: Terminal;
}

const MINIMUM_NODE_MAJOR = 24;
// What readKey reports for a key that is not there and for an entry that is not a private key.
const REPLACED_KEY_CATEGORIES: readonly ErrorCategory[] = ["invalid-input", "not-found"];
const SYSTEM_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const YES_PATTERN = /^y(es)?$/i;

function checkRuntime(services: SetupServices): Result<void> {
    const major = Number.parseInt(services.nodeVersion.split(".")[0] ?? "", 10);
    if (!(major >= MINIMUM_NODE_MAJOR)) {
        return fail("invalid-input", `setup needs Node ${MINIMUM_NODE_MAJOR} or later; this is Node ${services.nodeVersion}`);
    }
    if (isInsideInstall(services.sourceDirectory, services.paths.installDirectory)) {
        return fail("invalid-input", "run setup from the repo's reviewer/ folder, not from the installed copy");
    }
    return succeed(undefined);
}

async function resolveAppId(services: SetupServices): Promise<Result<string>> {
    if (services.appIdFromEnvironment !== undefined) {
        return isAppId(services.appIdFromEnvironment) ? succeed(services.appIdFromEnvironment) : fail("invalid-input", "PARAMORPH_REVIEWER_APP_ID must be the App's numeric ID");
    }
    const saved = await loadSettings(services.paths.settingsFile);
    if (saved.isOk) {
        return succeed(saved.value.appId);
    }
    if (saved.error.category === "unavailable") {
        return saved;
    }
    if (saved.error.category !== "not-found") {
        return fail("invalid-input", "the reviewer's settings file is damaged. Run setup again with PARAMORPH_REVIEWER_APP_ID=<the App ID>");
    }
    services.terminal.print("Create the private GitHub App first. This link opens GitHub's form already filled in:\n");
    services.terminal.print(`  ${buildAppRegistrationLink()}\n`);
    services.terminal.print("Then generate a private key on the App's page and install the App on these repos:");
    services.terminal.print(`  ${services.repositories.map((repository) => repository.name).join(", ")}\n`);
    services.terminal.print("Then run, in the same folder:");
    services.terminal.print("  PARAMORPH_REVIEWER_APP_ID=<the App ID> <node 24> main.ts setup");
    return fail("not-found", "no App ID yet");
}

async function askForKey(services: SetupServices): Promise<Result<string>> {
    const keyFile = await services.terminal.ask("Path of the App's private key (.pem) file: ");
    let privateKey: string;
    try {
        privateKey = await readFile(keyFile, "utf8");
    } catch {
        return fail("invalid-input", "that file could not be read");
    }
    return isPrivateKey(privateKey) ? succeed(privateKey) : fail("invalid-input", "that file is not a private key");
}

async function askYesOrNo(terminal: Terminal, question: string): Promise<boolean> {
    return YES_PATTERN.test(await terminal.ask(`${question} [y/N] `));
}

// A key can be good and still be the wrong one, for example after a new App or a new key, so the owner may replace it.
async function needsNewKey({ keyStore, terminal }: SetupServices): Promise<Result<boolean>> {
    const storedKey = await keyStore.readKey();
    if (storedKey.isOk) {
        return succeed(await askYesOrNo(terminal, "The App key is already in the Keychain. Replace it with another one?"));
    }
    // Any other failure says nothing about the key, which may be there and be good.
    return REPLACED_KEY_CATEGORIES.includes(storedKey.error.category) ? succeed(true) : storedKey;
}

async function storeKeyIfNeeded(services: SetupServices): Promise<Result<void>> {
    const isNeeded = await needsNewKey(services);
    if (!isNeeded.isOk) {
        return isNeeded;
    }
    if (!isNeeded.value) {
        return succeed(undefined);
    }
    const newKey = await askForKey(services);
    if (!newKey.isOk) {
        return newKey;
    }
    const stored = await services.keyStore.storeKey(newKey.value);
    if (stored.isOk) {
        services.terminal.print("The key is in the Keychain. Delete the .pem file now: the reviewer never reads it again.");
    }
    return stored;
}

async function reportInstallations(services: SetupServices, settings: ReviewerSettings): Promise<void> {
    for (const repository of services.repositories) {
        const source = await services.createGateway(settings, repository).readFetchSource();
        const state = source.isOk ? "installed" : `not reachable (${source.error.message})`;
        services.terminal.print(`  ${repository.name}: ${state}`);
    }
}

async function addDenyRules(services: SetupServices): Promise<Result<void>> {
    const current = await readJsonFile(services.claudeSettingsFile);
    if (!current.isOk) {
        return fail("invalid-input", "~/.claude/settings.json is not valid JSON");
    }
    const merged = mergeDenyRules(current.value);
    if (!merged.isOk) {
        return merged;
    }
    await writeJsonFile(services.claudeSettingsFile, merged.value.settings);
    services.terminal.print(`Added ${merged.value.addedRules.length} deny rule(s).`);
    return succeed(undefined);
}

async function offerDenyRules(services: SetupServices): Promise<Result<void>> {
    if (!(await askYesOrNo(services.terminal, `Add Claude Code deny rules for "${COMMAND_NAME} accept" and for reading the App key to ~/.claude/settings.json?`))) {
        return succeed(undefined);
    }
    return failOnDiskError(() => addDenyRules(services), "~/.claude/settings.json");
}

async function installAgent(services: SetupServices, settings: ReviewerSettings): Promise<Result<void>> {
    const entryFile = await installCopy({
        installDirectory: services.paths.installDirectory,
        launcherFile: services.paths.launcherFile,
        nodePath: settings.nodePath,
        sourceDirectory: services.sourceDirectory,
    });
    return services.launchAgent.install(services.paths.launchAgentFile, {
        entryFile,
        label: services.paths.launchAgentLabel,
        logFile: services.paths.logFile,
        nodePath: settings.nodePath,
        path: `${dirname(settings.claudePath)}:${SYSTEM_PATH}`,
        workingDirectory: services.paths.installDirectory,
    });
}

async function installCommand({ findCommand, paths, terminal }: SetupServices): Promise<void> {
    const linked = await linkCommand(paths.commandFile, paths.launcherFile);
    if (!linked.isOk) {
        terminal.print(`The command ${COMMAND_NAME} could not be put in ~/${COMMAND_FOLDER}: ${linked.error.message}. Fix that and run setup again.`);
        return;
    }
    const foundFile = await findCommand(COMMAND_NAME);
    const isFound = foundFile === paths.commandFile || foundFile === paths.launcherFile;
    terminal.print(isFound ? `Run it from any folder, for example: ${COMMAND_NAME} status` : `To run ${COMMAND_NAME} from any folder, put ~/${COMMAND_FOLDER} first on your PATH.`);
}

async function findTools(services: SetupServices, appId: string): Promise<Result<ReviewerSettings>> {
    const claudePath = await services.findCommand("claude");
    const gitPath = await services.findCommand("git");
    if (claudePath === null || gitPath === null) {
        return fail("not-found", "setup needs claude and git on the PATH");
    }
    return succeed({ appId, claudePath, gitPath, nodePath: services.nodePath });
}

/**
 * Sets the reviewer up, or updates it: checks Node, finds the App, stores its key in the
 * Keychain, saves the settings, copies the program out of the repo, installs the LaunchAgent and
 * the short command, and offers Claude Code deny rules. Only setup installs or updates the LaunchAgent.
 * @param services The terminal, the stores and the tools.
 * @returns Success, or the first failure. A short command that cannot be linked is only printed, because the reviewer works without it.
 */
export async function setupReviewer(services: SetupServices): Promise<Result<void>> {
    const runtime = checkRuntime(services);
    const appId = runtime.isOk ? await resolveAppId(services) : runtime;
    if (!appId.isOk) {
        return appId;
    }
    const key = await storeKeyIfNeeded(services);
    const settings = key.isOk ? await findTools(services, appId.value) : key;
    if (!settings.isOk) {
        return settings;
    }
    const saved = await saveSettings(services.paths.settingsFile, settings.value);
    if (!saved.isOk) {
        return saved;
    }
    services.terminal.print("Where the App can reach:");
    await reportInstallations(services, settings.value);
    const installed = await failOnDiskError(() => installAgent(services, settings.value), "the installed copy or the LaunchAgent");
    if (!installed.isOk) {
        return installed;
    }
    services.terminal.print("Installed. It polls every 2 minutes.");
    await installCommand(services);
    return offerDenyRules(services);
}
