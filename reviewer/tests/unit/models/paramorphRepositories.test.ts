import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { findRepository, PARAMORPH_REPOSITORIES, STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { formatFullName } from "../../../models/repositoryIdentity.ts";

// Repos on the reviewer's list that .gitmodules does not have yet, as owner/name. A new repo is
// here from the start of its setup until it is linked: see "Adding a repo" in standards/README.md.
const REPOSITORIES_NOT_LINKED_YET: readonly string[] = ["YuvrajGupta1808/paramorph-skills"];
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
            "paramorph-skills",
            "paramorph-studio",
        ],
    );
});

test("the reviewer polls this repo, every repo in .gitmodules and no other", async () => {
    const submodules = await readFile(SUBMODULES_FILE, "utf8");
    const linkedNames = [...submodules.matchAll(SUBMODULE_URL_PATTERN)].map((match) => match[1] ?? "");
    const expectedNames = [...linkedNames, ...REPOSITORIES_NOT_LINKED_YET, formatFullName(STANDARDS_REPOSITORY)];

    const polledNames = PARAMORPH_REPOSITORIES.map(formatFullName);

    // A URL the pattern does not read would otherwise go unchecked.
    assert.equal(linkedNames.length, submodules.match(/^\[submodule /gm)?.length);
    assert.deepEqual(polledNames.toSorted(), expectedNames.toSorted());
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
