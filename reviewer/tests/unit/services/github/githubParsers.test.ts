import assert from "node:assert/strict";
import { test } from "node:test";
import {
    listDraftReviewIds,
    mergedHeadCommits,
    parseLatestReview,
    parseOpenThreadCount,
    parsePullRequest,
    parsePullRequestFile,
    pipelineStateOf,
} from "../../../../services/github/githubParsers.ts";
import { HEAD_COMMIT } from "../../../fakes/builders.ts";

const check = (isCompleted: boolean, conclusion: string | null) => ({ conclusion, id: 1, isCompleted });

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

const LISTED_FILE = { additions: 1, deletions: 0, filename: "src/a.ts", status: "modified" };

test("a changed file keeps its patch", () => {
    const { patch } = parsePullRequestFile({ ...LISTED_FILE, patch: "@@ -0,0 +1 @@\n+a" });

    assert.equal(patch, "@@ -0,0 +1 @@\n+a");
});

test("a changed file has no patch when GitHub leaves it out", () => {
    const { patch } = parsePullRequestFile(LISTED_FILE);

    assert.equal(patch, null);
});

test("only merged pull requests into the named branch count as sources of a commit", () => {
    const pulls = [
        { base: { ref: "develop" }, head: { sha: HEAD_COMMIT }, merged_at: "2026-12-20T00:00:00Z", number: 7 },
        { base: { ref: "develop" }, head: { sha: "b".repeat(40) }, merged_at: null, number: 8 },
        { base: { ref: "main" }, head: { sha: "c".repeat(40) }, merged_at: "2026-12-20T00:00:00Z", number: 9 },
        { base: { ref: "develop" }, head: { sha: "f".repeat(40) }, merged_at: "2026-12-20T00:00:00Z" },
    ];

    assert.deepEqual(mergedHeadCommits(pulls, "develop"), [{ commitId: HEAD_COMMIT, pullRequestNumber: 7 }]);
});

const APP_LOGIN = "test-reviewer[bot]";
const aReview = (overrides: Record<string, unknown> = {}) => ({ body: "text", commit_id: HEAD_COMMIT, id: 31, state: "APPROVED", user: { login: APP_LOGIN, type: "Bot" }, ...overrides });

for (const [event, state] of [["an approval", "APPROVED"], ["a request for changes", "CHANGES_REQUESTED"], ["a comment", "COMMENTED"]] as const) {
    test(`the App's review of the commit is read as ${event}`, () => {
        assert.deepEqual(parseLatestReview([aReview({ state })], HEAD_COMMIT, APP_LOGIN), { body: "text", id: 31, state });
    });
}

for (const [description, review] of [
    ["by a person with the App's login", aReview({ user: { login: APP_LOGIN, type: "User" } })],
    ["by another bot", aReview({ user: { login: "other[bot]", type: "Bot" } })],
    ["by a deleted account", aReview({ user: null })],
    ["of another commit", aReview({ commit_id: "b".repeat(40) })],
    ["that was dismissed", aReview({ state: "DISMISSED" })],
    ["that is not posted yet", aReview({ state: "PENDING" })],
    ["that is no object", null],
] as const) {
    test(`a review ${description} does not count`, () => {
        assert.equal(parseLatestReview([review], HEAD_COMMIT, APP_LOGIN), null);
    });
}

test("the newest of several reviews of a commit counts", () => {
    const reviews = [aReview(), aReview({ state: "CHANGES_REQUESTED" }), aReview({ commit_id: "b".repeat(40) }), aReview({ user: { login: "ada", type: "User" } })];

    assert.equal(parseLatestReview(reviews, HEAD_COMMIT, APP_LOGIN)?.state, "CHANGES_REQUESTED");
});

test("a dismissed newest review does not bring an older approval back", () => {
    const reviews = [aReview(), aReview({ state: "DISMISSED" })];

    assert.equal(parseLatestReview(reviews, HEAD_COMMIT, APP_LOGIN), null);
});

test("a draft does not hide an older review", () => {
    const reviews = [aReview(), aReview({ state: "PENDING" })];

    assert.equal(parseLatestReview(reviews, HEAD_COMMIT, APP_LOGIN)?.state, "APPROVED");
});

test("the App's drafts are listed, on whatever commit", () => {
    const reviews = [aReview(), aReview({ id: 32, state: "PENDING" }), aReview({ commit_id: "b".repeat(40), id: 33, state: "PENDING" })];

    assert.deepEqual(listDraftReviewIds(reviews, APP_LOGIN), [32, 33]);
});

for (const [author, user] of [["a person with the App's login", { login: APP_LOGIN, type: "User" }], ["another bot", { login: "other[bot]", type: "Bot" }]] as const) {
    test(`a draft by ${author} is not listed`, () => {
        assert.deepEqual(listDraftReviewIds([aReview({ state: "PENDING", user })], APP_LOGIN), []);
    });
}

test("only unresolved review threads count as open", () => {
    const body = { data: { repository: { pullRequest: { reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }, { isResolved: false }] } } } } };

    const count = parseOpenThreadCount(body);

    assert.equal(count.isOk && count.value, 2);
});

test("a GraphQL error is a failure, not zero open threads", () => {
    assert.equal(parseOpenThreadCount({ data: null, errors: [{ message: "Resource not accessible" }] }).isOk, false);
    assert.equal(parseOpenThreadCount({ data: {} }).isOk, false);
});

