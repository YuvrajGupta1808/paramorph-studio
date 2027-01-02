import assert from "node:assert/strict";
import { test } from "node:test";
import {
    derivePipelineState,
    listDraftReviewIds,
    listMergedHeadCommits,
    parseLatestReview,
    parsePullRequest,
    parsePullRequestFile,
    parseThreadCommentPage,
    parseThreadPage,
} from "../../../../services/github/githubParsers.ts";
import { HEAD_COMMIT } from "../../../fakes/builders.ts";

const LAST_PAGE = { nodes: [], pageInfo: { endCursor: null, hasNextPage: false } };

const buildThreadAnswer = (reviewThreads: unknown) => ({ data: { repository: { pullRequest: { reviewThreads } } } });
const buildCheck = (isCompleted: boolean, conclusion: string | null) => ({ conclusion, id: 1, isCompleted });

test("ci / passed is green only when it finished with success", () => {
    const states = [
        derivePipelineState(null),
        derivePipelineState(buildCheck(false, null)),
        derivePipelineState(buildCheck(true, "success")),
        derivePipelineState(buildCheck(true, "failure")),
        derivePipelineState(buildCheck(true, "timed_out")),
        derivePipelineState(buildCheck(true, "neutral")),
        derivePipelineState(buildCheck(true, "skipped")),
        derivePipelineState(buildCheck(true, "cancelled")),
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

    assert.deepEqual(listMergedHeadCommits(pulls, "develop"), [{ commitId: HEAD_COMMIT, pullRequestNumber: 7 }]);
});

const APP_LOGIN = "test-reviewer[bot]";
const buildReview = (overrides: Record<string, unknown> = {}) => ({ body: "text", commit_id: HEAD_COMMIT, id: 31, state: "APPROVED", user: { login: APP_LOGIN, type: "Bot" }, ...overrides });

for (const [event, state] of [["an approval", "APPROVED"], ["a request for changes", "CHANGES_REQUESTED"], ["a comment", "COMMENTED"]] as const) {
    test(`the App's review of the commit is read as ${event}`, () => {
        assert.deepEqual(parseLatestReview([buildReview({ state })], HEAD_COMMIT, APP_LOGIN), { body: "text", id: 31, state });
    });
}

for (const [description, review] of [
    ["by a person with the App's login", buildReview({ user: { login: APP_LOGIN, type: "User" } })],
    ["by another bot", buildReview({ user: { login: "other[bot]", type: "Bot" } })],
    ["by a deleted account", buildReview({ user: null })],
    ["of another commit", buildReview({ commit_id: "b".repeat(40) })],
    ["that was dismissed", buildReview({ state: "DISMISSED" })],
    ["that is not posted yet", buildReview({ state: "PENDING" })],
    ["that is no object", null],
] as const) {
    test(`a review ${description} does not count`, () => {
        assert.equal(parseLatestReview([review], HEAD_COMMIT, APP_LOGIN), null);
    });
}

test("the newest of several reviews of a commit counts", () => {
    const reviews = [buildReview(), buildReview({ state: "CHANGES_REQUESTED" }), buildReview({ commit_id: "b".repeat(40) }), buildReview({ user: { login: "ada", type: "User" } })];

    assert.equal(parseLatestReview(reviews, HEAD_COMMIT, APP_LOGIN)?.state, "CHANGES_REQUESTED");
});

test("a dismissed newest review does not bring an older approval back", () => {
    const reviews = [buildReview(), buildReview({ state: "DISMISSED" })];

    assert.equal(parseLatestReview(reviews, HEAD_COMMIT, APP_LOGIN), null);
});

test("a draft does not hide an older review", () => {
    const reviews = [buildReview(), buildReview({ state: "PENDING" })];

    assert.equal(parseLatestReview(reviews, HEAD_COMMIT, APP_LOGIN)?.state, "APPROVED");
});

test("the App's drafts are listed, on whatever commit", () => {
    const reviews = [buildReview(), buildReview({ id: 32, state: "PENDING" }), buildReview({ commit_id: "b".repeat(40), id: 33, state: "PENDING" })];

    assert.deepEqual(listDraftReviewIds(reviews, APP_LOGIN), [32, 33]);
});

for (const [author, user] of [["a person with the App's login", { login: APP_LOGIN, type: "User" }], ["another bot", { login: "other[bot]", type: "Bot" }]] as const) {
    test(`a draft by ${author} is not listed`, () => {
        assert.deepEqual(listDraftReviewIds([buildReview({ state: "PENDING", user })], APP_LOGIN), []);
    });
}

test("a page of review threads gives each thread with its first comments and the way to the next page", () => {
    const comments = { nodes: [{ author: { login: "ada" }, body: "Fixed" }, { author: null, body: "From an account that is gone" }], pageInfo: { endCursor: "comment-2", hasNextPage: true } };
    const body = buildThreadAnswer({ nodes: [{ comments, id: "thread-1", isResolved: true }], pageInfo: { endCursor: "thread-1-cursor", hasNextPage: true } });

    const page = parseThreadPage(body);

    const firstComments = { elements: [{ author: "ada", body: "Fixed" }, { author: "", body: "From an account that is gone" }], nextPage: "comment-2" };
    assert.deepEqual(page, { isOk: true, value: { elements: [{ firstComments, id: "thread-1", isResolved: true }], nextPage: "thread-1-cursor" } });
});

test("a thread without a state counts as open, because an open one holds the merge", () => {
    const page = parseThreadPage(buildThreadAnswer({ nodes: [{ comments: LAST_PAGE, id: "thread-1" }], pageInfo: LAST_PAGE.pageInfo }));

    assert.deepEqual(page.isOk && page.value.elements.map((thread) => thread.isResolved), [false]);
});

test("a GraphQL error is a failure, not a pull request without threads", () => {
    const refused = { data: null, errors: [{ message: "Resource not accessible" }] };

    assert.deepEqual([parseThreadPage(refused), parseThreadCommentPage(refused)].map((page) => page.isOk ? null : page.error.category), ["rejected", "rejected"]);
});

const BROKEN_PAGES: Record<string, unknown> = {
    "no list": { pageInfo: LAST_PAGE.pageInfo },
    "no page information": { nodes: [] },
    "more pages but no cursor": { nodes: [], pageInfo: { endCursor: null, hasNextPage: true } },
};
for (const [name, brokenPage] of Object.entries(BROKEN_PAGES)) {
    test(`an answer with ${name} is a failure, never the end of the threads or comments`, () => {
        const pages = [
            parseThreadPage(buildThreadAnswer(brokenPage)),
            parseThreadPage(buildThreadAnswer({ nodes: [{ comments: brokenPage, id: "thread-1", isResolved: false }], pageInfo: LAST_PAGE.pageInfo })),
            parseThreadCommentPage({ data: { node: { comments: brokenPage } } }),
        ];

        assert.deepEqual(pages.map((page) => page.isOk ? null : page.error.category), ["invalid-output", "invalid-output", "invalid-output"]);
    });
}

