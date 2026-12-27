import { fail, type Result, succeed } from "../../utils/result.ts";

/** One call to the GitHub REST API. */
export interface ApiRequest {
    accept?: string;
    body?: unknown;
    /** True for a call that must not arrive twice. A failure can then mean that only the answer was lost. */
    isSentOnce?: boolean;
    method: "DELETE" | "GET" | "POST";
    path: string;
    /** "Bearer <token>". Never logged. */
    authorization: string;
}

/** A successful response. The body is parsed JSON, or text for a raw media type. */
export interface ApiResponse {
    body: unknown;
    linkHeader: string | null;
    status: number;
}

/** The client's limits. */
export interface ApiClientOptions {
    attemptLimit: number;
    baseUrl: string;
    fetchFunction: typeof fetch;
    retryDelayMilliseconds: number;
    sleep: (milliseconds: number) => Promise<void>;
    timeoutMilliseconds: number;
}

const API_VERSION = "2022-11-28";
const DEFAULT_ACCEPT = "application/vnd.github+json";
const HTTP_NO_CONTENT = 204;
const HTTP_NOT_FOUND = 404;
const HTTP_SERVER_ERROR = 500;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_UNPROCESSABLE = 422;
const JSON_CONTENT_TYPE_PATTERN = /^application\/json\b/i;
const NEXT_LINK_PATTERN = /<([^>]+)>;\s*rel="next"/;
// GitHub lists at most 3,000 files for a pull request, 100 a page.
const PAGE_LIMIT = 30;
const RATE_LIMIT_STATUSES: readonly number[] = [403, HTTP_TOO_MANY_REQUESTS];
const USER_AGENT = "paramorph-claude-reviewer";

type AttemptOutcome = { isRetryable: boolean; result: Result<ApiResponse> };

// Only the method and path, never the query or body, so a log line cannot carry data.
function describe(request: ApiRequest): string {
    return `${request.method} ${request.path.split("?")[0]}`;
}

function isRetryableStatus(response: Response): boolean {
    if (response.status >= HTTP_SERVER_ERROR || response.status === HTTP_TOO_MANY_REQUESTS) {
        return true;
    }
    return RATE_LIMIT_STATUSES.includes(response.status) && response.headers.get("x-ratelimit-remaining") === "0";
}

function parseBody(response: Response, text: string): unknown {
    if (response.status === HTTP_NO_CONTENT) {
        return null;
    }
    // Only plain JSON is parsed. GitHub's raw media type, application/vnd.github.raw+json, carries a file's own text.
    const isJson = JSON_CONTENT_TYPE_PATTERN.test(response.headers.get("content-type") ?? "");
    return isJson && text.length > 0 ? JSON.parse(text) : text;
}

// The message names the method, path and status only: a response body can echo a token.
function failureFor(request: ApiRequest, status: number): Result<ApiResponse> {
    const where = `${describe(request)} returned ${status}`;
    if (status === HTTP_NOT_FOUND) {
        return fail("not-found", where);
    }
    if (status >= HTTP_SERVER_ERROR || RATE_LIMIT_STATUSES.includes(status)) {
        return fail("unavailable", where);
    }
    return fail(status === HTTP_UNPROCESSABLE ? "unprocessable" : "rejected", where);
}

/** Calls the GitHub REST API with a timeout and a limited number of retries. */
export class GitHubApiClient {
    #options: ApiClientOptions;

    /** @param options Limits, the fetch function and a sleep function, passed in so tests can fake them. */
    constructor(options: ApiClientOptions) {
        this.#options = options;
    }

    /**
     * Sends one request. Unless it may be sent only once, it is sent again after a network failure or a timeout, also
     * while the answer is read, and after a server error or a rate limit.
     * @param request The call.
     * @returns The response, or a failure that names the call and status but not its body.
     */
    async request(request: ApiRequest): Promise<Result<ApiResponse>> {
        const attemptLimit = request.isSentOnce === true ? 1 : this.#options.attemptLimit;
        let outcome: AttemptOutcome = { isRetryable: true, result: fail("unavailable", "no attempt made") };
        for (let attempt = 1; attempt <= attemptLimit; attempt += 1) {
            outcome = await this.#attempt(request);
            if (!outcome.isRetryable) {
                return outcome.result;
            }
            if (attempt < attemptLimit) {
                await this.waitBeforeRetry(attempt);
            }
        }
        return outcome.result;
    }

    /**
     * Reads every page of a list endpoint, up to a fixed page limit.
     * @param request A GET request for the first page.
     * @returns Every element of every page, or a failure: the first one, or pages left past the limit.
     */
    async requestAllPages(request: ApiRequest): Promise<Result<unknown[]>> {
        const elements: unknown[] = [];
        let path: string | null = request.path;
        for (let page = 0; path !== null && page < PAGE_LIMIT; page += 1) {
            const response = await this.request({ ...request, path });
            if (!response.isOk) {
                return response;
            }
            if (!Array.isArray(response.value.body)) {
                return fail("invalid-output", `${describe(request)} did not return a list`);
            }
            elements.push(...response.value.body);
            path = this.#nextPath(response.value.linkHeader);
        }
        if (path !== null) {
            return fail("invalid-output", `${describe(request)} has more than ${PAGE_LIMIT} pages`);
        }
        return succeed(elements);
    }

    /**
     * Waits before a call is made again. The wait doubles with each attempt.
     * @param attempt The number of the attempt that failed, from 1.
     */
    waitBeforeRetry(attempt: number): Promise<void> {
        return this.#options.sleep(this.#options.retryDelayMilliseconds * 2 ** (attempt - 1));
    }

    #nextPath(linkHeader: string | null): string | null {
        const next = linkHeader?.match(NEXT_LINK_PATTERN)?.[1];
        if (next === undefined || !next.startsWith(this.#options.baseUrl)) {
            return null;
        }
        return next.slice(this.#options.baseUrl.length);
    }

    async #attempt(request: ApiRequest): Promise<AttemptOutcome> {
        let response: Response;
        let text = "";
        try {
            response = await this.#options.fetchFunction(`${this.#options.baseUrl}${request.path}`, {
                body: request.body === undefined ? undefined : JSON.stringify(request.body),
                headers: {
                    accept: request.accept ?? DEFAULT_ACCEPT,
                    authorization: request.authorization,
                    "user-agent": USER_AGENT,
                    "x-github-api-version": API_VERSION,
                },
                method: request.method,
                signal: AbortSignal.timeout(this.#options.timeoutMilliseconds),
            });
            // The time limit runs on while the body arrives, and the connection can still break.
            if (response.ok) {
                text = await response.text();
            }
        } catch (error) {
            const category = (error as Error).name === "TimeoutError" ? "timeout" : "unavailable";
            return { isRetryable: true, result: fail(category, `${describe(request)} failed: ${(error as Error).name}`) };
        }
        if (!response.ok) {
            await response.body?.cancel();
            return { isRetryable: isRetryableStatus(response), result: failureFor(request, response.status) };
        }
        return { isRetryable: false, result: this.#parse(request, response, text) };
    }

    #parse(request: ApiRequest, response: Response, text: string): Result<ApiResponse> {
        try {
            return succeed({ body: parseBody(response, text), linkHeader: response.headers.get("link"), status: response.status });
        } catch {
            return fail("invalid-output", `${describe(request)} returned a body that is not JSON`);
        }
    }
}
