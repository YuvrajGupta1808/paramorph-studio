import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCheckMarker } from "../../../../services/review/checkMarker.ts";
import { listWaiting } from "../../../../services/review/listWaiting.ts";
import { aPullRequest, aRepository, BASE_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";

const APPROVED_HEAD = "1".repeat(40);
const RUNNING_HEAD = "3".repeat(40);
const WAITING_HEAD = "2".repeat(40);

async function gatewayWithChecks(): Promise<FakeGateway> {
    const gateway = new FakeGateway(aRepository());
    gateway.pullRequests.set(1, aPullRequest({ headCommitId: APPROVED_HEAD, number: 1, title: "fix: approved" }));
    gateway.pullRequests.set(2, aPullRequest({ headCommitId: WAITING_HEAD, number: 2, title: "chore: waiting" }));
    gateway.pullRequests.set(3, aPullRequest({ headCommitId: RUNNING_HEAD, number: 3, title: "fix: running" }));
    const externalId = formatCheckMarker({ baseCommitId: BASE_COMMIT, isAccepted: false });
    const output = { summary: "", title: "Waiting for the owner" };
    await gateway.createFinishedCheck({ commitId: APPROVED_HEAD, conclusion: "success", detailsUrl: "", externalId, output: { summary: "", title: "Approved" } });
    await gateway.createFinishedCheck({ commitId: WAITING_HEAD, conclusion: "action_required", detailsUrl: "", externalId, output });
    await gateway.createCheck({ commitId: RUNNING_HEAD, externalId, output });
    return gateway;
}

test("waiting lists the pull requests whose check waits for the owner", async () => {
    const gateway = await gatewayWithChecks();

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.equal(list.waiting.length, 1);
    assert.match(list.waiting[0] ?? "", /#2 chore: waiting/);
});

test("waiting lists an approved pull request that an open comment thread holds", async () => {
    const gateway = await gatewayWithChecks();
    gateway.openThreads.set(1, 2);

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.equal(list.heldByThreads.length, 1);
    assert.match(list.heldByThreads[0] ?? "", /#1 fix: approved\n {2}Approved, held by 2 open comment thread\(s\)/);
});

test("an approved pull request with every thread resolved is not listed", async () => {
    const gateway = await gatewayWithChecks();

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.heldByThreads, []);
});

test("a thread count GitHub cannot give is reported, not hidden", async () => {
    const gateway = await gatewayWithChecks();
    gateway.failures.set("countOpenThreads", { category: "rejected", message: "GitHub's GraphQL API refused the review-thread query" });

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.errors, ["paramorph-core#1: GitHub's GraphQL API refused the review-thread query"]);
});

test("a pull request whose check cannot be read is reported with its name", async () => {
    const gateway = await gatewayWithChecks();
    gateway.failures.set("readLatestReviewerCheck", { category: "unavailable", message: "GitHub is down" });

    const list = await listWaiting([gateway.repository], () => gateway);

    assert.deepEqual(list.errors, [1, 2, 3].map((number) => `paramorph-core#${number}: GitHub is down`));
});
