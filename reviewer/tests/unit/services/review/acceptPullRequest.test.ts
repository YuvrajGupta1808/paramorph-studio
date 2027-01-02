import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptPullRequest } from "../../../../services/review/acceptPullRequest.ts";
import { fail } from "../../../../utils/result.ts";
import { BASE_COMMIT, buildPullRequest, buildPullRequestFile, HEAD_COMMIT, NEW_BASE_COMMIT, NEW_HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { createLocks, ScriptedTerminal, takeAnyLock } from "../../../fakes/fakeServices.ts";

const PULL_REQUEST_NUMBER = 12;

function createGatewayWithPullRequest(): FakeGateway {
    const gateway = new FakeGateway();
    gateway.pullRequests.set(PULL_REQUEST_NUMBER, buildPullRequest());
    gateway.branchHeads.set("develop", BASE_COMMIT);
    gateway.changedFiles.set(PULL_REQUEST_NUMBER, [buildPullRequestFile({ additions: 4, deletions: 1, path: ".github/workflows/ci.yml" })]);
    return gateway;
}

/** @returns An accept that is ready to run, with the number already typed, and its fakes. */
function createAccept() {
    const gateway = createGatewayWithPullRequest();
    const lockPullRequest = createLocks();
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);
    return { accept: () => acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, lockPullRequest), gateway, lockPullRequest, terminal };
}

test("accept refuses to run outside an interactive terminal and asks nothing", async () => {
    const gateway = createGatewayWithPullRequest();
    const terminal = new ScriptedTerminal(false, [String(PULL_REQUEST_NUMBER)]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.equal(accepted.isOk, false);
    assert.equal(terminal.questions.length, 0);
    assert.equal(gateway.postedReviews.length, 0);
});

test("accept shows the change before it asks", async () => {
    const gateway = createGatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, [""]);

    await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.match(terminal.printed.join("\n"), /\.github\/workflows\/ci\.yml/);
    assert.match(terminal.printed.join("\n"), new RegExp(HEAD_COMMIT));
});

test("accept does nothing when the typed number does not match", async () => {
    const gateway = createGatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, ["13"]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.equal(accepted.isOk, false);
    assert.equal(gateway.postedReviews.length, 0);
});

test("accept succeeds once its review is posted", async () => {
    const { accept } = createAccept();

    const accepted = await accept();

    assert.equal(accepted.isOk, true);
});

test("accept posts an approving review of the head commit", async () => {
    const { accept, gateway } = createAccept();

    await accept();

    const acceptances = gateway.postedReviews.map(({ pullRequestNumber, review }) => [pullRequestNumber, review.commitId, review.event]);
    assert.deepEqual(acceptances, [[PULL_REQUEST_NUMBER, HEAD_COMMIT, "APPROVE"]]);
});

test("the review that accept posts says who accepted the commit", async () => {
    const { accept, gateway } = createAccept();

    await accept();

    assert.match(gateway.postedReviews[0]?.review.body ?? "", /^## Paramorph Code Reviewer: accepted by the owner\n\nThe owner accepted head a{7} by hand/);
});

test("accept fails when its review cannot be posted", async () => {
    const { accept, gateway } = createAccept();
    gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    const accepted = await accept();

    assert.deepEqual(accepted, fail("unavailable", "GitHub is down"));
});

for (const [situation, reviews, shown] of [
    ["no review of the commit exists", [], "no review of this commit yet"],
    ["the newest review waits for the owner", ["approved", "waiting for the owner"], "waiting for the owner"],
] as const) {
    test(`accept shows what the reviewer says when ${situation}`, async () => {
        const { accept, gateway, terminal } = createAccept();
        for (const headline of reviews) {
            await gateway.postReview(PULL_REQUEST_NUMBER, { body: `## Paramorph Code Reviewer: ${headline}\n\n- A reason.`, commitId: HEAD_COMMIT, event: "COMMENT" });
        }

        await accept();

        assert.ok(terminal.printed.join("\n").split("\n").includes(`Paramorph Code Reviewer now says: ${shown}`));
    });
}

test("accept refuses when the head moved while the change was shown", async () => {
    const gateway = createGatewayWithPullRequest();
    gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            gateway.pullRequests.set(PULL_REQUEST_NUMBER, buildPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        }
    };
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    assert.equal(accepted.isOk, false);
    assert.equal(gateway.postedReviews.length, 0);
});

for (const [change, changes] of [["the target branch changed", { baseBranch: "main" }], ["the pull request was closed", { isOpen: false }]] as const) {
    test(`accept refuses when ${change} while the change was shown`, async () => {
        const { accept, gateway } = createAccept();
        gateway.onReadPullRequest = (readCount) => void (readCount === 2 && gateway.pullRequests.set(PULL_REQUEST_NUMBER, buildPullRequest(changes)));

        const accepted = await accept();

        assert.deepEqual([accepted, gateway.postedReviews], [fail("rejected", "not accepted: the pull request changed while it was shown. Run accept again."), []]);
    });
}

test("accept goes on when the target branch only moved while the change was shown", async () => {
    const { accept, gateway } = createAccept();
    gateway.onReadPullRequest = (readCount) => void (readCount === 2 && gateway.branchHeads.set("develop", NEW_BASE_COMMIT));

    await accept();

    assert.deepEqual(gateway.postedReviews.map(({ review }) => review.event), ["APPROVE"]);
});

