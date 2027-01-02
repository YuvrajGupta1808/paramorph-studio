import assert from "node:assert/strict";
import { test } from "node:test";
import { GitHubApiClient } from "../../../../services/github/githubApiClient.ts";
import { GitHubReviewGateway } from "../../../../services/github/githubReviewGateway.ts";
import { InstallationTokens } from "../../../../services/github/installationTokens.ts";
import { postReport } from "../../../../services/review/postReport.ts";
import { fail, type Result, succeed } from "../../../../utils/result.ts";
import { BASE_COMMIT, buildRepository, HEAD_COMMIT, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";
import { fixedClock, RecordingLogger } from "../../../fakes/fakeServices.ts";

const APP_ID = "424242";
const APP_LOGIN = "test-reviewer[bot]";
const INSTALLATION_TOKEN = "test-token-not-real";

interface SentRequest {
    authorization: string;
    body: Record<string, unknown> | null;
    method: string;
    path: string;
}

/** A gateway over a fake GitHub that answers by method and path, and records every request. An answer whose path ends in "?page=2" is the second page. A function is called for each request, and can throw to lose the answer. "waits" lists the waits, which take no time. */
function createTestGateway(answers: Record<string, unknown> = {}, privateKey: Result<string> = succeed(TEST_PRIVATE_KEY_PEM)) {
    const sent: SentRequest[] = [];
    const waits = { milliseconds: [] as number[], onWait: () => undefined as unknown };
    const sleep = async (milliseconds: number) => {
        waits.milliseconds.push(milliseconds);
        waits.onWait();
    };
    const fetchFunction = async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url).replace("https://api.github.invalid", "");
        const method = init?.method ?? "GET";
        const sentHeaders = init?.headers as Record<string, string>;
        sent.push({ authorization: sentHeaders.authorization ?? "", body: init?.body === undefined ? null : JSON.parse(String(init.body)), method, path });
        const defaults: Record<string, unknown> = {
            "GET /repos/example/paramorph-core/installation": { app_slug: "test-reviewer", id: 5 },
            "POST /app/installations/5/access_tokens": { expires_at: "2026-12-25T13:00:00Z", token: INSTALLATION_TOKEN },
        };
        const key = `${method} ${path.split("?")[0]}`;
        const secondPage = `${key}?page=2`;
        const answer = answers[`${method} ${path}`] ?? answers[key] ?? defaults[key] ?? {};
        const body = typeof answer === "function" ? answer() : answer;
        if (body instanceof Response) {
            return body;
        }
        const headers = new Headers({ "content-type": "application/json" });
        if (secondPage in answers && !path.endsWith("?page=2")) {
            headers.set("link", `<https://api.github.invalid${secondPage.replace(`${method} `, "")}>; rel="next"`);
        }
        return new Response(JSON.stringify(body), { headers, status: 200 });
    };
    const api = new GitHubApiClient({ attemptLimit: 2, baseUrl: "https://api.github.invalid", fetchFunction, retryDelayMilliseconds: 1, sleep, timeoutMilliseconds: 1000 });
    const tokens = new InstallationTokens({ api, appId: APP_ID, clock: fixedClock, readPrivateKey: async () => privateKey });
    return { gateway: new GitHubReviewGateway({ api, appId: APP_ID, repository: buildRepository({ owner: "example" }), tokens }), sent, waits };
}

const listSentTo = (sent: SentRequest[], method: string, pathStart: string) => sent.filter((request) => request.method === method && request.path.startsWith(pathStart));

test("a review is posted with the event the decision gave, on the head commit, with its comments", async () => {
    const { gateway, sent } = createTestGateway({ "GET /repos/example/paramorph-core/pulls/12/reviews": [] });
    const comments = [{ body: "A finding", line: 3, path: "src/volume.ts", side: "RIGHT" }] as const;

    await gateway.postReview(12, { body: "text", comments, commitId: HEAD_COMMIT, event: "REQUEST_CHANGES" });

    assert.deepEqual(listSentTo(sent, "POST", "/repos/example/paramorph-core/pulls/12/reviews")[0]?.body, { body: "text", comments, commit_id: HEAD_COMMIT, event: "REQUEST_CHANGES" });
});

test("ci / passed counts only from GitHub Actions", async () => {
    const { gateway, sent } = createTestGateway();

    await gateway.readPipelineState(HEAD_COMMIT);

    const queries = listSentTo(sent, "GET", `/repos/example/paramorph-core/commits/${HEAD_COMMIT}/check-runs`).map((request) => new URL(request.path, "https://x.invalid").searchParams);
    assert.deepEqual(queries.map((query) => [query.get("check_name"), query.get("app_id")]), [["ci / passed", "15368"]]);
});

