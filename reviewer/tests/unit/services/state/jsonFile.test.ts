import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readJsonFile } from "../../../../services/state/jsonFile.ts";

test("the failure for a damaged file does not show its path", async (t) => {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-json-test-"));
    t.after(() => rm(homeDirectory, { force: true, recursive: true }));
    const settingsFile = join(homeDirectory, "settings.json");
    await writeFile(settingsFile, "{");

    const value = await readJsonFile(settingsFile);

    assert.equal(!value.isOk && value.error.message, "the file is not valid JSON");
});
