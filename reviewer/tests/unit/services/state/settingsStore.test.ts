import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadSettings } from "../../../../services/state/settingsStore.ts";

test("a settings file that cannot be read is a failed result without its path", async (t) => {
    // A folder in the file's place: the disk refuses to read it as a file.
    const settingsFile = await mkdtemp(join(tmpdir(), "reviewer-settings-test-"));
    t.after(() => rm(settingsFile, { force: true, recursive: true }));

    const settings = await loadSettings(settingsFile);

    assert.equal(!settings.isOk && settings.error.message, "the reviewer's settings file cannot be used (EISDIR)");
});

test("a missing settings file says to run setup", async () => {
    const settings = await loadSettings("/nonexistent/settings.json");

    assert.equal(!settings.isOk && settings.error.message, "the reviewer is not set up yet. Run setup.");
});