test("every run of ci / passed is asked for, not only the latest of each suite", async () => {
    const { gateway, sent } = createTestGateway();

    await gateway.readPipelineState(HEAD_COMMIT);

    assert.match(sent.find((request) => request.path.includes("/check-runs?"))?.path ?? "", /&filter=all&/);
});

test("the newest run of ci / passed decides", async () => {
    const checkRuns = [{ conclusion: "success", id: 2, status: "completed" }, { conclusion: "failure", id: 1, status: "completed" }];
    const { gateway } = createTestGateway({ [`GET /repos/example/paramorph-core/commits/${HEAD_COMMIT}/check-runs`]: { check_runs: checkRuns } });

    const pipelineState = await gateway.readPipelineState(HEAD_COMMIT);

    assert.deepEqual(pipelineState, succeed("passed"));
});

async function readTokenRequest() {
    const { gateway, sent } = createTestGateway();
    await gateway.readPullRequest(12);
    return { asked: listSentTo(sent, "POST", "/app/installations/5/access_tokens")[0]?.body, sent };
}

test("the token is limited to the one repo", async () => {
    const { asked } = await readTokenRequest();

    assert.deepEqual(asked?.repositories, ["paramorph-core"]);
});

test("the token can read code and checks but never write them", async () => {
    const { asked } = await readTokenRequest();

    assert.deepEqual(asked?.permissions, { checks: "read", contents: "read", pull_requests: "write" });
});

test("the token signs a call to the repo", async () => {
    const { sent } = await readTokenRequest();

    assert.equal(listSentTo(sent, "GET", "/repos/example/paramorph-core/pulls/12")[0]?.authorization, `Bearer ${INSTALLATION_TOKEN}`);
});

test("a release with 250 or more commits cannot be traced", async () => {
    const commits = Array.from({ length: 250 }, () => ({ sha: HEAD_COMMIT }));
    const { gateway } = createTestGateway({ "GET /repos/example/paramorph-core/pulls/12/commits": commits });

    const commitIds = await gateway.listCommitIds(12);

    assert.equal(commitIds.isOk && commitIds.value, null);
});

const SOURCE_HEAD = "5".repeat(40);
const MERGED_PULLS = [{ base: { ref: "develop" }, head: { sha: SOURCE_HEAD }, merged_at: "2026-12-20T00:00:00Z", number: 7 }];
const PULLS_OF_COMMIT = `GET /repos/example/paramorph-core/commits/${HEAD_COMMIT}/pulls`;
const REVIEWS_PATH = "/repos/example/paramorph-core/pulls/7/reviews";
const buildReview = (state: string, body = "", id = 1) => ({ body, commit_id: SOURCE_HEAD, id, state, user: { login: APP_LOGIN, type: "Bot" } });

for (const [description, reviews, isPassed] of [
    ["approved it", [buildReview("APPROVED")], true],
    ["approved it after requesting changes", [buildReview("CHANGES_REQUESTED"), buildReview("APPROVED")], true],
    ["accepted it for the owner after leaving it to them", [buildReview("COMMENTED"), buildReview("APPROVED")], true],
    ["requested changes after an approval", [buildReview("APPROVED"), buildReview("CHANGES_REQUESTED")], false],
    ["left it to the owner after an approval", [buildReview("APPROVED"), buildReview("COMMENTED")], false],
    ["had its approval dismissed", [buildReview("DISMISSED")], false],
    ["never reviewed it", [], false],
] as const) {
    test(`a merged change ${isPassed ? "counts" : "does not count"} as passed work when the reviewer ${description}`, async () => {
        const { gateway } = createTestGateway({ [PULLS_OF_COMMIT]: MERGED_PULLS, [`GET ${REVIEWS_PATH}`]: reviews });

        const passed = await gateway.isCommitFromPassedPullRequest(HEAD_COMMIT);

        assert.deepEqual(passed, succeed(isPassed));
    });
}

test("the newest review is found on a later page", async () => {
    const { gateway } = createTestGateway({ [`GET ${REVIEWS_PATH}`]: [buildReview("APPROVED")], [`GET ${REVIEWS_PATH}?page=2`]: [buildReview("CHANGES_REQUESTED", "text")] });

    const latestReview = await gateway.readLatestReview(7, SOURCE_HEAD);

    assert.deepEqual(latestReview, succeed({ body: "text", id: 1, state: "CHANGES_REQUESTED" }));
});

