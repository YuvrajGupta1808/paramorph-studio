import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeReading } from "../../../../services/review/readingSummary.ts";
import { aPullRequest, aUsage, BASE_COMMIT } from "../../../fakes/builders.ts";

test("the line for the log names both commits, the time, the model, the turns and the tokens", () => {
    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: aPullRequest() }, aUsage());

    assert.equal(line, "looked at head aaaaaaa, target develop at bbbbbbb: Claude took 90 s with claude-sonnet-5-6, 8 turns, 40000 input and 3000 output tokens");
});

test("the line for the log says when Claude was not needed", () => {
    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: aPullRequest() }, null);

    assert.equal(line, "looked at head aaaaaaa, target develop at bbbbbbb: Claude was not needed");
});

test("a target branch cannot start a new line in the log", () => {
    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: aPullRequest({ baseBranch: "develop\nerror" }) }, null);

    assert.match(line, /target develop\?error at /);
});

test("a secret in the name of a target branch is masked in the log", () => {
    const fakeKey = `AIza${"Q".repeat(35)}`;

    const line = summarizeReading({ baseCommitId: BASE_COMMIT, pullRequest: aPullRequest({ baseBranch: fakeKey }) }, null);

    assert.ok(!line.includes(fakeKey));
});
