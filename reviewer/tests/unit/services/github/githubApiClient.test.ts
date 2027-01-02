import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubApiClient } from "../../../../services/github/githubApiClient.ts";
import { fail } from "../../../../utils/result.ts";

function createClient(responses: (() => Response | Promise<Response>)[]) {
    const calls: { init: RequestInit | undefined; url: string }[] = [];
    const waits: number[] = [];
    const client = new GitHubApiClient({
        attemptLimit: 3,
        baseUrl: "https://api.github.invalid",
        fetchFunction: async (url, init) => {
            calls.push({ init, url: String(url) });
            const next = responses.shift();
            if (next === undefined) {
                throw new Error("no more responses");
            }
            return next();
        },
        retryDelayMilliseconds: 1,
        sleep: async (milliseconds) => {
            waits.push(milliseconds);
        },
        timeoutMilliseconds: 1000,
    });
    return { calls, client, waits };
}

const buildJsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) => () =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json", ...headers }, status });

/** An answer whose body breaks off with this error after its first characters. */
const createBrokenBody = (error: Error) => () => {
    let isStarted = false;
    const body = new ReadableStream({
        pull(controller) {
            if (isStarted) {
                controller.error(error);
                return;
            }
            isStarted = true;
            controller.enqueue(new TextEncoder().encode('{"id":'));
        },
    });
    return new Response(body, { headers: { "content-type": "application/json" }, status: 200 });
};
const CUT_CONNECTION = new TypeError("terminated");
const TIME_LIMIT = new DOMException("The operation was aborted due to timeout", "TimeoutError");

test("a server error is retried, then the answer is returned", async () => {
    const { calls, client } = createClient([buildJsonResponse({}, 502), buildJsonResponse({ id: 7 })]);

    const response = await client.request({ authorization: "Bearer test-token-not-real", method: "GET", path: "/repos/a/b" });

    assert.deepEqual(response.isOk && response.value.body, { id: 7 });
    assert.equal(calls.length, 2);
});