test("every page of the comments on a pull request is read, so comment 101 is there", async () => {
    const path = "GET /repos/example/paramorph-core/issues/12/comments";
    const buildComment = (id: number) => ({ body: `comment ${id}`, user: { login: "ada" } });
    const { gateway } = createTestGateway({ [path]: Array.from({ length: 100 }, (_, index) => buildComment(index + 1)), [`${path}?page=2`]: [buildComment(101)] });

    const comments = await gateway.listComments(12);

    assert.deepEqual(comments.isOk && [comments.value.length, comments.value[100]?.body], [101, "comment 101"]);
});

const LIST_READERS: Record<string, (gateway: GitHubReviewGateway) => Promise<Result<unknown>>> = {
    "issues/12/comments": (gateway) => gateway.listComments(12),
    "pulls": (gateway) => gateway.listOpenPullRequests(),
    "pulls/12/commits": (gateway) => gateway.listCommitIds(12),
    "pulls/12/files": (gateway) => gateway.listChangedFiles(12),
    "pulls/12/reviews": (gateway) => gateway.readLatestReview(12, HEAD_COMMIT),
};
for (const [path, readList] of Object.entries(LIST_READERS)) {
    test(`an answer for ${path} that is no list is a failure, not an empty list`, async () => {
        const request = `GET /repos/example/paramorph-core/${path}`;
        const { gateway } = createTestGateway({ [request]: {} });

        const list = await readList(gateway);

        assert.deepEqual(list, fail("invalid-output", `${request} did not return a list`));
    });
}

test("the review threads are asked for with the repo and the number, and a comment past the first page with its thread", async () => {
    const firstComments = { nodes: [{ author: { login: "ada" }, body: "one" }], pageInfo: { endCursor: "comment-1", hasNextPage: true } };
    const lastPageInfo = { endCursor: null, hasNextPage: false };
    const answers = [
        { data: { repository: { pullRequest: { reviewThreads: { nodes: [{ comments: firstComments, id: "thread-1", isResolved: false }], pageInfo: lastPageInfo } } } } },
        { data: { node: { comments: { nodes: [{ author: { login: "ada" }, body: "two" }], pageInfo: lastPageInfo } } } },
    ];
    const { gateway, sent } = createTestGateway({ "POST /graphql": () => answers.shift() });

    const threads = await gateway.listReviewThreads(12);

    assert.deepEqual(threads, { isOk: true, value: [{ comments: [{ author: "ada", body: "one" }, { author: "ada", body: "two" }], isResolved: false }] });
    const requests = listSentTo(sent, "POST", "/graphql").map((request) => request.body);
    assert.match(String(requests[0]?.query), /reviewThreads\(first: 100, after: \$cursor\)[^]*comments\(first: 100\)[^]*isResolved/);
    assert.match(String(requests[1]?.query), /node\(id: \$threadId\)[^]*comments\(first: 100, after: \$cursor\)/);
    assert.deepEqual(requests.map((request) => request?.variables), [{ cursor: null, name: "paramorph-core", number: 12, owner: "example" }, { cursor: "comment-1", threadId: "thread-1" }]);
});

test("the App's login is read once for all reviews", async () => {
    const { gateway, sent } = createTestGateway({ [`GET ${REVIEWS_PATH}`]: [buildReview("APPROVED")] });
    await gateway.readLatestReview(7, SOURCE_HEAD);
    const requestsBefore = sent.length;

    await gateway.readLatestReview(7, SOURCE_HEAD);

    assert.deepEqual(sent.slice(requestsBefore).map(({ path }) => path.split("?")[0]), [REVIEWS_PATH]);
});

test("no review counts while GitHub does not name the App", async () => {
    const { gateway } = createTestGateway({ "GET /repos/example/paramorph-core/installation": { id: 5 }, [`GET ${REVIEWS_PATH}`]: [buildReview("APPROVED")] });

    const latestReview = await gateway.readLatestReview(7, SOURCE_HEAD);

    assert.deepEqual(latestReview, fail("invalid-output", "the App installation of paramorph-core names no App"));
});

/**
 * What happens to a post that does not simply succeed. The answer to a "drafted", a "dropped" and a "stored" one is lost:
 * the first left a draft and only the stored one arrived. A "refused" one gets a 422. Before a "refused-late" one, an
 * earlier try arrived after all, and before a "refused-beside-draft" one, an earlier try left a draft.
 */
type PostFate = "drafted" | "dropped" | "refused" | "refused-beside-draft" | "refused-late" | "stored";

