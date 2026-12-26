import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptPullRequest } from "../../../../services/review/acceptPullRequest.ts";
import { fail } from "../../../../utils/result.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { createLocks, ScriptedTerminal, takeAnyLock } from "../../../fakes/fakeServices.ts";

const PULL_REQUEST_NUMBER = 12;

function gatewayWithPullRequest(): FakeGateway {
    const gateway = new FakeGateway();
    gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest());
    gateway.branchHeads.set("develop", BASE_COMMIT);
    gateway.changedFiles.set(PULL_REQUEST_NUMBER, [{ additions: 4, deletions: 1, path: ".github/workflows/ci.yml", status: "modified" }]);
    return gateway;
}

test("accept refuses to run outside an interactive terminal and asks nothing", async () => {
    const gateway = gatewayWithPullRequest();
    const terminal = new ScriptedTerminal(false, [String(PULL_REQUEST_NUMBER)]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.equal(accepted.isOk, false);
    assert.equal(terminal.questions.length, 0);
    assert.equal(gateway.checks.length, 0);
});

test("accept shows the change before it asks", async () => {
    const gateway = gatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, [""]);

    await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.match(terminal.printed.join("\n"), /\.github\/workflows\/ci\.yml/);
    assert.match(terminal.printed.join("\n"), new RegExp(HEAD_COMMIT));
});

test("accept does nothing when the typed number does not match", async () => {
    const gateway = gatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, ["13"]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.equal(accepted.isOk, false);
    assert.equal(gateway.checks.length, 0);
    assert.equal(gateway.postedReviews.length, 0);
});

test("accept passes the check as accepted by the owner", async () => {
    const gateway = gatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    const check = gateway.latestCheckOn(HEAD_COMMIT);
    assert.equal(accepted.isOk, true);
    assert.equal(check?.conclusion, "success");
    assert.equal(check?.output.title, "Accepted by the owner");
    assert.match(check?.externalId ?? "", /;accepted$/);
});

test("accept posts an approving review of the head commit that says who accepted it", async () => {
    const { accept, gateway } = anAccept();

    await accept();

    const posted = gateway.postedReviews.map(({ pullRequestNumber, review }) => [pullRequestNumber, review.commitId, review.event]);
    assert.deepEqual(posted, [[PULL_REQUEST_NUMBER, HEAD_COMMIT, "APPROVE"]]);
    assert.match(gateway.postedReviews[0]?.review.body ?? "", /^## Claude reviewer: Accepted by the owner\n\nThe owner accepted head a{7} by hand/);
});

test("accept passes no check when its review cannot be posted", async () => {
    const { accept, gateway } = anAccept();
    gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    const accepted = await accept();

    assert.deepEqual([accepted, gateway.checks], [fail("unavailable", "GitHub is down"), []]);
});

test("accept says that its review is posted when the check cannot be passed", async () => {
    const { accept, gateway } = anAccept();
    gateway.failures.set("createFinishedCheck", { category: "unavailable", message: "GitHub is down" });

    const accepted = await accept();

    assert.deepEqual(accepted, fail("unavailable", "the approving review is posted, but the check did not pass: GitHub is down. Run accept again."));
    assert.deepEqual([gateway.postedReviews.length, gateway.checks.length], [1, 0]);
});

for (const [situation, reviews, shown] of [
    ["no review of the commit exists", [], "no review of this commit yet"],
    ["the newest review waits for the owner", ["Approved", "Waiting for the owner"], "Waiting for the owner"],
] as const) {
    test(`accept shows what the reviewer says when ${situation}`, async () => {
        const { accept, gateway, terminal } = anAccept();
        for (const headline of reviews) {
            await gateway.postReview(PULL_REQUEST_NUMBER, { body: `## Claude reviewer: ${headline}\n\n- A reason.`, commitId: HEAD_COMMIT, event: "COMMENT" });
        }

        await accept();

        assert.ok(terminal.printed.join("\n").split("\n").includes(`Claude reviewer now says: ${shown}`));
    });
}

test("accept refuses when the head moved while the change was shown", async () => {
    const gateway = gatewayWithPullRequest();
    gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        }
    };
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.equal(accepted.isOk, false);
    assert.deepEqual([gateway.checks.length, gateway.postedReviews.length], [0, 0]);
});

test("accept says first that it will merge the pull request when auto-merge is on", async () => {
    const gateway = gatewayWithPullRequest();
    gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ autoMergeMethod: "squash" }));
    const terminal = new ScriptedTerminal(true, [""]);

    await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.match(terminal.printed[0] ?? "", /^Auto-merge is on \(squash\): accepting will merge this pull request/);
});

test("accept says nothing about merging when auto-merge is off", async () => {
    const gateway = gatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, [""]);

    await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.doesNotMatch(terminal.printed.join("\n"), /Auto-merge/);
});

