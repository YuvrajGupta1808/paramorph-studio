import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readJsonFile } from "../../../../services/state/jsonFile.ts";

test("a damaged file is named with its folder and not with the path to it", async (t) => {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-json-test-"));
    t.after(() => rm(homeDirectory, { force: true, recursive: true }));
    await mkdir(join(homeDirectory, ".claude"));
    const settingsFile = join(homeDirectory, ".claude", "settings.json");
    await writeFile(settingsFile, "{");

    const value = await readJsonFile(settingsFile);

    assert.equal(!value.isOk && value.error.message, ".claude/settings.json is not valid JSON");
});
