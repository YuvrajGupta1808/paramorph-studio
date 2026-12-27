import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewerSettings } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../utils/result.ts";
import type { ReviewerPaths } from "../../utils/reviewerPaths.ts";
import type { Terminal } from "../../utils/terminal.ts";
import { readJsonFile, writeJsonFile } from "../state/jsonFile.ts";
import { isAppId, loadSettings, saveSettings } from "../state/settingsStore.ts";
import { appRegistrationLink } from "./appRegistrationLink.ts";
import { mergeDenyRules } from "./claudeDenyRules.ts";
import { installCopy, isInsideInstall } from "./installCopy.ts";
import { type AppKeyStore, isPrivateKey } from "./keychain.ts";
import type { LaunchAgentControl } from "./launchAgent.ts";

/** What setup uses. */
export interface SetupServices {
    /** PARAMORPH_REVIEWER_APP_ID. */
    appIdFromEnvironment: string | undefined;
    claudeSettingsFile: string;
    findCommand: (name: string) => Promise<string | null>;
    gatewayFor: (settings: ReviewerSettings, repository: RepositoryIdentity) => ReviewGateway;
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
    services.terminal.print("Create the private GitHub App first. This link opens GitHub's form already filled in:\n");
    services.terminal.print(`  ${appRegistrationLink()}\n`);
    services.terminal.print("Then generate a private key on the App's page and install the App on these repos:");
    services.terminal.print(`  ${services.repositories.map((repository) => repository.name).join(", ")}\n`);
    services.terminal.print("Then run:");
    services.terminal.print("  PARAMORPH_REVIEWER_APP_ID=<the App ID> <node 24> reviewer/main.ts setup");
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

async function storeKeyUnlessUsable(services: SetupServices): Promise<Result<void>> {
    const storedKey = await services.keyStore.readKey();
    if (storedKey.isOk) {
        services.terminal.print("The App key is already in the Keychain.");
        return succeed(undefined);
    }
    // Any other failure says nothing about the key, which may be there and be good.
    if (!REPLACED_KEY_CATEGORIES.includes(storedKey.error.category)) {
        return storedKey;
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
        const source = await services.gatewayFor(settings, repository).readFetchSource();
        const state = source.isOk ? "installed" : `not reachable (${source.error.message})`;
        services.terminal.print(`  ${repository.name}: ${state}`);
    }
}

async function offerDenyRules(services: SetupServices): Promise<Result<void>> {
    const answer = await services.terminal.ask("Add Claude Code deny rules for \"reviewer accept\" and for reading the App key to ~/.claude/settings.json? [y/N] ");
    if (!YES_PATTERN.test(answer)) {
        return succeed(undefined);
    }
    const current = await readJsonFile(services.claudeSettingsFile);
    if (!current.isOk) {
        return current;
    }
    const merged = mergeDenyRules(current.value);
    if (!merged.isOk) {
        return merged;
    }
    await writeJsonFile(services.claudeSettingsFile, merged.value.settings);
    services.terminal.print(`Added ${merged.value.addedRules.length} deny rule(s).`);
    return succeed(undefined);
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
 * Keychain, saves the settings, copies the program out of the repo, installs the LaunchAgent
 * and offers Claude Code deny rules. Only setup installs or updates the LaunchAgent.
 * @param services The terminal, the stores and the tools.
 * @returns Success, or the first failure.
 */
export async function setupReviewer(services: SetupServices): Promise<Result<void>> {
    const runtime = checkRuntime(services);
    const appId = runtime.isOk ? await resolveAppId(services) : runtime;
    if (!appId.isOk) {
        return appId;
    }
    const key = await storeKeyUnlessUsable(services);
    const settings = key.isOk ? await findTools(services, appId.value) : key;
    if (!settings.isOk) {
        return settings;
    }
    await saveSettings(services.paths.settingsFile, settings.value);
    services.terminal.print("Where the App can reach:");
    await reportInstallations(services, settings.value);
    const installed = await installAgent(services, settings.value);
    if (!installed.isOk) {
        return installed;
    }
    services.terminal.print(`Installed in ${services.paths.installDirectory}. It polls every 2 minutes; the log is ${services.paths.logFile}.`);
    services.terminal.print(`Run it by hand with ${services.paths.launcherFile}, or add ${join(services.paths.applicationDirectory, "bin")} to your PATH.`);
    return offerDenyRules(services);
}
