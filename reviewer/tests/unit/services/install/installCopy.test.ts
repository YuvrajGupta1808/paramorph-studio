import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installCopy, isInsideInstall } from "../../../../services/install/installCopy.ts";

test("the installed copy holds the program and not its tests", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-install-test-"));
    const source = join(root, "reviewer");
    for (const folder of ["models", "routes", "services", "tests", "utils"]) {
        await mkdir(join(source, folder), { recursive: true });
        await writeFile(join(source, folder, "file.ts"), "export {};\n");
    }
    await writeFile(join(source, "main.ts"), "export {};\n");
    await writeFile(join(source, "package.json"), "{}\n");

    const entryFile = await installCopy({ installDirectory: join(root, "app"), launcherFile: join(root, "bin", "claude-reviewer"), nodePath: "/opt/node", sourceDirectory: source });

    assert.equal(entryFile, join(root, "app", "main.ts"));
    assert.deepEqual((await readdir(join(root, "app"))).sort(), ["main.ts", "models", "package.json", "routes", "services", "utils"]);
    assert.match(await readFile(join(root, "bin", "claude-reviewer"), "utf8"), /^#!\/bin\/sh\nexec '\/opt\/node' '.*\/app\/main\.ts' "\$@"\n$/);
    await rm(root, { force: true, recursive: true });
});

test("setup refuses to run from inside the installed copy", () => {
    assert.equal(isInsideInstall("/a/app", "/a/app"), true);
    assert.equal(isInsideInstall("/a/app/routes", "/a/app"), true);
    assert.equal(isInsideInstall("/repo/reviewer", "/a/app"), false);
});

test("installing again replaces the old copy and leaves no retired folder", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-install-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    const source = join(root, "reviewer");
    for (const folder of ["models", "routes", "services", "utils"]) {
        await mkdir(join(source, folder), { recursive: true });
        await writeFile(join(source, folder, "file.ts"), "export {};\n");
    }
    await writeFile(join(source, "main.ts"), "export {};\n");
    await writeFile(join(source, "package.json"), "{}\n");
    const request = { installDirectory: join(root, "app"), launcherFile: join(root, "bin", "claude-reviewer"), nodePath: "/opt/node", sourceDirectory: source };
    await installCopy(request);
    await rm(join(source, "utils", "file.ts"));

    await installCopy(request);

    assert.deepEqual(await readdir(join(root, "app", "utils")), []);
    assert.deepEqual((await readdir(root)).sort(), ["app", "bin", "reviewer"]);
});
