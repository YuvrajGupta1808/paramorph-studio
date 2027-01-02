import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptPullRequest } from "../../../../services/review/acceptPullRequest.ts";
import { listWaiting } from "../../../../services/review/listWaiting.ts";
import { BASE_COMMIT, buildPullRequest, buildRepository, buildReviewThread } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { ScriptedTerminal, takeAnyLock } from "../../../fakes/fakeServices.ts";

const TWO_OPEN_THREADS = [buildReviewThread(), buildReviewThread({ isResolved: true }), buildReviewThread()];
const UNREADABLE_THREADS = { category: "rejected", message: "GitHub's GraphQL API refused the review-thread query" } as const;

const buildCommitId = (pullRequestNumber: number) => String(pullRequestNumber).repeat(40);

/** @returns A repo with an approved pull request (1), one that waits for the owner (2), one with no review (3) and one with requested changes (4). */
async function createGatewayWithReviews(): Promise<FakeGateway> {
    const gateway = new FakeGateway(buildRepository());
    gateway.branchHeads.set("develop", BASE_COMMIT);
    for (const [index, title] of ["fix: approved", "chore: waiting", "fix: not reviewed", "fix: refused"].entries()) {
        gateway.pullRequests.set(index + 1, buildPullRequest({ headCommitId: buildCommitId(index + 1), number: index + 1, title }));
    }
    await gateway.postReview(1, { body: "## Paramorph Code Reviewer: approved", commitId: buildCommitId(1), event: "APPROVE" });
    await gateway.postReview(2, { body: "## Paramorph Code Reviewer: waiting for the owner\n\n- A reason.", commitId: buildCommitId(2), event: "COMMENT" });
    await gateway.postReview(4, { body: "## Paramorph Code Reviewer: changes requested", commitId: buildCommitId(4), event: "REQUEST_CHANGES" });
    return gateway;
}

test("waiting lists the pull requests that wait for the owner, with the headline of their review", async () => {
    const gateway = await createGatewayWithReviews();

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.equal(list.waiting.length, 1);
    assert.match(list.waiting[0] ?? "", /#2 chore: waiting\n {2}waiting for the owner: /);
});

test("a pull request that waits for the owner shows how many of its threads are open", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.threadsByPullRequest.set(2, TWO_OPEN_THREADS);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.match(list.waiting[0] ?? "", /\n {2}waiting for the owner, with 2 open comment thread\(s\): /);
});

test("a pull request that waits for the owner is listed also when its threads cannot be read", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.failures.set("listReviewThreads", UNREADABLE_THREADS);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.match(list.waiting[0] ?? "", /#2 chore: waiting\n {2}waiting for the owner: /);
});

test("waiting lists an approved pull request that an open comment thread holds, without counting the resolved ones", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.threadsByPullRequest.set(1, TWO_OPEN_THREADS);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.equal(list.heldByThreads.length, 1);
    assert.match(list.heldByThreads[0] ?? "", /#1 fix: approved\n {2}Approved, held by 2 open comment thread\(s\)/);
});

test("one open comment thread is enough to be shown", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.threadsByPullRequest.set(1, [buildReviewThread()]);
    gateway.threadsByPullRequest.set(2, [buildReviewThread()]);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.match(list.heldByThreads[0] ?? "", /held by 1 open comment thread\(s\)/);
    assert.match(list.waiting[0] ?? "", /with 1 open comment thread\(s\)/);
});

test("a pull request that the owner accepted no longer waits", async () => {
    const gateway = await createGatewayWithReviews();
    await acceptPullRequest(2, gateway, new ScriptedTerminal(true, ["2"]), takeAnyLock);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.waiting, []);
});

test("an approval of an older commit does not count for the newest one", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.threadsByPullRequest.set(1, TWO_OPEN_THREADS);
    gateway.pullRequests.set(1, buildPullRequest({ headCommitId: buildCommitId(5), number: 1 }));

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual([list.errors, list.heldByThreads], [[], []]);
});

test("an approved pull request with every thread resolved is not listed", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.threadsByPullRequest.set(1, [buildReviewThread({ isResolved: true })]);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual([list.errors, list.heldByThreads], [[], []]);
});

test("threads GitHub cannot give are reported for each pull request, not hidden", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.failures.set("listReviewThreads", UNREADABLE_THREADS);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.errors, [1, 2].map((number) => `paramorph-core#${number}: ${UNREADABLE_THREADS.message}`));
});

test("a pull request whose reviews cannot be read is reported with its name", async () => {
    const gateway = await createGatewayWithReviews();
    gateway.failures.set("readLatestReview", { category: "unavailable", message: "GitHub is down" });

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.errors, [1, 2, 3, 4].map((number) => `paramorph-core#${number}: GitHub is down`));
});