test("a network failure is retried a limited number of times, then reported", async () => {
    const createFailingClient = () => Promise.reject(new TypeError("fetch failed"));
    const { calls, client } = createClient([createFailingClient, createFailingClient, createFailingClient, createFailingClient]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.equal(response.isOk, false);
    assert.equal(calls.length, 3);
});

test("a call waits twice as long before each new try, and not after the last one", async () => {
    const { client, waits } = createClient([buildJsonResponse({}, 502), buildJsonResponse({}, 502), buildJsonResponse({}, 502)]);

    await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.deepEqual(waits, [1, 2]);
});

test("a call that is sent once is not retried after a server error", async () => {
    const { calls, client } = createClient([buildJsonResponse({}, 502), buildJsonResponse({ id: 7 })]);

    const response = await client.request({ authorization: "Bearer x", isSentOnce: true, method: "POST", path: "/repos/a/b" });

    assert.deepEqual([response.isOk, calls.length], [false, 1]);
});

for (const [description, error, category] of [["the time limit ends", TIME_LIMIT, "timeout"], ["a cut connection ends", CUT_CONNECTION, "unavailable"]] as const) {
    test(`an answer that ${description} while its body is read is asked for again`, async () => {
        const { calls, client } = createClient([createBrokenBody(error), buildJsonResponse({ id: 7 })]);

        const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/compare/c...d" });

        assert.deepEqual([response.isOk && response.value.body, calls.length], [{ id: 7 }, 2]);
    });

    test(`an answer that ${description} at every try is reported as ${category}, not as bad JSON`, async () => {
        const { calls, client } = createClient([createBrokenBody(error), createBrokenBody(error), createBrokenBody(error), buildJsonResponse({ id: 7 })]);

        const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/compare/c...d?per_page=1" });

        assert.deepEqual([response, calls.length], [fail(category, `GET /repos/a/b/compare/c...d failed: ${error.name}`), 3]);
    });

    test(`a call that is sent once is not repeated when ${description} its answer`, async () => {
        const { calls, client } = createClient([createBrokenBody(error), buildJsonResponse({ id: 7 })]);

        const response = await client.request({ authorization: "Bearer x", isSentOnce: true, method: "POST", path: "/repos/a/b/pulls/1/reviews" });

        assert.deepEqual([response.isOk ? "" : response.error.category, calls.length], [category, 1]);
    });
}

test("a whole answer that is not JSON is reported at once and not asked for again", async () => {
    const { calls, client } = createClient([() => new Response('{"id":', { headers: { "content-type": "application/json" }, status: 200 }), buildJsonResponse({ id: 7 })]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.deepEqual([response, calls.length], [fail("invalid-output", "GET /repos/a/b returned a body that is not JSON"), 1]);
});

test("an answer without content has no body", async () => {
    const { client } = createClient([() => new Response(null, { status: 204 })]);

    const response = await client.request({ authorization: "Bearer x", method: "DELETE", path: "/repos/a/b/pulls/1/reviews/2" });

    assert.deepEqual(response, { isOk: true, value: { body: null, linkHeader: null, status: 204 } });
});

test("a refusal is not retried, and its message holds no response body or token", async () => {
    const { calls, client } = createClient([buildJsonResponse({ message: "Bad credentials", token: "ghs_secret" }, 401)]);

    const response = await client.request({ authorization: "Bearer test-token-not-real", method: "POST", path: "/app/installations/1/access_tokens?x=1" });

    assert.equal(calls.length, 1);
    assert.equal(response.isOk ? "" : response.error.message, "POST /app/installations/1/access_tokens returned 401");
});

test("a missing resource is reported as not found", async () => {
    const { client } = createClient([buildJsonResponse({}, 404)]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/contents/x" });

    assert.equal(response.isOk ? "" : response.error.category, "not-found");
});

for (const [status, category] of [[401, "rejected"], [422, "unprocessable"]] as const) {
    test(`an answer of ${status} is reported as ${category}`, async () => {
        const { client } = createClient([buildJsonResponse({}, status)]);

        const response = await client.request({ authorization: "Bearer x", method: "POST", path: "/repos/a/b/pulls/1/reviews" });

        assert.equal(response.isOk ? "" : response.error.category, category);
    });
}

test("every page of a list is read by following the next link on the same host", async () => {
    const { client } = createClient([
        buildJsonResponse([1, 2], 200, { link: '<https://api.github.invalid/repos/a/b/pulls?page=2>; rel="next"' }),
        buildJsonResponse([3], 200, { link: '<https://api.github.invalid/repos/a/b/pulls?page=1>; rel="prev"' }),
    ]);

    const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls" });

    assert.deepEqual(elements.isOk && elements.value, [1, 2, 3]);
});

for (const host of ["elsewhere.invalid", "api.github.invalid.elsewhere.invalid"]) {
    test(`a next page on ${host} is a failure and is not asked for, never the end of the list`, async () => {
        const { calls, client } = createClient([buildJsonResponse([1], 200, { link: `<https://${host}/steal>; rel="next"` }), buildJsonResponse([2])]);

        const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls" });

        assert.deepEqual([elements, calls.length], [fail("invalid-output", "GET /repos/a/b/pulls gave a link to a next page on another host"), 1]);
    });
}

test("a raw file comes back as its text, even though GitHub's raw media type names json", async () => {
    const markdown = "# Paramorph Dev Bible\n\n- Rule one.\n";
    const { client } = createClient([() => new Response(markdown, { headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" }, status: 200 })]);

    const response = await client.request({ accept: "application/vnd.github.raw+json", authorization: "Bearer x", method: "GET", path: "/repos/a/b/contents/CLAUDE.md" });

    assert.equal(response.isOk && response.value.body, markdown);
});

test("an ordinary JSON answer is still parsed", async () => {
    const { client } = createClient([() => new Response('{"id":7}', { headers: { "content-type": "application/json; charset=utf-8" }, status: 200 })]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.deepEqual(response.isOk && response.value.body, { id: 7 });
});

function buildPages(count: number, isLastPageLinked: boolean) {
    return Array.from({ length: count }, (_unused, index) => {
        const hasNext = index < count - 1 || isLastPageLinked;
        const headers: Record<string, string> = hasNext ? { link: `<https://api.github.invalid/repos/a/b/pulls/1/files?page=${index + 2}>; rel="next"` } : {};
        return buildJsonResponse([index], 200, headers);
    });
}

test("a list of 30 pages, GitHub's 3,000-file maximum, is read whole", async () => {
    const { client } = createClient(buildPages(30, false));

    const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls/1/files" });

    assert.equal(elements.isOk && elements.value.length, 30);
});

test("a list with pages left past the limit is a failure, never a silent cut", async () => {
    const { client } = createClient(buildPages(30, true));

    const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls/1/files" });

    assert.equal(elements.isOk, false);
});

for (const [limit, status, headers] of [["a status 429", 429, {}], ["a 403 with no request left", 403, { "x-ratelimit-remaining": "0" }]] as const) {
    test(`a call is made again after ${limit}`, async () => {
        const { calls, client } = createClient([buildJsonResponse({}, status, headers), buildJsonResponse({ id: 7 })]);

        const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

        assert.deepEqual([response.isOk && response.value.body, calls.length], [{ id: 7 }, 2]);
    });
}
