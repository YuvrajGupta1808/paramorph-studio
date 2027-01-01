import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { type TestContext, test } from "node:test";
import { findExecutable } from "../../../utils/findExecutable.ts";

const EXECUTABLE_MODE = 0o755;
const PLAIN_MODE = 0o644;

/** @returns Two new folders, each with a file "tool" in the given mode, or without one for null. */
async function twoFolders(t: TestContext, modes: readonly [number | null, number | null]): Promise<string[]> {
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
    const folders = await twoFolders(t, [EXECUTABLE_MODE, EXECUTABLE_MODE]);

    assert.equal(await findExecutable("tool", folders.join(delimiter)), join(folders[0] ?? "", "tool"));
});

test("a file that cannot be run is passed over", async (t) => {
    const folders = await twoFolders(t, [PLAIN_MODE, EXECUTABLE_MODE]);

    assert.equal(await findExecutable("tool", folders.join(delimiter)), join(folders[1] ?? "", "tool"));
});

test("a program that no folder has is not found", async (t) => {
    const folders = await twoFolders(t, [null, null]);

    assert.equal(await findExecutable("tool", folders.join(delimiter)), null);
});

test("a relative folder on the PATH is never searched", async (t) => {
    const folders = await twoFolders(t, [EXECUTABLE_MODE, EXECUTABLE_MODE]);

    assert.equal(await findExecutable("tool", folders.map((folder) => relative(process.cwd(), folder)).join(delimiter)), null);
});

test("an empty PATH does not search the current folder", async (t) => {
    const [folder = ""] = await twoFolders(t, [EXECUTABLE_MODE, null]);

    assert.equal(await findExecutable(relative(process.cwd(), join(folder, "tool")), ""), null);
});