for (const [description, changes, message] of [
    ["a pull request into another branch than develop or main", { baseBranch: "feature/other" }, "not accepted: only a pull request into develop or main can be, and this one goes into feature/other"],
    ["a pull request into a branch whose name holds control codes", { baseBranch: "feature/\u001b[2K" }, "not accepted: only a pull request into develop or main can be, and this one goes into feature/?[2K"],
    ["a closed pull request", { isOpen: false }, "not accepted: the pull request is closed or merged"],
] as const) {
    /** @returns The result of an accept of this pull request, and its fakes. */
    const acceptRefused = async () => {
        const { accept, gateway, terminal } = createAccept();
        gateway.pullRequests.set(PULL_REQUEST_NUMBER, buildPullRequest(changes));
        const accepted = await accept();
        return { accepted, gateway, terminal };
    };

    test(`accept refuses ${description} and says why`, async () => {
        const { accepted } = await acceptRefused();

        assert.deepEqual(accepted, fail("rejected", message));
    });

    test(`accept asks nothing about ${description}`, async () => {
        const { terminal } = await acceptRefused();

        assert.deepEqual(terminal.questions, []);
    });

    test(`accept posts nothing on ${description}`, async () => {
        const { gateway } = await acceptRefused();

        assert.deepEqual(gateway.postedReviews, []);
    });
}

test("accept shows terminal control codes in names and titles as plain marks, so nothing is hidden", async () => {
    const gateway = createGatewayWithPullRequest();
    gateway.pullRequests.set(PULL_REQUEST_NUMBER, buildPullRequest({ title: "fix: tidy\r\u001b[2K" }));
    gateway.changedFiles.set(PULL_REQUEST_NUMBER, [
        buildPullRequestFile({ path: ".github/workflows/ci.yml" }),
        buildPullRequestFile({ path: "src/a.ts\u001b[1A\u001b[2K" }),
    ]);
    const terminal = new ScriptedTerminal(true, [""]);

    await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, takeAnyLock);

    const shown = terminal.printed.join("\n");
    assert.doesNotMatch(shown, /[\u001b\r]/);
    assert.match(shown, /\.github\/workflows\/ci\.yml/);
});

test("accept refuses while another run holds the pull request's lock", async () => {
    const gateway = createGatewayWithPullRequest();
    const terminal = new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]);
    const lockPullRequest = createLocks();
    await lockPullRequest(PULL_REQUEST_NUMBER);

    const accepted = await acceptPullRequest(PULL_REQUEST_NUMBER, gateway, terminal, lockPullRequest);

    assert.deepEqual(accepted, fail("held", "not accepted: another run has the lock"));
    assert.deepEqual([terminal.questions.length, gateway.postedReviews.length], [0, 0]);
});

test("a finished accept gives the pull request's lock back", async () => {
    const lockPullRequest = createLocks();

    await acceptPullRequest(PULL_REQUEST_NUMBER, createGatewayWithPullRequest(), new ScriptedTerminal(true, [String(PULL_REQUEST_NUMBER)]), lockPullRequest);

    const lock = await lockPullRequest(PULL_REQUEST_NUMBER);
    assert.equal(lock.isOk, true);
});

test("accept holds the pull request's lock while it waits for the owner's answer", async () => {
    const { accept, lockPullRequest, terminal } = createAccept();
    const locksTaken: boolean[] = [];
    const ask = terminal.ask.bind(terminal);
    terminal.ask = async (question) => {
        locksTaken.push((await lockPullRequest(PULL_REQUEST_NUMBER)).isOk);
        return ask(question);
    };

    await accept();

    assert.deepEqual(locksTaken, [false]);
});

test("accept holds the pull request's lock while it posts its review", async () => {
    const { accept, gateway, lockPullRequest } = createAccept();
    const locksTaken: boolean[] = [];
    const postReview = gateway.postReview.bind(gateway);
    gateway.postReview = async (pullRequestNumber, review) => {
        locksTaken.push((await lockPullRequest(PULL_REQUEST_NUMBER)).isOk);
        return postReview(pullRequestNumber, review);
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
        const { accept, gateway } = createAccept();
        breakGateway(gateway);

        const accepted = await accept();

        assert.deepEqual([accepted, gateway.postedReviews], [failure, []]);
    });

    test(`accept gives the pull request's lock back when ${reason}`, async () => {
        const { accept, gateway, lockPullRequest } = createAccept();
        breakGateway(gateway);

        const accepted = await accept();

        const lock = await lockPullRequest(PULL_REQUEST_NUMBER);
        assert.deepEqual([accepted, lock.isOk], [failure, true]);
    });
}

test("accept passes nothing when the terminal ends in an exception", async () => {
    const { accept, gateway, terminal } = createAccept();
    terminal.ask = () => Promise.reject(new Error("a bug"));

    await assert.rejects(accept(), /a bug/);

    assert.deepEqual(gateway.postedReviews, []);
});

test("accept gives the pull request's lock back when the terminal ends in an exception", async () => {
    const { accept, lockPullRequest, terminal } = createAccept();
    terminal.ask = () => Promise.reject(new Error("a bug"));

    await assert.rejects(accept(), /a bug/);

    const lock = await lockPullRequest(PULL_REQUEST_NUMBER);
    assert.equal(lock.isOk, true);
});
