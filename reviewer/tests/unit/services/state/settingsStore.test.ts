import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { loadSettings, saveSettings } from "../../../../services/state/settingsStore.ts";
import { succeed } from "../../../../utils/result.ts";

const SAVED_SETTINGS = { appId: "424242", claudePath: "/claude", gitPath: "/git", nodePath: "/node" };

/** @returns A settings file with this text, in a new temporary folder. */
async function createSettingsFile(t: TestContext, text: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "reviewer-settings-test-"));
    t.after(() => rm(directory, { force: true, recursive: true }));
    const settingsFile = join(directory, "settings.json");
    await writeFile(settingsFile, text);
    return settingsFile;
}

test("a valid settings file gives its settings", async (t) => {
    const settingsFile = await createSettingsFile(t, JSON.stringify(SAVED_SETTINGS));

    const settings = await loadSettings(settingsFile);

    assert.deepEqual(settings, succeed(SAVED_SETTINGS));
});

test("a settings file that cannot be read is a failed result without its path", async (t) => {
    // A folder in the file's place: the disk refuses to read it as a file.
    const settingsFile = await mkdtemp(join(tmpdir(), "reviewer-settings-test-"));
    t.after(() => rm(settingsFile, { force: true, recursive: true }));

    const settings = await loadSettings(settingsFile);

    assert.equal(!settings.isOk && settings.error.message, "the reviewer's settings file cannot be used (EISDIR)");
});

for (const [situation, changes] of [
    ["no App ID", { appId: undefined }],
    ["a number as its App ID", { appId: 424242 }],
    ["a path that is not absolute", { gitPath: "git" }],
] as const) {
    test(`a settings file with ${situation} is damaged, and not missing`, async (t) => {
        const settingsFile = await createSettingsFile(t, JSON.stringify({ ...SAVED_SETTINGS, ...changes }));

        const settings = await loadSettings(settingsFile);

        assert.equal(!settings.isOk && settings.error.category, "invalid-input");
    });
}

test("a settings file that is not JSON says to run setup again", async (t) => {
    const settingsFile = await createSettingsFile(t, "{");

    const settings = await loadSettings(settingsFile);

    assert.equal(!settings.isOk && settings.error.message, "the reviewer's settings file is damaged. Run setup again.");
});

test("saved settings are read back", async (t) => {
    const settingsFile = await createSettingsFile(t, "{}");

    const saved = await saveSettings(settingsFile, SAVED_SETTINGS);

    assert.ok(saved.isOk);
    assert.deepEqual(await loadSettings(settingsFile), succeed(SAVED_SETTINGS));
});

test("settings that cannot be saved are a failed result without the path", async (t) => {
    // A file in the folder's place: the disk refuses to make the settings file inside it.
    const settingsFile = join(await createSettingsFile(t, "{}"), "settings.json");

    const saved = await saveSettings(settingsFile, SAVED_SETTINGS);

    assert.match(saved.isOk ? "" : saved.error.message, /^the reviewer's settings file cannot be used \(E[A-Z]+\)$/);
});

test("a missing settings file says to run setup", async () => {
    const settings = await loadSettings("/nonexistent/settings.json");

    assert.equal(!settings.isOk && settings.error.message, "the reviewer is not set up yet. Run setup.");
});
