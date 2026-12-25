import assert from "node:assert/strict";
import { test } from "node:test";
import { findRepository, PARAMORPH_REPOSITORIES } from "../../../models/paramorphRepositories.ts";

test("the reviewer polls seven repos and only the app is a fork", () => {
    assert.equal(PARAMORPH_REPOSITORIES.length, 7);
    assert.deepEqual(PARAMORPH_REPOSITORIES.filter((repository) => repository.isFork).map((repository) => repository.name), ["paramorph-app"]);
});

test("a repo is found by its GitHub name, its folder or as studio", () => {
    assert.equal(findRepository("paramorph-core")?.name, "paramorph-core");
    assert.equal(findRepository("agent-create")?.name, "paramorph-agent-create");
    assert.equal(findRepository("studio")?.name, "paramorph-studio");
    assert.equal(findRepository("../etc"), null);
});
