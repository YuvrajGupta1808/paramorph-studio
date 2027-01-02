import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubApiClient } from "../../../../services/github/githubApiClient.ts";
import { InstallationTokens } from "../../../../services/github/installationTokens.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { buildRepository, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";

const ONE_HOUR_MILLISECONDS = 60 * 60 * 1000;
const REFRESH_MARGIN_MILLISECONDS = 20 * 60 * 1000;
const START_MILLISECONDS = Date.parse("2026-12-25T12:00:00Z");

/** Creates tokens over a fake GitHub that numbers them and lets each one last an hour, with a clock that a test moves on. */
function createTokensWithClock() {
    const time = { nowMilliseconds: START_MILLISECONDS };
    let mintedCount = 0;
    const fetchFunction = async (url: string | URL | Request) => {
        if (!String(url).endsWith("/access_tokens")) {
            return Response.json({ app_slug: "test-reviewer", id: 5 });
        }
        mintedCount += 1;
        return Response.json({ expires_at: new Date(time.nowMilliseconds + ONE_HOUR_MILLISECONDS).toISOString(), token: `test-token-${mintedCount}` });
    };
    const api = new GitHubApiClient({ attemptLimit: 1, baseUrl: "https://api.github.invalid", fetchFunction, retryDelayMilliseconds: 1, sleep: async () => undefined, timeoutMilliseconds: 1000 });
    const clock = { now: () => new Date(time.nowMilliseconds) };
    const tokens = new InstallationTokens({ api, appId: "424242", clock, readPrivateKey: async () => succeed(TEST_PRIVATE_KEY_PEM) });
    return { time, tokens };
}

for (const [description, remainingMilliseconds, expectedToken] of [
    ["more than 20 minutes from its end is used again", REFRESH_MARGIN_MILLISECONDS + 1, "test-token-1"],
    ["20 minutes from its end is replaced", REFRESH_MARGIN_MILLISECONDS, "test-token-2"],
    ["past its end is replaced", -1, "test-token-2"],
] as const) {
    test(`a token ${description}`, async () => {
        const { time, tokens } = createTokensWithClock();
        await tokens.obtainToken(buildRepository(), { contents: "read" });
        time.nowMilliseconds = START_MILLISECONDS + ONE_HOUR_MILLISECONDS - remainingMilliseconds;

        const token = await tokens.obtainToken(buildRepository(), { contents: "read" });

        assert.deepEqual(token, succeed(expectedToken));
    });
}

/** Creates tokens over a fake GitHub that answers these two calls. */
function createTokensWithAnswers(installation: unknown, accessToken: unknown, privateKey: string = TEST_PRIVATE_KEY_PEM) {
    const fetchFunction = async (url: string | URL | Request) => Response.json(String(url).endsWith("/access_tokens") ? accessToken : installation);
    const api = new GitHubApiClient({ attemptLimit: 1, baseUrl: "https://api.github.invalid", fetchFunction, retryDelayMilliseconds: 1, sleep: async () => undefined, timeoutMilliseconds: 1000 });
    const clock = { now: () => new Date(START_MILLISECONDS) };
    return new InstallationTokens({ api, appId: "424242", clock, readPrivateKey: async () => succeed(privateKey) });
}

for (const [situation, installation, accessToken, privateKey, failure] of [
    ["the answer holds no token", { id: 5 }, {}, TEST_PRIVATE_KEY_PEM, fail("invalid-output", "the installation token response had no token")],
    ["the stored key cannot sign", { id: 5 }, {}, "not a key", fail("invalid-input", "the App key in the Keychain is not a valid private key")],
    ["the answer holds no installation", {}, {}, TEST_PRIVATE_KEY_PEM, fail("invalid-output", "no App installation found for paramorph-core")],
] as const) {
    test(`no token is given when ${situation}`, async () => {
        const source = createTokensWithAnswers(installation, accessToken, privateKey);

        const token = await source.obtainToken(buildRepository(), { contents: "read" });

        assert.deepEqual(token, failure);
    });
}
