import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { Clock } from "../../utils/clock.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import { createAppJsonWebToken } from "./appJsonWebToken.ts";
import type { GitHubApiClient } from "./githubApiClient.ts";

/** The rights a token asks for, as GitHub names them. */
export type TokenPermissions = Readonly<Record<string, "read" | "write">>;

/** What a token source needs. The key is read only when a token is minted, and never stored on disk. */
export interface InstallationTokenOptions {
    api: GitHubApiClient;
    appId: string;
    clock: Clock;
    readPrivateKey: () => Promise<Result<string>>;
}

interface CachedToken {
    expiresAt: number;
    token: string;
}

// GitHub's installation tokens last one hour, and one this close to expiry is replaced. Every
// single request asks for its token again, so the length of a review does not matter. Two uses
// hold one token for longer. A git fetch ends within GIT_TIMEOUT_MILLISECONDS in main.ts, which
// this margin covers. A paged list uses one token for all its pages. With slow answers and
// retries on many pages it can outlast the margin: the list then fails, and nothing passes.
const REFRESH_MARGIN_MILLISECONDS = 20 * 60 * 1000;

function readTokenResponse(body: unknown): Result<CachedToken> {
    const response = body as { expires_at?: unknown; token?: unknown } | null;
    if (typeof response?.token !== "string" || typeof response.expires_at !== "string") {
        return fail("invalid-output", "the installation token response had no token");
    }
    return succeed({ expiresAt: Date.parse(response.expires_at), token: response.token });
}

/** Mints one-hour installation tokens, each limited to one repo and to the rights asked for. */
export class InstallationTokens {
    #cache = new Map<string, CachedToken>();
    #options: InstallationTokenOptions;

    /** @param options The API client, App ID, clock and a way to read the App key. */
    constructor(options: InstallationTokenOptions) {
        this.#options = options;
    }

    /**
     * Gives a token for one repo.
     * @param repository The only repo the token may touch.
     * @param permissions The only rights the token gets.
     * @returns The token, or a failure when the App is not installed there or cannot be signed in.
     */
    async tokenFor(repository: RepositoryIdentity, permissions: TokenPermissions): Promise<Result<string>> {
        const cacheKey = `${repository.owner}/${repository.name}:${JSON.stringify(permissions)}`;
        const cached = this.#cache.get(cacheKey);
        if (cached !== undefined && cached.expiresAt - this.#options.clock.now().getTime() > REFRESH_MARGIN_MILLISECONDS) {
            return succeed(cached.token);
        }
        const minted = await this.#mint(repository, permissions);
        if (!minted.isOk) {
            return minted;
        }
        this.#cache.set(cacheKey, minted.value);
        return succeed(minted.value.token);
    }

    async #appAuthorization(): Promise<Result<string>> {
        const privateKey = await this.#options.readPrivateKey();
        if (!privateKey.isOk) {
            return privateKey;
        }
        try {
            return succeed(`Bearer ${createAppJsonWebToken(this.#options.appId, privateKey.value, this.#options.clock.now())}`);
        } catch {
            return fail("invalid-input", "the App key in the Keychain is not a valid private key");
        }
    }

    async #mint(repository: RepositoryIdentity, permissions: TokenPermissions): Promise<Result<CachedToken>> {
        const authorization = await this.#appAuthorization();
        if (!authorization.isOk) {
            return authorization;
        }
        const installation = await this.#options.api.request({
            authorization: authorization.value,
            method: "GET",
            path: `/repos/${repository.owner}/${repository.name}/installation`,
        });
        if (!installation.isOk) {
            return installation;
        }
        const installationId = (installation.value.body as { id?: unknown } | null)?.id;
        if (typeof installationId !== "number") {
            return fail("invalid-output", `no App installation found for ${repository.name}`);
        }
        const response = await this.#options.api.request({
            authorization: authorization.value,
            body: { permissions, repositories: [repository.name] },
            method: "POST",
            path: `/app/installations/${installationId}/access_tokens`,
        });
        return response.isOk ? readTokenResponse(response.value.body) : response;
    }
}
