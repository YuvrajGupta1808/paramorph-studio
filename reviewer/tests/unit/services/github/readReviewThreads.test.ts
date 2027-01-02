import assert from "node:assert/strict";
import { test } from "node:test";
import { readReviewThreads } from "../../../../services/github/readReviewThreads.ts";
import { fail, type Result, succeed } from "../../../../utils/result.ts";
import { buildRepository } from "../../../fakes/builders.ts";

const PAGE_SIZE = 100;

interface ThreadOnGitHub {
    commentCount: number;
    isResolved: boolean;
}

/** Cuts a list as GraphQL does. The cursor is the place of the last element of the page before. */
function buildPage(elements: unknown[], cursor: unknown) {
    const start = Number(cursor ?? 0);
    const end = start + PAGE_SIZE;
    return { nodes: elements.slice(start, end), pageInfo: { endCursor: String(end), hasNextPage: end < elements.length } };
}

/** A fake GraphQL API with these threads. The answer to the request with a number in "broken", counted from 1, is that one instead. */
function createGitHubWith(threads: ThreadOnGitHub[], broken: Record<number, Result<unknown>> = {}) {
    let requestCount = 0;
    const listCommentsOf = (thread: ThreadOnGitHub | undefined) => Array.from({ length: thread?.commentCount ?? 0 }, (_, index) => ({ author: { login: "ada" }, body: `comment ${index + 1}` }));
    const answerTo = ({ cursor, threadId }: Record<string, unknown>) => {
        if (threadId !== undefined) {
            return { data: { node: { comments: buildPage(listCommentsOf(threads[Number(threadId)]), cursor) } } };
        }
        const nodes = threads.map((thread, index) => ({ comments: buildPage(listCommentsOf(thread), null), id: String(index), isResolved: thread.isResolved }));
        return { data: { repository: { pullRequest: { reviewThreads: buildPage(nodes, cursor) } } } };
    };
    return async (_query: string, variables: Record<string, unknown>): Promise<Result<unknown>> => {
        requestCount += 1;
        return broken[requestCount] ?? succeed(answerTo(variables));
    };
}

const buildResolvedThreads = (count: number): ThreadOnGitHub[] => Array.from({ length: count }, () => ({ commentCount: 1, isResolved: true }));

test("a pull request without threads gives an empty list", async () => {
    assert.deepEqual(await readReviewThreads(createGitHubWith([]), buildRepository(), 12), succeed([]));
});

test("an open thread in place 101 is read", async () => {
    const sendQuery = createGitHubWith([...buildResolvedThreads(100), { commentCount: 1, isResolved: false }]);

    const threads = await readReviewThreads(sendQuery, buildRepository(), 12);

    assert.deepEqual(threads.isOk && [threads.value.length, threads.value.findIndex((thread) => !thread.isResolved)], [101, 100]);
});

test("comment 101 of a thread is read, and lands in its own thread", async () => {
    const sendQuery = createGitHubWith([{ commentCount: 1, isResolved: false }, { commentCount: 101, isResolved: false }, { commentCount: 100, isResolved: false }]);

    const threads = await readReviewThreads(sendQuery, buildRepository(), 12);

    assert.deepEqual(threads.isOk && threads.value.map(({ comments }) => [comments.length, comments.at(-1)?.body]), [[1, "comment 1"], [101, "comment 101"], [100, "comment 100"]]);
});

for (const [listName, threads] of [
    ["the list of comments in a review thread", [{ commentCount: 3001, isResolved: false }]],
    ["the list of review threads", buildResolvedThreads(3001)],
] as const) {
    test(`${listName} with element 3001 is a failure that names it, not a shorter list`, async () => {
        const read = await readReviewThreads(createGitHubWith([...threads]), buildRepository(), 12);

        assert.deepEqual(read, fail("invalid-output", `${listName} has more than 30 pages`));
    });
}

const FAILURES = [
    { answer: fail("unavailable", "GitHub is down"), category: "unavailable", name: "a lost answer" },
    { answer: succeed({ data: null, errors: [{ message: "Resource not accessible" }] }), category: "rejected", name: "a GraphQL error" },
] as const;
for (const { answer, category, name } of FAILURES) {
    // 101 threads, the first with 101 comments: request 1 and 2 read the threads, request 3 the comments.
    for (const [page, requestNumber] of [["first page of threads", 1], ["second page of threads", 2], ["second page of comments", 3]] as const) {
        test(`${name} for the ${page} is a failure, not a shorter list`, async () => {
            const sendQuery = createGitHubWith([{ commentCount: 101, isResolved: false }, ...buildResolvedThreads(100)], { [requestNumber]: answer });

            const threads = await readReviewThreads(sendQuery, buildRepository(), 12);

            assert.equal(threads.isOk ? null : threads.error.category, category);
        });
    }
}
