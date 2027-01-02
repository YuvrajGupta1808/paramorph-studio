import assert from "node:assert/strict";
import { test } from "node:test";
import { type CommitFileReader, isSamePackageFiles, readPackageFiles } from "../../../../../services/workspace/packages/packageFiles.ts";
import { fail, succeed } from "../../../../../utils/result.ts";
import { aLockFile, aPackageEntry } from "../../../../fakes/lockFiles.ts";

const LOCK = aLockFile({ "": {}, "node_modules/tool": aPackageEntry(), "packages/core": {} });

function aReader(files: Record<string, string>): CommitFileReader {
    return async (path) => succeed(files[path] ?? null);
}

test("only the lock file and the package file of each own package are read", async () => {
    const files = { "package-lock.json": LOCK, "package.json": "{}", "packages/core/package.json": '{"name":"core"}', "src/main.ts": "code" };

    const result = await readPackageFiles(aReader(files));

    assert.deepEqual(result.isOk && [...(result.value?.files.keys() ?? [])], ["package-lock.json", "package.json", "packages/core/package.json"]);
});

test("a repo without a lock file has no package files", async () => {
    assert.deepEqual(await readPackageFiles(aReader({ "package.json": "{}" })), { isOk: true, value: null });
});

for (const { files, what } of [
    { files: { "package-lock.json": aLockFile({ "node_modules/tool": {} }), "package.json": "{}" }, what: "an entry that fails its check" },
    { files: { "package-lock.json": LOCK, "package.json": "{}" }, what: "a package file that is not there" },
    { files: { "package-lock.json": LOCK, "package.json": '{"dependencies":{"tool":"http://192.168.64.1/x.tgz"}}' }, what: "a package file that needs a web address" },
    { files: { "package-lock.json": LOCK, "package.json": "{}", "packages/core/package.json": '{"dependencies":{"tool":"example/tool"}}' }, what: "an own package that needs a git address" },
]) {
    test(`a lock file with ${what} is rejected`, async () => {
        const result = await readPackageFiles(aReader(files));

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}

for (const failingPath of ["package-lock.json", "package.json"]) {
    test(`a failed read of ${failingPath} is not taken for a missing file`, async () => {
        const reader: CommitFileReader = async (path) => (path === failingPath ? fail("unavailable", "git failed") : succeed(LOCK));

        const result = await readPackageFiles(reader);

        assert.equal(!result.isOk && result.error.category, "unavailable");
    });
}

test("two commits share their packages only when every file is the same", () => {
    const files = new Map([["package.json", "{}"]]);

    assert.equal(isSamePackageFiles({ files }, { files: new Map(files) }), true);
    assert.equal(isSamePackageFiles({ files }, { files: new Map([["package.json", "{ }"]]) }), false);
    assert.equal(isSamePackageFiles({ files }, { files: new Map([...files, ["packages/core/package.json", "{}"]]) }), false);
});
