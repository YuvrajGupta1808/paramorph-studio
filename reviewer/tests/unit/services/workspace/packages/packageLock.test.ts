import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPackageLock } from "../../../../../services/workspace/packages/packageLock.ts";
import { aLockFile, aPackageEntry } from "../../../../fakes/lockFiles.ts";

const ADDRESS = "https://registry.npmjs.org/tool/-/tool-1.0.0.tgz";

test("a lock file with registry addresses and hashes passes, and names the repo's own packages", () => {
    const text = aLockFile({
        "": { name: "app", workspaces: ["packages/*"] },
        "node_modules/@scope/tool": aPackageEntry(),
        "node_modules/core": { link: true, resolved: "packages/core" },
        "node_modules/tool/node_modules/inner": aPackageEntry(),
        "packages/core": { version: "1.0.0" },
        "packages/core/node_modules/tool": aPackageEntry(),
    });

    assert.deepEqual(checkPackageLock(text), { isOk: true, value: { workspaceFolders: ["packages/core"] } });
});

for (const [what, entry] of Object.entries({
    "a file": aPackageEntry({ resolved: "file:../tool.tgz" }),
    "a git address": aPackageEntry({ resolved: "git+ssh://git@github.com/example/tool.git#abc" }),
    "a link out of the repo": { link: true, resolved: "../outside" },
    "a link to a package that is not listed": { link: true, resolved: "packages/other" },
    "a link to another package's folder": { link: true, resolved: "node_modules/tool" },
    "a link without an address": { link: true },
    "a lock file of its own": aPackageEntry({ hasShrinkwrap: true }),
    "a port in the address": aPackageEntry({ resolved: ADDRESS.replace(".org/", ".org:8443/") }),
    "a query in the address": aPackageEntry({ resolved: `${ADDRESS}?x=.tgz` }),
    "a requirement from git": aPackageEntry({ dependencies: { inner: "git+https://git.example.invalid/inner.git" } }),
    "a user in the address": aPackageEntry({ resolved: ADDRESS.replace("registry", "user@registry") }),
    "a weaker hash": aPackageEntry({ integrity: "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=" }),
    "an address that only starts like the registry": aPackageEntry({ resolved: ADDRESS.replace(".org/", ".org.example.com/") }),
    "an unencrypted address": aPackageEntry({ resolved: ADDRESS.replace("https", "http") }),
    "another host": aPackageEntry({ resolved: "https://packages.example.com/tool-1.0.0.tgz" }),
    "no address": aPackageEntry({ resolved: undefined }),
    "no hash": aPackageEntry({ integrity: undefined }),
    "no object": "text",
    "two hashes, one of them weaker": aPackageEntry({ integrity: `sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk= ${String(aPackageEntry().integrity)}` }),
})) {
    test(`a package with ${what} is rejected`, () => {
        const result = checkPackageLock(aLockFile({ "": {}, "node_modules/tool": entry }));

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}

test("a package that has no address is rejected for that reason", () => {
    const result = checkPackageLock(aLockFile({ "": {}, "node_modules/tool": aPackageEntry({ inBundle: true, resolved: undefined }) }));

    assert.equal(!result.isOk && result.error.message, 'the lock file\'s entry "node_modules/tool" has no address');
});

for (const path of ["", "packages/core"]) {
    test(`the repo's own package "${path}" is rejected when it needs a web address`, () => {
        const result = checkPackageLock(aLockFile({ [path]: { devDependencies: { tool: "http://192.168.64.1/x.tgz" } } }));

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}

for (const path of ["../outside", "/etc", "node_modules/../../outside", "packages/./core", "packages//core", "packages/core\n", "node_modules/a b"]) {
    test(`an entry with the path ${JSON.stringify(path)} is rejected`, () => {
        const result = checkPackageLock(aLockFile({ "": {}, [path]: aPackageEntry() }));

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}

for (const path of ["", "packages/core"]) {
    test(`the repo's own package "${path}" needs no address, and is rejected with one`, () => {
        const result = checkPackageLock(aLockFile({ [path]: aPackageEntry() }));

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}

for (const text of ["", "[]", "{}", '{"lockfileVersion":2,"packages":{}}', '{"lockfileVersion":3}', '{"lockfileVersion":3,"packages":[]}', '{"dependencies":{},"lockfileVersion":3,"packages":{}}']) {
    test(`a text that is no lock file of version 3 is rejected: ${JSON.stringify(text)}`, () => {
        const result = checkPackageLock(text);

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}
