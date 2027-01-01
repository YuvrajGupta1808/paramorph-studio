import assert from "node:assert/strict";
import { test } from "node:test";
import { findRecipe } from "../../../../../services/workspace/recipes/recipes.ts";
import { aRepository } from "../../../../fakes/builders.ts";

for (const { hasBrowserTest, name, stepNames } of [
    { hasBrowserTest: true, name: "paramorph-app", stepNames: ["build the app", "build the plugins", "build the offline files", "test the app"] },
    { hasBrowserTest: false, name: "paramorph-studio", stepNames: ["test the reviewer", "test the scripts"] },
]) {
    test(`${name} has a recipe`, () => {
        const recipe = findRecipe(aRepository({ name })) ?? assert.fail("there is no recipe");

        assert.deepEqual(
            [...recipe.buildSteps, ...recipe.suites].map((step) => step.name),
            stepNames,
        );
        assert.equal(recipe.browserTest !== null, hasBrowserTest);
    });
}

for (const name of ["paramorph-core", "paramorph-notes", "constructor", "__proto__"]) {
    test(`the code of ${name} is never run, because it has no recipe`, () => {
        assert.equal(findRecipe(aRepository({ name })), null);
    });
}