const DRAFT_ID = 90;
const DRAFT_PATH = `${REVIEWS_PATH}/${DRAFT_ID}`;
const LOST_FATES: readonly (PostFate | undefined)[] = ["drafted", "dropped", "stored"];
const STATES_BY_FATE: Partial<Record<PostFate, string>> = { drafted: "PENDING", "refused-beside-draft": "PENDING", "refused-late": "APPROVED", stored: "APPROVED" };

const buildDraft = () => buildReview("PENDING", "", DRAFT_ID);

/** A GitHub that holds these reviews, and that treats the first posts as listed. The draft can be deleted, unless another answer to that is given. */
function createGatewayWithPostFates(postFates: PostFate[], reviews: ReturnType<typeof buildReview>[] = [], answers: Record<string, unknown> = {}) {
    const answerPost = () => {
        const fate = postFates.shift();
        const state = fate === undefined ? "APPROVED" : STATES_BY_FATE[fate];
        if (state !== undefined) {
            reviews.push(state === "PENDING" ? buildDraft() : buildReview(state, "", reviews.length + 1));
        }
        if (LOST_FATES.includes(fate)) {
            throw new TypeError("fetch failed");
        }
        return fate === undefined ? {} : new Response("{}", { status: 422 });
    };
    const deleteDraft = () => reviews.splice(reviews.findIndex(({ id }) => id === DRAFT_ID), 1);
    return { ...createTestGateway({ [`DELETE ${DRAFT_PATH}`]: deleteDraft, [`GET ${REVIEWS_PATH}`]: () => reviews, [`POST ${REVIEWS_PATH}`]: answerPost, ...answers }), reviews };
}

const REVIEW_TO_POST = { body: "text", commitId: SOURCE_HEAD, event: "APPROVE" } as const;

for (const [situation, lostPosts, reviewsBefore, sentCount] of [
    ["whose answer is lost arrived, so it is not sent again", ["stored"], [], 1],
    ["whose answer is lost arrived beside an older review of the commit, so it is not sent again", ["stored"], [buildReview("COMMENTED")], 1],
    ["that did not arrive is sent again", ["dropped"], [], 2],
    ["that did not arrive is sent again beside an older review of the commit", ["dropped"], [buildReview("COMMENTED")], 2],
    ["that arrived only the second time is not sent a third time", ["dropped", "stored"], [], 2],
] as const) {
    test(`a review ${situation}`, async () => {
        const { gateway, reviews, sent } = createGatewayWithPostFates([...lostPosts], [...reviewsBefore]);

        const postResult = await gateway.postReview(7, REVIEW_TO_POST);

        assert.deepEqual([postResult.isOk, listSentTo(sent, "POST", REVIEWS_PATH).length, reviews.length], [true, sentCount, reviewsBefore.length + 1]);
    });
}

test("a review that never arrives is sent three times, then reported", async () => {
    const { gateway, sent } = createGatewayWithPostFates(["dropped", "dropped", "dropped", "dropped"]);

    const postResult = await gateway.postReview(7, REVIEW_TO_POST);

    assert.deepEqual([postResult, listSentTo(sent, "POST", REVIEWS_PATH).length], [fail("unavailable", `POST ${REVIEWS_PATH} failed: TypeError`), 3]);
});

for (const [status, category] of [[400, "rejected"], [404, "not-found"], [422, "unprocessable"]] as const) {
    test(`a review that GitHub refuses with ${status} is sent once`, async () => {
        const refuse = () => new Response("{}", { status });
        const { gateway, sent } = createTestGateway({ [`GET ${REVIEWS_PATH}`]: [], [`POST ${REVIEWS_PATH}`]: refuse });

        const postResult = await gateway.postReview(7, REVIEW_TO_POST);

        assert.deepEqual([postResult, listSentTo(sent, "POST", REVIEWS_PATH).length], [fail(category, `POST ${REVIEWS_PATH} returned ${status}`), 1]);
    });
}

test("each wait after a lost answer is twice as long as the one before", async () => {
    const { gateway, waits } = createGatewayWithPostFates(["dropped", "dropped", "dropped"]);

    await gateway.postReview(7, REVIEW_TO_POST);

    assert.deepEqual(waits.milliseconds, [1, 2, 4]);
});

test("a review that GitHub lists only after the wait is not sent again", async () => {
    const { gateway, reviews, sent, waits } = createGatewayWithPostFates(["dropped"]);
    waits.onWait = () => reviews.push(buildReview("APPROVED"));

    await gateway.postReview(7, REVIEW_TO_POST);

    assert.equal(listSentTo(sent, "POST", REVIEWS_PATH).length, 1);
});

