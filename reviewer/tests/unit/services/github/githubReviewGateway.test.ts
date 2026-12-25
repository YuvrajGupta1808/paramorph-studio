import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { GitHubApiClient } from "../../../../services/github/githubApiClient.ts";
import { GitHubReviewGateway } from "../../../../services/github/githubReviewGateway.ts";
import { InstallationTokens } from "../../../../services/github/installationTokens.ts";
import { succeed } from "../../../../utils/result.ts";
import { aRepository, HEAD_COMMIT } from "../../../fakes/builders.ts";
import { fixedClock } from "../../../fakes/fakeServices.ts";

const APP_ID = "424242";
const INSTALLATION_TOKEN = "test-token-not-real";
const PRIVATE_KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();

interface SentRequest {
    authorization: string;
    body: Record<string, unknown> | null;
    method: string;
    path: string;
}

/** A gateway over a fake GitHub that answers by method and path, and records every request. */
function gatewayWith(answers: Record<string, unknown> = {}) {
    const sent: SentRequest[] = [];
    const fetchFunction = async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url).replace("https://api.github.invalid", "");
        const method = init?.method ?? "GET";
        const headers = init?.headers as Record<string, string>;
        sent.push({ authorization: headers.authorization ?? "", body: init?.body === undefined ? null : JSON.parse(String(init.body)), method, path });
        const defaults: Record<string, unknown> = {
            "GET /repos/example/paramorph-core/installation": { id: 5 },
            "POST /app/installations/5/access_tokens": { expires_at: "2026-12-25T13:00:00Z", token: INSTALLATION_TOKEN },
        };
        const key = `${method} ${path.split("?")[0]}`;
        const body = answers[key] ?? defaults[key] ?? {};
        return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status: 200 });
    };
    const api = new GitHubApiClient({ attemptLimit: 1, baseUrl: "https://api.github.invalid", fetchFunction, retryDelayMilliseconds: 1, sleep: async () => undefined, timeoutMilliseconds: 1000 });
    const tokens = new InstallationTokens({ api, appId: APP_ID, clock: fixedClock, readPrivateKey: async () => succeed(PRIVATE_KEY) });
    return { gateway: new GitHubReviewGateway({ api, appId: APP_ID, clock: fixedClock, repository: aRepository({ owner: "example" }), tokens }), sent };
}

const sentTo = (sent: SentRequest[], method: string, pathStart: string) => sent.filter((request) => request.method === method && request.path.startsWith(pathStart));

test("a check is completed with the conclusion the decision gave, never another", async () => {
    const { gateway, sent } = gatewayWith();

    await gateway.completeCheck(9, "failure", { summary: "s", title: "t" }, "https://github.invalid/pull/1");
    await gateway.completeCheck(9, "action_required", { summary: "s", title: "t" }, "https://github.invalid/pull/1");

    const bodies = sentTo(sent, "PATCH", "/repos/example/paramorph-core/check-runs/9").map((request) => request.body);
    assert.deepEqual(bodies.map((body) => [body?.conclusion, body?.status]), [["failure", "completed"], ["action_required", "completed"]]);
});

test("a review is posted with the event the decision gave, on the head commit, with no inline comments", async () => {
    const { gateway, sent } = gatewayWith();

    await gateway.postReview(12, { body: "text", commitId: HEAD_COMMIT, event: "REQUEST_CHANGES" });

    assert.deepEqual(sentTo(sent, "POST", "/repos/example/paramorph-core/pulls/12/reviews")[0]?.body, { body: "text", commit_id: HEAD_COMMIT, event: "REQUEST_CHANGES" });
});

test("ci / passed counts only from GitHub Actions, and the reviewer's check only from this App", async () => {
    const { gateway, sent } = gatewayWith();

    await gateway.readPipelineState(HEAD_COMMIT);
    await gateway.readLatestReviewerCheck(HEAD_COMMIT);

    const queries = sentTo(sent, "GET", `/repos/example/paramorph-core/commits/${HEAD_COMMIT}/check-runs`).map((request) => new URL(request.path, "https://x.invalid").searchParams);
    assert.deepEqual(queries.map((query) => [query.get("check_name"), query.get("app_id")]), [["ci / passed", "15368"], ["Claude reviewer", APP_ID]]);
});

test("the token is limited to the one repo, can read code but never write it, and signs every call", async () => {
    const { gateway, sent } = gatewayWith();

    await gateway.readPullRequest(12);

    assert.deepEqual(sentTo(sent, "POST", "/app/installations/5/access_tokens")[0]?.body, {
        permissions: { checks: "write", contents: "read", pull_requests: "write" },
        repositories: ["paramorph-core"],
    });
    assert.equal(sentTo(sent, "GET", "/repos/example/paramorph-core/pulls/12")[0]?.authorization, `Bearer ${INSTALLATION_TOKEN}`);
});

test("a release with 250 or more commits cannot be traced", async () => {
    const commits = Array.from({ length: 250 }, () => ({ sha: HEAD_COMMIT }));
    const { gateway } = gatewayWith({ "GET /repos/example/paramorph-core/pulls/12/commits": commits });

    const commitIds = await gateway.listCommitIds(12);

    assert.equal(commitIds.isOk && commitIds.value, null);
});

test("a commit counts as passed work only when its pull request's check passed", async () => {
    const sourceHead = "5".repeat(40);
    const pulls = [{ base: { ref: "develop" }, head: { sha: sourceHead }, merged_at: "2026-12-20T00:00:00Z" }];
    const checkRuns = (conclusion: string) => ({ check_runs: [{ conclusion, external_id: "", id: 1, output: { title: "" }, status: "completed" }] });
    const passed = gatewayWith({ [`GET /repos/example/paramorph-core/commits/${HEAD_COMMIT}/pulls`]: pulls, [`GET /repos/example/paramorph-core/commits/${sourceHead}/check-runs`]: checkRuns("success") });
    const failed = gatewayWith({ [`GET /repos/example/paramorph-core/commits/${HEAD_COMMIT}/pulls`]: pulls, [`GET /repos/example/paramorph-core/commits/${sourceHead}/check-runs`]: checkRuns("failure") });

    const results = [await passed.gateway.isCommitFromPassedPullRequest(HEAD_COMMIT), await failed.gateway.isCommitFromPassedPullRequest(HEAD_COMMIT)];

    assert.deepEqual(results.map((result) => result.isOk && result.value), [true, false]);
});
