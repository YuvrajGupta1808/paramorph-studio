import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { test, type TestContext } from "node:test";
import { findExecutable } from "../../../utils/findExecutable.ts";

const EXECUTABLE_MODE = 0o755;
const PLAIN_MODE = 0o644;

/**
 * Creates one folder for each mode, and deletes them after the test.
 * @returns The folders. Each has a file "tool" with its mode, or nothing for null.
 */
async function createToolFolders(t: TestContext, modes: readonly (number | null)[]): Promise<string[]> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-find-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    return Promise.all(
        modes.map(async (mode, index) => {
            const folder = join(root, String(index));
            await mkdir(folder);
            if (mode !== null) {
                await writeFile(join(folder, "tool"), "");
                await chmod(join(folder, "tool"), mode);
            }
            return folder;
        }),
    );
}

test("the first folder on the PATH that has the program wins", async (t) => {
    const folders = await createToolFolders(t, [EXECUTABLE_MODE, EXECUTABLE_MODE]);

    const foundPath = await findExecutable("tool", folders.join(delimiter));

    assert.equal(foundPath, join(folders[0] ?? "", "tool"));
});

test("a file that cannot be run is passed over", async (t) => {
    const folders = await createToolFolders(t, [PLAIN_MODE, EXECUTABLE_MODE]);

    const foundPath = await findExecutable("tool", folders.join(delimiter));

    assert.equal(foundPath, join(folders[1] ?? "", "tool"));
});

test("a folder with the program's name is passed over", async (t) => {
    const folders = await createToolFolders(t, [null, EXECUTABLE_MODE]);
    await mkdir(join(folders[0] ?? "", "tool"));

    const foundPath = await findExecutable("tool", folders.join(delimiter));

    assert.equal(foundPath, join(folders[1] ?? "", "tool"));
});

test("a program behind a link is found under the link's path", async (t) => {
    const folders = await createToolFolders(t, [null, EXECUTABLE_MODE]);
    const link = join(folders[0] ?? "", "tool");
    await symlink(join(folders[1] ?? "", "tool"), link);

    const foundPath = await findExecutable("tool", folders.join(delimiter));

    assert.equal(foundPath, link);
});

test("a program that no folder has is not found", async (t) => {
    const folders = await createToolFolders(t, [null, null]);

    const foundPath = await findExecutable("tool", folders.join(delimiter));

    assert.equal(foundPath, null);
});

test("a relative folder on the PATH is never searched", async (t) => {
    const [folder = ""] = await createToolFolders(t, [EXECUTABLE_MODE]);
    const relativeFolder = relative(process.cwd(), folder);

    const foundPath = await findExecutable("tool", relativeFolder);

    assert.equal(foundPath, null);
});

test("an empty PATH does not search the current folder", async (t) => {
    const [folder = ""] = await createToolFolders(t, [EXECUTABLE_MODE]);
    const nameFromCurrentFolder = relative(process.cwd(), join(folder, "tool"));

    const foundPath = await findExecutable(nameFromCurrentFolder, "");

    assert.equal(foundPath, null);
});
