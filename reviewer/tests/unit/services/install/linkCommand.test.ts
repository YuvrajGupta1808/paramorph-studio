import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { linkCommand } from "../../../../services/install/linkCommand.ts";

const READ_ONLY_MODE = 0o500;

/** @returns A command and a launcher in a new temporary folder. Neither exists yet. */
async function createCommandPlace(t: TestContext): Promise<{ commandFile: string; launcherFile: string }> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-link-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    return { commandFile: join(root, "bin", "claude-reviewer"), launcherFile: join(root, "launcher") };
}

test("the command becomes a link to the launcher, in a folder that did not exist", async (t) => {
    const { commandFile, launcherFile } = await createCommandPlace(t);

    const linked = await linkCommand(commandFile, launcherFile);

    assert.ok(linked.isOk);
    assert.equal(await readlink(commandFile), launcherFile);
});

test("linking the command a second time succeeds", async (t) => {
    const { commandFile, launcherFile } = await createCommandPlace(t);
    await linkCommand(commandFile, launcherFile);

    const linked = await linkCommand(commandFile, launcherFile);

    assert.ok(linked.isOk);
});

test("another program with the command's name stays as it is", async (t) => {
    const { commandFile, launcherFile } = await createCommandPlace(t);
    await mkdir(dirname(commandFile));
    await writeFile(commandFile, "another program");

    const linked = await linkCommand(commandFile, launcherFile);

    assert.equal(linked.isOk, false);
    assert.equal(await readFile(commandFile, "utf8"), "another program");
});

test("a link to another program stays as it is", async (t) => {
    const { commandFile, launcherFile } = await createCommandPlace(t);
    await mkdir(dirname(commandFile));
    await symlink("/another/program", commandFile);

    const linked = await linkCommand(commandFile, launcherFile);

    assert.equal(linked.isOk, false);
    assert.equal(await readlink(commandFile), "/another/program");
});

test("a folder that cannot be made is a failed result without its path", async (t) => {
    const { commandFile, launcherFile } = await createCommandPlace(t);
    await chmod(dirname(dirname(commandFile)), READ_ONLY_MODE);

    const linked = await linkCommand(commandFile, launcherFile);

    assert.equal(!linked.isOk && linked.error.message, "its folder cannot be used (EACCES)");
});
