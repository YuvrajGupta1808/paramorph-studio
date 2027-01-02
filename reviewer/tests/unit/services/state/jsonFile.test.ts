import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readJsonFile, writeJsonFile } from "../../../../services/state/jsonFile.ts";

test("the failure for a damaged file does not show its path", async (t) => {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-json-test-"));
    t.after(() => rm(homeDirectory, { force: true, recursive: true }));
    const settingsFile = join(homeDirectory, "settings.json");
    await writeFile(settingsFile, "{");

    const value = await readJsonFile(settingsFile);

    assert.equal(!value.isOk && value.error.message, "the file is not valid JSON");
});

test("writing to a link changes the file it points to and keeps the link", async (t) => {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-json-test-"));
    t.after(() => rm(homeDirectory, { force: true, recursive: true }));
    const sharedFile = join(homeDirectory, "shared.json");
    const linkedFile = join(homeDirectory, "settings.json");
    await writeFile(sharedFile, "{}");
    await symlink(sharedFile, linkedFile);

    await writeJsonFile(linkedFile, { isShared: true });

    assert.equal((await lstat(linkedFile)).isSymbolicLink(), true);
    assert.deepEqual(JSON.parse(await readFile(sharedFile, "utf8")), { isShared: true });
});

test("writing to a link whose file is not there yet makes the file and keeps the link", async (t) => {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-json-test-"));
    t.after(() => rm(homeDirectory, { force: true, recursive: true }));
    const linkedFile = join(homeDirectory, "settings.json");
    await symlink(join("shared", "settings.json"), linkedFile);

    await writeJsonFile(linkedFile, { isShared: true });

    assert.equal((await lstat(linkedFile)).isSymbolicLink(), true);
    assert.deepEqual(JSON.parse(await readFile(join(homeDirectory, "shared", "settings.json"), "utf8")), { isShared: true });
});

test("a relative link counts from the real folder when its own folder is a link", async (t) => {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-json-test-"));
    t.after(() => rm(homeDirectory, { force: true, recursive: true }));
    await mkdir(join(homeDirectory, "dotfiles", "claude"), { recursive: true });
    await symlink(join("dotfiles", "claude"), join(homeDirectory, "claude"));
    await symlink(join("..", "shared", "settings.json"), join(homeDirectory, "claude", "settings.json"));

    await writeJsonFile(join(homeDirectory, "claude", "settings.json"), { isShared: true });

    assert.deepEqual(JSON.parse(await readFile(join(homeDirectory, "dotfiles", "shared", "settings.json"), "utf8")), { isShared: true });
});