/** @returns The calls that change a review, in order. */
const listWrites = (sent: SentRequest[]) => sent.filter(({ method, path }) => method !== "GET" && path.startsWith(REVIEWS_PATH)).map(({ method, path }) => `${method} ${path}`);

for (const [situation, postFates, reviewsBefore, writes] of [
    ["a draft that was there before is deleted before the first send", [], [buildDraft()], [`DELETE ${DRAFT_PATH}`, `POST ${REVIEWS_PATH}`]],
    ["a draft of another commit is deleted too", [], [{ ...buildDraft(), commit_id: HEAD_COMMIT }], [`DELETE ${DRAFT_PATH}`, `POST ${REVIEWS_PATH}`]],
    ["a draft that a lost answer left is deleted before the next send", ["drafted"], [], [`POST ${REVIEWS_PATH}`, `DELETE ${DRAFT_PATH}`, `POST ${REVIEWS_PATH}`]],
    [
        "a refusal beside a draft is no answer to the review, which is sent again",
        ["dropped", "refused-beside-draft"],
        [],
        [`POST ${REVIEWS_PATH}`, `POST ${REVIEWS_PATH}`, `DELETE ${DRAFT_PATH}`, `POST ${REVIEWS_PATH}`],
    ],
    ["a draft by somebody else is left alone", [], [{ ...buildDraft(), user: { login: "ada", type: "User" } }], [`POST ${REVIEWS_PATH}`]],
] as const) {
    test(situation, async () => {
        const { gateway, sent } = createGatewayWithPostFates([...postFates], [...reviewsBefore]);

        await gateway.postReview(7, REVIEW_TO_POST);

        assert.deepEqual(listWrites(sent), writes);
    });
}

for (const [situation, postFates, reviewsBefore, sentCount] of [["before the first send", [], [buildDraft()], 0], ["after a lost answer", ["drafted"], [], 1]] as const) {
    for (const status of [403, 422, 502]) {
        test(`a draft ${situation} that GitHub does not delete (${status}) ends the post as unavailable`, async () => {
            const refuseDelete = () => new Response("{}", { status });
            const { gateway, sent } = createGatewayWithPostFates([...postFates], [...reviewsBefore], { [`DELETE ${DRAFT_PATH}`]: refuseDelete });

            const postResult = await gateway.postReview(7, REVIEW_TO_POST);

            assert.deepEqual([postResult, listSentTo(sent, "POST", REVIEWS_PATH).length], [fail("unavailable", `DELETE ${DRAFT_PATH} returned ${status}`), sentCount]);
        });
    }
}

test("a draft that GitHub no longer finds does not stop the post", async () => {
    const { gateway, sent } = createGatewayWithPostFates([], [buildDraft()], { [`DELETE ${DRAFT_PATH}`]: () => new Response("{}", { status: 404 }) });

    await gateway.postReview(7, REVIEW_TO_POST);

    assert.equal(listSentTo(sent, "POST", REVIEWS_PATH).length, 1);
});

test("a review that arrived counts as posted, also beside a draft that cannot be deleted", async () => {
    const reviews: ReturnType<typeof buildReview>[] = [];
    const { gateway } = createTestGateway({
        [`DELETE ${DRAFT_PATH}`]: () => new Response("{}", { status: 422 }),
        [`GET ${REVIEWS_PATH}`]: () => reviews,
        [`POST ${REVIEWS_PATH}`]: () => {
            reviews.push(buildReview("APPROVED"), buildDraft());
            return new Response("{}", { status: 502 });
        },
    });

    const postResult = await gateway.postReview(7, REVIEW_TO_POST);

    assert.equal(postResult.isOk, true);
});

const THREADS = [{ body: "A finding", line: 3, path: "src/volume.ts", side: "RIGHT" }] as const;
const WITH_THREADS = { body: "The summary", comments: THREADS };
const WITHOUT_THREADS = { body: "Every finding", comments: [] };

/** Posts a report with a thread, which GitHub treats this way, and returns what it was sent. */
async function postThreads(postFates: PostFate[]) {
    const { gateway, reviews, sent } = createGatewayWithPostFates(postFates);
    const report = { body: WITH_THREADS.body, comments: [...THREADS], fullText: WITHOUT_THREADS.body };
    const postResult = await postReport({ commitId: SOURCE_HEAD, event: "COMMENT", pullRequestNumber: 7, report }, { gateway, logger: new RecordingLogger() });
    const sentForms = listSentTo(sent, "POST", REVIEWS_PATH).map(({ body }) => ({ body: body?.body, comments: body?.comments }));
    return { postResult, reviews, sentForms };
}

