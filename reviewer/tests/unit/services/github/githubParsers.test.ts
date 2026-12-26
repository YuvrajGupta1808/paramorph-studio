import assert from "node:assert/strict";
import { test } from "node:test";
import { mergedHeadCommits, parseOpenThreadCount, parsePullRequest, parsePullRequestFile, pipelineStateOf } from "../../../../services/github/githubParsers.ts";
import { HEAD_COMMIT } from "../../../fakes/builders.ts";

const check = (isCompleted: boolean, conclusion: string | null) => ({ conclusion, externalId: "", id: 1, isCompleted, title: "" });

test("ci / passed is green only when it finished with success", () => {
    const states = [
        pipelineStateOf(null),
        pipelineStateOf(check(false, null)),
        pipelineStateOf(check(true, "success")),
        pipelineStateOf(check(true, "failure")),
        pipelineStateOf(check(true, "timed_out")),
        pipelineStateOf(check(true, "neutral")),
        pipelineStateOf(check(true, "skipped")),
        pipelineStateOf(check(true, "cancelled")),
    ];

    assert.deepEqual(states, ["pending", "pending", "passed", "failed", "failed", "failed", "failed", "pending"]);
});

test("a pull request without a valid head commit is rejected", () => {
    const pull = { base: { ref: "develop", repo: { full_name: "a/b" } }, head: { ref: "fix/x", repo: { full_name: "a/b" }, sha: "not-a-commit" }, number: 3, state: "open" };

    assert.equal(parsePullRequest(pull).isOk, false);
});

test("a deleted fork reads as an empty head repo, which a poll never takes", () => {
    const pull = { base: { ref: "develop", repo: { full_name: "a/b" } }, head: { ref: "fix/x", repo: null, sha: HEAD_COMMIT }, number: 3, state: "open" };

    const parsed = parsePullRequest(pull);

    assert.equal(parsed.isOk && parsed.value.headRepository, "");
});

test("a changed file keeps its patch, and has none when GitHub leaves it out", () => {
    const file = { additions: 1, deletions: 0, filename: "src/a.ts", status: "modified" };

    const patches = [parsePullRequestFile({ ...file, patch: "@@ -0,0 +1 @@\n+a" }), parsePullRequestFile(file)].map(({ patch }) => patch);

    assert.deepEqual(patches, ["@@ -0,0 +1 @@\n+a", null]);
});

test("only merged pull requests into the named branch count as sources of a commit", () => {
    const pulls = [
        { base: { ref: "develop" }, head: { sha: HEAD_COMMIT }, merged_at: "2026-12-20T00:00:00Z" },
        { base: { ref: "develop" }, head: { sha: "b".repeat(40) }, merged_at: null },
        { base: { ref: "main" }, head: { sha: "c".repeat(40) }, merged_at: "2026-12-20T00:00:00Z" },
    ];

    assert.deepEqual(mergedHeadCommits(pulls, "develop"), [HEAD_COMMIT]);
});

test("only unresolved review threads count as open", () => {
    const body = { data: { repository: { pullRequest: { reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }, { isResolved: false }] } } } } };

    const count = parseOpenThreadCount(body);

    assert.equal(count.isOk && count.value, 2);
});

test("a GraphQL error is a failure, not zero open threads", () => {
    assert.equal(parseOpenThreadCount({ data: null, errors: [{ message: "Resource not accessible" }] }).isOk, false);
    assert.equal(parseOpenThreadCount({ data: {} }).isOk, false);
});

test("a pull request with auto-merge on reads its merge method", () => {
    const pull = { auto_merge: { merge_method: "squash" }, base: { ref: "develop", repo: { full_name: "a/b" } }, head: { ref: "fix/x", repo: { full_name: "a/b" }, sha: HEAD_COMMIT }, number: 3, state: "open" };

    const parsed = parsePullRequest(pull);

    assert.equal(parsed.isOk && parsed.value.autoMergeMethod, "squash");
});
