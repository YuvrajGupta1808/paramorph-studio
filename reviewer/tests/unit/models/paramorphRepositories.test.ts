import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { findRepository, PARAMORPH_REPOSITORIES } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";

const SUBMODULES_FILE = join(import.meta.dirname, "..", "..", "..", "..", ".gitmodules");
const SUBMODULE_URL_PATTERN = /^\s*url = https:\/\/github\.com\/(.+)\.git$/gm;

test("the reviewer polls the expected repos", () => {
    assert.deepEqual(
        PARAMORPH_REPOSITORIES.map((repository) => repository.name),
        [
            "paramorph-agent-create",
            "paramorph-agent-rebuild",
            "paramorph-app",
            "paramorph-checker",
            "paramorph-core",
            "paramorph-identity",
            "paramorph-infra",
            "paramorph-server",
            "paramorph-studio",
        ],
    );
});

test("the reviewer polls every repo in .gitmodules", async () => {
    const submodules = await readFile(SUBMODULES_FILE, "utf8");
    const linkedNames = [...submodules.matchAll(SUBMODULE_URL_PATTERN)].map((match) => match[1] ?? "");
    const polledNames = PARAMORPH_REPOSITORIES.map(fullNameOf);

    const missingNames = linkedNames.filter((name) => !polledNames.includes(name));

    // A URL the pattern does not read would otherwise go unchecked.
    assert.equal(linkedNames.length, submodules.match(/^\[submodule /gm)?.length);
    assert.deepEqual(missingNames, []);
});

test("only the app is a fork", () => {
    assert.deepEqual(PARAMORPH_REPOSITORIES.filter((repository) => repository.isFork).map((repository) => repository.name), ["paramorph-app"]);
});

test("a repo is found by its GitHub name, its folder or as studio", () => {
    assert.equal(findRepository("paramorph-core")?.name, "paramorph-core");
    assert.equal(findRepository("agent-create")?.name, "paramorph-agent-create");
    assert.equal(findRepository("checker")?.name, "paramorph-checker");
    assert.equal(findRepository("infra")?.name, "paramorph-infra");
    assert.equal(findRepository("studio")?.name, "paramorph-studio");
    assert.equal(findRepository("../etc"), null);
});
