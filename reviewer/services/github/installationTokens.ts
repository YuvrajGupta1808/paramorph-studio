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
    /** Reads the App key in PEM form. Fails when it is missing or not a private key, or when the Keychain does not answer or ends with an error. */
    readPrivateKey: () => Promise<Result<string>>;
}

interface Installation {
    /** Null when GitHub's answer names none. */
    appSlug: string | null;
    id: number;
}

interface CachedToken {
    expiresAtMilliseconds: number;
    token: string;
}

// GitHub adds this to an App's slug where it shows the App as an author.
const BOT_LOGIN_SUFFIX = "[bot]";
// GitHub's installation tokens last one hour, and one this close to expiry is replaced. Every
// single request asks for its token again, so the length of a review does not matter. Two uses
// hold one token for longer. A git fetch ends within GIT_TIMEOUT_MILLISECONDS in main.ts, which
// this margin covers. A paged list uses one token for all its pages. With slow answers and
// retries on many pages it can outlast the margin: the list then fails, and nothing passes.
const REFRESH_MARGIN_MILLISECONDS = 20 * 60 * 1000;

function readInstallation(body: unknown): Installation | null {
    const response = body as { app_slug?: unknown; id?: unknown } | null;
    if (typeof response?.id !== "number") {
        return null;
    }
    const appSlug = typeof response.app_slug === "string" && response.app_slug !== "" ? response.app_slug : null;
    return { appSlug, id: response.id };
}

function readTokenResponse(body: unknown): Result<CachedToken> {
    const response = body as { expires_at?: unknown; token?: unknown } | null;
    if (typeof response?.token !== "string" || typeof response.expires_at !== "string") {
        return fail("invalid-output", "the installation token response had no token");
    }
    return succeed({ expiresAtMilliseconds: Date.parse(response.expires_at), token: response.token });
}

/** Mints one-hour installation tokens, each limited to one repo and to the rights asked for. */
export class InstallationTokens {
    #appLogin: string | null = null;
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
    async obtainToken(repository: RepositoryIdentity, permissions: TokenPermissions): Promise<Result<string>> {
        const cacheKey = `${repository.owner}/${repository.name}:${JSON.stringify(permissions)}`;
        const cached = this.#cache.get(cacheKey);
        if (cached !== undefined && cached.expiresAtMilliseconds - this.#options.clock.now().getTime() > REFRESH_MARGIN_MILLISECONDS) {
            return succeed(cached.token);
        }
        const minted = await this.#mint(repository, permissions);
        if (!minted.isOk) {
            return minted;
        }
        this.#cache.set(cacheKey, minted.value);
        return succeed(minted.value.token);
    }

    /**
     * Gives the login that GitHub shows on what the App posts. It is the same in every repo, so it is read once.
     * @param repository A repo the App is installed on.
     * @returns The login, such as "paramorph-code-reviewer[bot]", or a failure when GitHub does not give it.
     */
    async readAppLogin(repository: RepositoryIdentity): Promise<Result<string>> {
        if (this.#appLogin !== null) {
            return succeed(this.#appLogin);
        }
        const authorization = await this.#buildAppAuthorization();
        if (!authorization.isOk) {
            return authorization;
        }
        const installation = await this.#findInstallation(repository, authorization.value);
        if (!installation.isOk) {
            return installation;
        }
        if (installation.value.appSlug === null) {
            return fail("invalid-output", `the App installation of ${repository.name} names no App`);
        }
        this.#appLogin = `${installation.value.appSlug}${BOT_LOGIN_SUFFIX}`;
        return succeed(this.#appLogin);
    }

    async #buildAppAuthorization(): Promise<Result<string>> {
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

    async #findInstallation(repository: RepositoryIdentity, authorization: string): Promise<Result<Installation>> {
        const response = await this.#options.api.request({
            authorization,
            method: "GET",
            path: `/repos/${repository.owner}/${repository.name}/installation`,
        });
        if (!response.isOk) {
            return response;
        }
        const installation = readInstallation(response.value.body);
        return installation === null ? fail("invalid-output", `no App installation found for ${repository.name}`) : succeed(installation);
    }

    async #mint(repository: RepositoryIdentity, permissions: TokenPermissions): Promise<Result<CachedToken>> {
        const authorization = await this.#buildAppAuthorization();
        if (!authorization.isOk) {
            return authorization;
        }
        const installation = await this.#findInstallation(repository, authorization.value);
        if (!installation.isOk) {
            return installation;
        }
        const response = await this.#options.api.request({
            authorization: authorization.value,
            body: { permissions, repositories: [repository.name] },
            method: "POST",
            path: `/app/installations/${installation.value.id}/access_tokens`,
        });
        return response.isOk ? readTokenResponse(response.value.body) : response;
    }
}