// Posting once needs both the gateway and postReport, so these tests run the two together.
for (const [situation, postFates, sentForms] of [
    ["whose answer is lost arrived, so nothing more is sent", ["stored"], [WITH_THREADS]],
    ["that did not arrive is sent again with its threads", ["dropped"], [WITH_THREADS, WITH_THREADS]],
    ["whose threads are refused is sent once more without them", ["refused"], [WITH_THREADS, WITHOUT_THREADS]],
    ["that is refused after it did not arrive is sent once more without its threads", ["dropped", "refused"], [WITH_THREADS, WITH_THREADS, WITHOUT_THREADS]],
    ["that is refused because an earlier try arrived late is not sent without its threads", ["dropped", "refused-late"], [WITH_THREADS, WITH_THREADS]],
    ["that is refused beside a draft is sent again with its threads", ["refused-beside-draft"], [WITH_THREADS, WITH_THREADS]],
    ["without its refused threads whose answer is lost arrived, so nothing more is sent", ["refused", "stored"], [WITH_THREADS, WITHOUT_THREADS]],
    ["without its refused threads that did not arrive is sent again in the same form", ["refused", "dropped"], [WITH_THREADS, WITHOUT_THREADS, WITHOUT_THREADS]],
] as const) {
    test(`a review ${situation}`, async () => {
        const outcome = await postThreads([...postFates]);

        assert.deepEqual([outcome.postResult.isOk, outcome.reviews.length, outcome.sentForms], [true, 1, sentForms]);
    });
}

test("a review that GitHub leaves as a draft at every send is posted once without its threads", async () => {
    const { postResult, reviews, sentForms } = await postThreads(["drafted", "drafted", "drafted"]);

    assert.deepEqual([postResult.isOk, reviews.length, sentForms], [true, 1, [WITH_THREADS, WITH_THREADS, WITH_THREADS, WITHOUT_THREADS]]);
});

for (const [situation, postFates] of [
    ["that never arrives and leaves no draft", ["dropped", "dropped", "dropped"]],
    ["whose last send is refused beside a draft", ["dropped", "dropped", "refused-beside-draft"]],
    ["whose last send leaves no draft, after two that did,", ["drafted", "drafted", "dropped"]],
] as const) {
    test(`a review ${situation} is unavailable and keeps its threads`, async () => {
        const { postResult, sentForms } = await postThreads([...postFates]);

        assert.deepEqual([postResult.isOk || postResult.error.category, sentForms], ["unavailable", [WITH_THREADS, WITH_THREADS, WITH_THREADS]]);
    });
}

test("a refused review is not sent without its threads when it cannot be told whether an earlier try arrived", async () => {
    let readCount = 0;
    let postCount = 0;
    const { gateway, sent } = createTestGateway({
        [`GET ${REVIEWS_PATH}`]: () => {
            readCount += 1;
            return readCount > 2 ? new Response("{}", { status: 502 }) : [];
        },
        [`POST ${REVIEWS_PATH}`]: () => {
            postCount += 1;
            return new Response("{}", { status: postCount === 1 ? 502 : 422 });
        },
    });

    const postResult = await gateway.postReview(7, { ...REVIEW_TO_POST, comments: THREADS });

    assert.deepEqual([postResult, listSentTo(sent, "POST", REVIEWS_PATH).length], [fail("unavailable", `GET ${REVIEWS_PATH} returned 502`), 2]);
});

function throwTimeout(): never {
    throw new DOMException("too slow", "TimeoutError");
}

for (const [situation, answerPost] of [
    ["whose answer came too late", throwTimeout],
    ["whose answer was not JSON", () => new Response('{"id":', { headers: { "content-type": "application/json" } })],
] as const) {
    test(`a review ${situation} counts as posted once GitHub lists it`, async () => {
        const reviews: ReturnType<typeof buildReview>[] = [];
        const storeAndAnswer = () => {
            reviews.push(buildReview("APPROVED"));
            return answerPost();
        };
        const { gateway } = createTestGateway({ [`GET ${REVIEWS_PATH}`]: () => reviews, [`POST ${REVIEWS_PATH}`]: storeAndAnswer });

        const postResult = await gateway.postReview(7, REVIEW_TO_POST);

        assert.equal(postResult.isOk, true);
    });
}

