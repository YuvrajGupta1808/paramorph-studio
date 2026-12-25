import assert from "node:assert/strict";
import { test } from "node:test";
import { findRepository, PARAMORPH_REPOSITORIES } from "../../../models/paramorphRepositories.ts";

test("the reviewer polls every Paramorph repo", () => {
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
