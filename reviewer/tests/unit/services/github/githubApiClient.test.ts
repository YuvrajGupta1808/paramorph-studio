import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubApiClient } from "../../../../services/github/githubApiClient.ts";
import { fail } from "../../../../utils/result.ts";

function clientWith(responses: (() => Response | Promise<Response>)[]) {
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

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => () =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json", ...headers }, status });

test("a server error is retried, then the answer is returned", async () => {
    const { calls, client } = clientWith([json({}, 502), json({ id: 7 })]);

    const response = await client.request({ authorization: "Bearer test-token-not-real", method: "GET", path: "/repos/a/b" });

    assert.deepEqual(response.isOk && response.value.body, { id: 7 });
    assert.equal(calls.length, 2);
});

test("a network failure is retried a limited number of times, then reported", async () => {
    const failing = () => Promise.reject(new TypeError("fetch failed"));
    const { calls, client } = clientWith([failing, failing, failing, failing]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.equal(response.isOk, false);
    assert.equal(calls.length, 3);
});

test("a call waits twice as long before each new try, and not after the last one", async () => {
    const { client, waits } = clientWith([json({}, 502), json({}, 502), json({}, 502)]);

    await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.deepEqual(waits, [1, 2]);
});

test("a call that is sent once is not retried after a server error", async () => {
    const { calls, client } = clientWith([json({}, 502), json({ id: 7 })]);

    const response = await client.request({ authorization: "Bearer x", isSentOnce: true, method: "POST", path: "/repos/a/b" });

    assert.deepEqual([response.isOk, calls.length], [false, 1]);
});

test("a refusal is not retried, and its message holds no response body or token", async () => {
    const { calls, client } = clientWith([json({ message: "Bad credentials", token: "ghs_secret" }, 401)]);

    const response = await client.request({ authorization: "Bearer test-token-not-real", method: "POST", path: "/app/installations/1/access_tokens?x=1" });

    assert.equal(calls.length, 1);
    assert.equal(response.isOk ? "" : response.error.message, "POST /app/installations/1/access_tokens returned 401");
});

test("a missing resource is reported as not found", async () => {
    const { client } = clientWith([json({}, 404)]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/contents/x" });

    assert.equal(response.isOk ? "" : response.error.category, "not-found");
});

for (const [status, category] of [[401, "rejected"], [422, "unprocessable"]] as const) {
    test(`an answer of ${status} is reported as ${category}`, async () => {
        const { client } = clientWith([json({}, status)]);

        const response = await client.request({ authorization: "Bearer x", method: "POST", path: "/repos/a/b/pulls/1/reviews" });

        assert.equal(response.isOk ? "" : response.error.category, category);
    });
}

test("every page of a list is read by following the next link on the same host", async () => {
    const { client } = clientWith([
        json([1, 2], 200, { link: '<https://api.github.invalid/repos/a/b/pulls?page=2>; rel="next"' }),
        json([3], 200, { link: '<https://api.github.invalid/repos/a/b/pulls?page=1>; rel="prev"' }),
    ]);

    const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls" });

    assert.deepEqual(elements.isOk && elements.value, [1, 2, 3]);
});

for (const host of ["elsewhere.invalid", "api.github.invalid.elsewhere.invalid"]) {
    test(`a next page on ${host} is a failure and is not asked for, never the end of the list`, async () => {
        const { calls, client } = clientWith([json([1], 200, { link: `<https://${host}/steal>; rel="next"` }), json([2])]);

        const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls" });

        assert.deepEqual([elements, calls.length], [fail("invalid-output", "GET /repos/a/b/pulls gave a link to a next page on another host"), 1]);
    });
}

test("a raw file comes back as its text, even though GitHub's raw media type names json", async () => {
    const markdown = "# Paramorph Dev Bible\n\n- Rule one.\n";
    const { client } = clientWith([() => new Response(markdown, { headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" }, status: 200 })]);

    const response = await client.request({ accept: "application/vnd.github.raw+json", authorization: "Bearer x", method: "GET", path: "/repos/a/b/contents/CLAUDE.md" });

    assert.equal(response.isOk && response.value.body, markdown);
});

test("an ordinary JSON answer is still parsed", async () => {
    const { client } = clientWith([() => new Response('{"id":7}', { headers: { "content-type": "application/json; charset=utf-8" }, status: 200 })]);

    const response = await client.request({ authorization: "Bearer x", method: "GET", path: "/repos/a/b" });

    assert.deepEqual(response.isOk && response.value.body, { id: 7 });
});

function pages(count: number, isLastPageLinked: boolean) {
    return Array.from({ length: count }, (_unused, index) => {
        const hasNext = index < count - 1 || isLastPageLinked;
        const headers: Record<string, string> = hasNext ? { link: `<https://api.github.invalid/repos/a/b/pulls/1/files?page=${index + 2}>; rel="next"` } : {};
        return json([index], 200, headers);
    });
}

test("a list of 30 pages, GitHub's 3,000-file maximum, is read whole", async () => {
    const { client } = clientWith(pages(30, false));

    const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls/1/files" });

    assert.equal(elements.isOk && elements.value.length, 30);
});

test("a list with pages left past the limit is a failure, never a silent cut", async () => {
    const { client } = clientWith(pages(30, true));

    const elements = await client.requestAllPages({ authorization: "Bearer x", method: "GET", path: "/repos/a/b/pulls/1/files" });

    assert.equal(elements.isOk, false);
});