for (const [situation, readableCount, sentCount, failedMethod] of [
    ["before it is sent, so it is not sent", 0, 0, "GET"],
    ["after its answer was lost, so it is not sent again", 1, 1, "POST"],
] as const) {
    test(`the reviews cannot be read ${situation}`, async () => {
        let readCount = 0;
        const readReviews = () => {
            readCount += 1;
            return readCount > readableCount ? new Response("{}", { status: 502 }) : [];
        };
        const loseAnswer = () => new Response("{}", { status: 502 });
        const { gateway, sent } = createTestGateway({ [`GET ${REVIEWS_PATH}`]: readReviews, [`POST ${REVIEWS_PATH}`]: loseAnswer });

        const postResult = await gateway.postReview(7, REVIEW_TO_POST);

        assert.deepEqual([postResult, listSentTo(sent, "POST", REVIEWS_PATH).length], [fail("unavailable", `${failedMethod} ${REVIEWS_PATH} returned 502`), sentCount]);
    });
}

const INSTALLATION_PATH = "/repos/example/paramorph-core/installation";
const answerNotFound = () => new Response("{}", { status: 404 });

for (const [reason, answers, privateKey, failure] of [
    ["the reviews cannot be listed", { [`GET ${REVIEWS_PATH}`]: answerNotFound }, undefined, fail("not-found", `GET ${REVIEWS_PATH} returned 404`)],
    ["the App's key cannot be read", {}, fail("not-found", "no key"), fail("not-found", "no key")],
    ["the App's installation cannot be read", { [`GET ${INSTALLATION_PATH}`]: answerNotFound }, undefined, fail("not-found", `GET ${INSTALLATION_PATH} returned 404`)],
] as const) {
    test(`reading the newest review fails when ${reason}`, async () => {
        const { gateway } = createTestGateway(answers, privateKey);

        const latestReview = await gateway.readLatestReview(7, SOURCE_HEAD);

        assert.deepEqual(latestReview, failure);
    });
}

test("a merged change is no passed work, but a failure, when its reviews cannot be read", async () => {
    const { gateway } = createTestGateway({ [PULLS_OF_COMMIT]: MERGED_PULLS, [`GET ${REVIEWS_PATH}`]: answerNotFound });

    const passed = await gateway.isCommitFromPassedPullRequest(HEAD_COMMIT);

    assert.deepEqual(passed, fail("not-found", `GET ${REVIEWS_PATH} returned 404`));
});

const LISTED_TREE = { tree: [{ path: "standards", type: "tree" }, { path: "standards/dev-bible.md", type: "blob" }], truncated: false };
const STANDARDS_PREFIX = "/repos/YuvrajGupta1808/paramorph-studio";
const STANDARDS_TREE = `GET ${STANDARDS_PREFIX}/git/trees/main`;

/** A gateway to paramorph-studio's main with one file, the Dev Bible, and the list of files given. */
function createGatewayWithStandards(tree: unknown) {
    return createTestGateway({
        [`GET ${STANDARDS_PREFIX}/contents/standards/dev-bible.md`]: () => new Response("# Bible\n", { headers: { "content-type": "application/vnd.github.raw+json" } }),
        [`GET ${STANDARDS_PREFIX}/contents/standards/unknown.md`]: answerNotFound,
        [`GET ${STANDARDS_PREFIX}/installation`]: { app_slug: "test-reviewer", id: 5 },
        [STANDARDS_TREE]: tree,
    });
}

const listStandardsRequests = (sent: SentRequest[]) => listSentTo(sent, "GET", STANDARDS_PREFIX).map(({ path }) => path.replace(STANDARDS_PREFIX, "")).filter((path) => path !== "/installation");

test("a file of the standards is read from main", async () => {
    const { gateway } = createGatewayWithStandards(LISTED_TREE);

    const text = await gateway.readStandardsFile("standards/dev-bible.md");

    assert.deepEqual(text, succeed("# Bible\n"));
});

test("files that the standards do not have cost one request in all", async () => {
    const { gateway, sent } = createGatewayWithStandards(LISTED_TREE);

    const texts = [await gateway.readStandardsFile("standards/unknown.md"), await gateway.readStandardsFile("standards")];

    assert.deepEqual(texts, [succeed(null), succeed(null)]);
    assert.deepEqual(listStandardsRequests(sent), ["/git/trees/main?recursive=1"]);
});

test("files that are read at the same time share one request for the list", async () => {
    const { gateway, sent } = createGatewayWithStandards(LISTED_TREE);

    await Promise.all([gateway.readStandardsFile("standards/unknown.md"), gateway.readStandardsFile("standards/other.md")]);

    assert.deepEqual(listStandardsRequests(sent), ["/git/trees/main?recursive=1"]);
});