test("accept shows terminal control codes in names and titles as plain marks, so nothing is hidden", async () => {
    const gateway = gatewayWithPullRequest();
    gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ title: "fix: tidy\r\u001b[2K" }));
    gateway.changedFiles.set(PULL_REQUEST_NUMBER, [
        { additions: 1, deletions: 0, path: ".github/workflows/ci.yml", status: "modified" },
        { additions: 1, deletions: 0, path: "src/a.ts\u001b[1A\u001b[2K", status: "modified" },
    ]);
    const terminal = new ScriptedTerminal(true, [""]);

    await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    const shown = terminal.printed.join("\n");
    assert.doesNotMatch(shown, /[\u001b\r]/);
    assert.match(shown, /\.github\/workflows\/ci\.yml/);
});

test("accept refuses while another run holds the head commit's lock", async () => {
    const gateway = gatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);
    const lockCommit = createLocks();
    await lockCommit(HEAD_COMMIT);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, lockCommit);

    assert.deepEqual(accepted, fail("held", "not accepted: another run has the lock"));
    assert.deepEqual([terminal.questions.length, gateway.checks.length], [0, 0]);
});

test("a finished accept gives the head commit's lock back", async () => {
    const lockCommit = createLocks();

    await acceptPullRequest(PULL_REQUEST_NUMBER, gatewayWithPullRequest(), new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]), lockCommit);

    const lock = await lockCommit(HEAD_COMMIT);
    assert.equal(lock.isOk, true);
});

/** @returns An accept that is ready to run, with the number already typed, and its fakes. */
function anAccept() {
    const gateway = gatewayWithPullRequest();
    const lockCommit = createLocks();
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);
    return { accept: () => acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, lockCommit), gateway, lockCommit, terminal };
}

test("accept holds the head commit's lock while it waits for the owner's answer", async () => {
    const { accept, lockCommit, terminal } = anAccept();
    const locksTaken: boolean[] = [];
    const ask = terminal.ask.bind(terminal);
    terminal.ask = async (question) => {
        locksTaken.push((await lockCommit(HEAD_COMMIT)).isOk);
        return ask(question);
    };

    await accept();

    assert.deepEqual(locksTaken, [false]);
});

test("accept holds the head commit's lock while it writes the check", async () => {
    const { accept, gateway, lockCommit } = anAccept();
    const locksTaken: boolean[] = [];
    const createFinishedCheck = gateway.createFinishedCheck.bind(gateway);
    gateway.createFinishedCheck = async (check) => {
        locksTaken.push((await lockCommit(HEAD_COMMIT)).isOk);
        return createFinishedCheck(check);
    };

    await accept();

    assert.deepEqual(locksTaken, [false]);
});

for (const [reason, breakGateway, failure] of [
    ["the reviews cannot be read", (gateway: FakeGateway) => void gateway.failures.set("readLatestReview", { category: "unavailable", message: "GitHub is down" }), fail("unavailable", "GitHub is down")],
    ["the change cannot be listed", (gateway: FakeGateway) => void (gateway.listChangedFiles = async () => fail("unavailable", "GitHub is down")), fail("unavailable", "GitHub is down")],
    [
        "the pull request cannot be read again",
        (gateway: FakeGateway) => void (gateway.onReadPullRequest = (readCount) => void (readCount === 2 && gateway.pullRequests.delete(PULL_REQUEST_NUMBER))),
        fail("not-found", "no such pull request"),
    ],
] as const) {
    test(`accept fails without passing anything when ${reason}`, async () => {
        const { accept, gateway } = anAccept();
        breakGateway(gateway);

        const accepted = await accept();

        assert.deepEqual([accepted, gateway.checks, gateway.postedReviews], [failure, [], []]);
    });

    test(`accept gives the head commit's lock back when ${reason}`, async () => {
        const { accept, gateway, lockCommit } = anAccept();
        breakGateway(gateway);

        const accepted = await accept();

        const lock = await lockCommit(HEAD_COMMIT);
        assert.deepEqual([accepted, lock.isOk], [failure, true]);
    });
}

test("accept passes nothing when the terminal ends in an exception", async () => {
    const { accept, gateway, terminal } = anAccept();
    terminal.ask = () => Promise.reject(new Error("a bug"));

    await assert.rejects(accept(), /a bug/);

    assert.deepEqual(gateway.checks, []);
});

test("accept gives the head commit's lock back when the terminal ends in an exception", async () => {
    const { accept, lockCommit, terminal } = anAccept();
    terminal.ask = () => Promise.reject(new Error("a bug"));

    await assert.rejects(accept(), /a bug/);

    const lock = await lockCommit(HEAD_COMMIT);
    assert.equal(lock.isOk, true);
});
