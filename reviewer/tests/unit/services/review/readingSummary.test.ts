import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeReading } from "../../../../services/review/readingSummary.ts";
import { BASE_COMMIT, buildPullRequest, buildUsage } from "../../../fakes/builders.ts";

test("the line for the log names both commits, the time, the effort, the turns and the tokens", () => {
    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: buildPullRequest() }, buildUsage());

    assert.equal(line, "looked at head aaaaaaa, target develop at bbbbbbb: Claude took 90 s at xhigh effort, 8 turns, 40000 input and 3000 output tokens");
});

test("the line for the log says when Claude was not needed", () => {
    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: buildPullRequest() }, null);

    assert.equal(line, "looked at head aaaaaaa, target develop at bbbbbbb: Claude was not needed");
});

test("a target branch cannot start a new line in the log", () => {
    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: buildPullRequest({ baseBranch: "develop\nerror" }) }, null);

    assert.match(line, /target develop\?error at /);
});

test("a secret in the name of a target branch is masked in the log", () => {
    const fakeKey = `AIza${"Q".repeat(35)}`;

    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: buildPullRequest({ baseBranch: fakeKey }) }, null);

    assert.ok(!line.includes(fakeKey));
});
