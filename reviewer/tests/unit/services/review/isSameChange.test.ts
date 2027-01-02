import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameChange } from "../../../../services/review/isSameChange.ts";
import { buildPullRequest, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";

for (const [change, changes, isSame] of [
    ["got a new title", { title: "fix: another title" }, true],
    ["was closed", { isOpen: false }, false],
    ["got a new head commit", { headCommitId: NEW_HEAD_COMMIT }, false],
    ["got another target branch", { baseBranch: "main" }, false],
] as const) {
    test(`a pull request that ${change} is ${isSame ? "the same" : "another"} change`, () => {
        assert.equal(isSameChange(buildPullRequest(), buildPullRequest(changes)), isSame);
    });
}