test("each file is asked for when GitHub cuts the list of files short", async () => {
    const { gateway, sent } = createGatewayWithStandards({ ...LISTED_TREE, tree: [], truncated: true });

    const texts = [await gateway.readStandardsFile("standards/dev-bible.md"), await gateway.readStandardsFile("standards/unknown.md")];

    assert.deepEqual(texts, [succeed("# Bible\n"), succeed(null)]);
    assert.equal(listSentTo(sent, "GET", `${STANDARDS_PREFIX}/git/trees/main`).length, 1);
});

test("a list of files that cannot be read is a failure, and is asked for again the next time", async () => {
    const answers = [new Response("{}", { status: 403 }), LISTED_TREE];
    const { gateway } = createGatewayWithStandards(() => answers.shift());

    const texts = [await gateway.readStandardsFile("standards/dev-bible.md"), await gateway.readStandardsFile("standards/dev-bible.md")];

    assert.deepEqual(texts, [fail("unavailable", `${STANDARDS_TREE} returned 403`), succeed("# Bible\n")]);
});

for (const [name, tree, message] of [
    ["an answer without a list of files", { message: "no tree here" }, "the list of files had no files"],
    ["a list with an entry that has no path", { tree: [{ type: "blob" }], truncated: false }, "an entry in the list of files had no path"],
    ["a list with an entry that is no object", { tree: [null], truncated: false }, "an entry in the list of files had no path"],
] as const) {
    test(`${name} is a failure, not an empty standard`, async () => {
        const { gateway } = createGatewayWithStandards(tree);

        const text = await gateway.readStandardsFile("standards/dev-bible.md");

        assert.deepEqual(text, fail("invalid-output", message));
    });
}

const BRANCH_PATH = "GET /repos/example/paramorph-core/git/ref/heads/develop";
const COMPARE_PATH = `GET /repos/example/paramorph-core/compare/${SOURCE_HEAD}...${HEAD_COMMIT}`;

test("the head of a branch is the commit its reference points at", async () => {
    const { gateway } = createTestGateway({ [BRANCH_PATH]: { object: { sha: HEAD_COMMIT } } });

    const head = await gateway.readBranchHead("develop");

    assert.deepEqual(head, succeed(HEAD_COMMIT));
});

test("a branch reference without a commit is a failure", async () => {
    const { gateway } = createTestGateway({ [BRANCH_PATH]: {} });

    const head = await gateway.readBranchHead("develop");

    assert.deepEqual(head, fail("invalid-output", "the branch response had no commit"));
});

test("the merge base is the one that the comparison names", async () => {
    const { gateway } = createTestGateway({ [COMPARE_PATH]: { merge_base_commit: { sha: BASE_COMMIT } } });

    const mergeBase = await gateway.readMergeBase(SOURCE_HEAD, HEAD_COMMIT);

    assert.deepEqual(mergeBase, succeed(BASE_COMMIT));
});

test("a comparison without a merge base is a failure", async () => {
    const { gateway } = createTestGateway({ [COMPARE_PATH]: {} });

    const mergeBase = await gateway.readMergeBase(SOURCE_HEAD, HEAD_COMMIT);

    assert.deepEqual(mergeBase, fail("invalid-output", "the compare response had no merge base"));
});

test("git gets the repo's address and the token as a basic authorization header", async () => {
    const { gateway } = createTestGateway();

    const source = await gateway.readFetchSource();

    const credentials = Buffer.from(`x-access-token:${INSTALLATION_TOKEN}`).toString("base64");
    assert.deepEqual(source, succeed({ authorizationHeader: `Authorization: Basic ${credentials}`, remoteUrl: "https://github.com/example/paramorph-core.git" }));
});

test("a comment counts as the reviewer's own only when the App posted it", async () => {
    const posted = [{ body: "mine", performed_via_github_app: { id: Number(APP_ID) }, user: { login: APP_LOGIN } }, { body: "theirs", user: { login: "ada" } }, { body: "another App's", performed_via_github_app: { id: 1 }, user: { login: "other[bot]" } }];
    const { gateway } = createTestGateway({ "GET /repos/example/paramorph-core/issues/12/comments": posted });

    const comments = await gateway.listComments(12);

    assert.deepEqual(comments.isOk && comments.value.map((comment) => comment.isFromReviewer), [true, false, false]);
});

test("a commit without a valid ID in a pull request is a failure", async () => {
    const { gateway } = createTestGateway({ "GET /repos/example/paramorph-core/pulls/12/commits": [{ sha: "not-a-commit" }] });

    const commitIds = await gateway.listCommitIds(12);

    assert.deepEqual(commitIds, fail("invalid-output", "a commit in the pull request had no valid ID"));
});
