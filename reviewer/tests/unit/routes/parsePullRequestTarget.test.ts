import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePullRequestTarget } from "../../../routes/parsePullRequestTarget.ts";

for (const [description, commandArguments, pullRequestNumber] of [
    ["the smallest", ["core", "1"], 1],
    ["the largest", ["core", "999999999"], 999_999_999],
] as const) {
    test(`a repo and ${description} pull request number are read`, () => {
        const target = parsePullRequestTarget(commandArguments);

        assert.deepEqual(target.isOk && [target.value.repository.name, target.value.pullRequestNumber], ["paramorph-core", pullRequestNumber]);
    });
}

for (const [commandArguments, message] of [
    [[], "unknown repo ''"],
    [["elsewhere", "12"], "unknown repo 'elsewhere'"],
    [["core"], "'' is not a pull request number"],
    [["core", "0"], "'0' is not a pull request number"],
    [["core", "-1"], "'-1' is not a pull request number"],
    [["core", "12x"], "'12x' is not a pull request number"],
    [["core", "1000000000"], "'1000000000' is not a pull request number"],
    [["core", "12", "--dryrun"], "unknown argument '--dryrun'"],
    [["core", "12", "13"], "unknown argument '13'"],
] as const) {
    test(`'${commandArguments.join(" ")}' is refused with the reason`, () => {
        const target = parsePullRequestTarget(commandArguments);

        assert.deepEqual(target, { error: { category: "invalid-input", message }, isOk: false });
    });
}
