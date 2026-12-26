import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptPullRequest } from "../../../../services/review/acceptPullRequest.ts";
import { listWaiting } from "../../../../services/review/listWaiting.ts";
import { aPullRequest, aRepository, BASE_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { ScriptedTerminal, takeAnyLock } from "../../../fakes/fakeServices.ts";

const headOf = (pullRequestNumber: number) => String(pullRequestNumber).repeat(40);

/** @returns A repo with an approved pull request (1), one that waits for the owner (2), one with no review (3) and one with requested changes (4). */
async function gatewayWithReviews(): Promise<FakeGateway> {
    const gateway = new FakeGateway(aRepository());
    gateway.branchHeads.set("develop", BASE_COMMIT);
    for (const [index, title] of ["fix: approved", "chore: waiting", "fix: not reviewed", "fix: refused"].entries()) {
        gateway.pullRequests.set(index + 1, aPullRequest({ headCommitId: headOf(index + 1), number: index + 1, title }));
    }
    await gateway.postReview(1, { body: "## Paramorph Code Reviewer: Approved", commitId: headOf(1), event: "APPROVE" });
    await gateway.postReview(2, { body: "## Paramorph Code Reviewer: Waiting for the owner\n\n- A reason.", commitId: headOf(2), event: "COMMENT" });
    await gateway.postReview(4, { body: "## Paramorph Code Reviewer: Changes requested", commitId: headOf(4), event: "REQUEST_CHANGES" });
    return gateway;
}

test("waiting lists the pull requests that wait for the owner, with the headline of their review", async () => {
    const gateway = await gatewayWithReviews();

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.equal(list.waiting.length, 1);
    assert.match(list.waiting[0] ?? "", /#2 chore: waiting\n {2}Waiting for the owner: /);
});

test("waiting lists an approved pull request that an open comment thread holds", async () => {
    const gateway = await gatewayWithReviews();
    gateway.openThreads.set(1, 2);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.equal(list.heldByThreads.length, 1);
    assert.match(list.heldByThreads[0] ?? "", /#1 fix: approved\n {2}Approved, held by 2 open comment thread\(s\)/);
});

test("a pull request that the owner accepted no longer waits", async () => {
    const gateway = await gatewayWithReviews();
    await acceptPullRequest(2, gateway, new ScriptedTerminal(true, ["2"]), takeAnyLock);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.waiting, []);
});

test("an approval of an older commit does not count for the newest one", async () => {
    const gateway = await gatewayWithReviews();
    gateway.openThreads.set(1, 2);
    gateway.pullRequests.set(1, aPullRequest({ headCommitId: headOf(5), number: 1 }));

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.heldByThreads, []);
});

test("an approved pull request with every thread resolved is not listed", async () => {
    const gateway = await gatewayWithReviews();

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.heldByThreads, []);
});

test("a thread count GitHub cannot give is reported, not hidden", async () => {
    const gateway = await gatewayWithReviews();
    gateway.failures.set("countOpenThreads", { category: "rejected", message: "GitHub's GraphQL API refused the review-thread query" });

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.errors, ["paramorph-core#1: GitHub's GraphQL API refused the review-thread query"]);
});

test("a pull request whose reviews cannot be read is reported with its name", async () => {
    const gateway = await gatewayWithReviews();
    gateway.failures.set("readLatestReview", { category: "unavailable", message: "GitHub is down" });

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.errors, [1, 2, 3, 4].map((number) => `paramorph-core#${number}: GitHub is down`));
});
