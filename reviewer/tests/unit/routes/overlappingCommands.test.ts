import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { buildPullRequestLockPath } from "../../../utils/reviewerPaths.ts";
import { buildPullRequest, buildStudioPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";
import type { FakeGateway } from "../../fakes/fakeGateway.ts";
import type { ScriptedTerminal } from "../../fakes/fakeServices.ts";

/**
 * Starts a poll that reviews pull request 12 until the test ends that review.
 * @param t The test, which removes the files at its end.
 * @param otherHeadCommitId The head commit of pull request 13, which the poll leaves alone.
 * @returns The world, and endPoll, which lets the review end and returns the poll's exit code.
 */
async function startPollAtWork(t: TestContext, otherHeadCommitId = NEW_HEAD_COMMIT) {
    const { context, remove, terminal, world } = await createCommandWorld();
    t.after(remove);
    // Pull request 13 is a draft, so the poll leaves it to the owner.
    world.gateway.pullRequests.set(12, buildStudioPullRequest()).set(13, buildStudioPullRequest({ headCommitId: otherHeadCommitId, isDraft: true, number: 13 }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "passed");
    const reviewStart = Promise.withResolvers<void>();
    const reviewEnd = Promise.withResolvers<void>();
    // Only the first review waits, so one that should not run fails its test and does not hang it.
    world.claude.onFirstReview = () => {
        reviewStart.resolve();
        return reviewEnd.promise;
    };
    const polling = pollCommand.run([], context);
    await reviewStart.promise;
    const endPoll = () => {
        reviewEnd.resolve();
        return polling;
    };
    return { claude: world.claude, context, endPoll, gateway: world.gateway, logger: world.logger, terminal };
}

/** @returns The number of each pull request that got a review, in order. */
function listPostedNumbers(gateway: FakeGateway): number[] {
    return gateway.postedReviews.map((posted) => posted.pullRequestNumber);
}

function countPrinted(terminal: ScriptedTerminal, text: string): number {
    return terminal.printed.filter((printed) => printed.includes(text)).length;
}

test("review works on another pull request while a poll reviews one", async (t) => {
    const { context, endPoll, gateway } = await startPollAtWork(t);

    const exitCode = await reviewCommand.run(["studio", "13"], context);
    await endPoll();

    assert.equal(exitCode, 0);
    assert.deepEqual(listPostedNumbers(gateway), [13, 12]);
});

test("accept works on another pull request while a poll reviews one", async (t) => {
    const { context, endPoll, gateway, terminal } = await startPollAtWork(t);
    terminal.answers = ["13"];

    const exitCode = await acceptCommand.run(["studio", "13"], context);
    await endPoll();

    assert.equal(exitCode, 0);
    assert.deepEqual(listPostedNumbers(gateway), [13, 12]);
});

for (const [name, command] of [["accept", acceptCommand], ["review", reviewCommand]] as const) {
    /** @returns The exit code and the fakes of this command on the pull request that a poll was reviewing. The poll has ended too. */
    const runOnPolledPullRequest = async (t: TestContext) => {
        const { context, endPoll, ...fakes } = await startPollAtWork(t);
        const exitCode = await command.run(["studio", "12"], context);
        await endPoll();
        return { ...fakes, exitCode };
    };

    test(`${name} exits with a failure on the pull request that a poll reviews`, async (t) => {
        const { exitCode } = await runOnPolledPullRequest(t);

        assert.equal(exitCode, 1);
    });

    test(`${name} says that another run holds the lock of the pull request that a poll reviews`, async (t) => {
        const { terminal } = await runOnPolledPullRequest(t);

        assert.equal(countPrinted(terminal, "cannot lock paramorph-studio#12: another reviewer run"), 1);
    });

    test(`${name} asks nothing about the pull request that a poll reviews`, async (t) => {
        const { terminal } = await runOnPolledPullRequest(t);

        assert.deepEqual(terminal.questions, []);
    });

    test(`${name} starts no Claude for the pull request that a poll reviews`, async (t) => {
        const { claude } = await runOnPolledPullRequest(t);

        // The one prompt is the poll's.
        assert.equal(claude.prompts.length, 1);
    });

    test(`${name} posts nothing on the pull request that a poll reviews`, async (t) => {
        const { gateway } = await runOnPolledPullRequest(t);

        // The one review is the poll's.
        assert.deepEqual(listPostedNumbers(gateway), [12]);
    });

    test(`${name} works on a pull request with the head commit of one that a poll reviews`, async (t) => {
        const { context, endPoll, gateway, terminal } = await startPollAtWork(t, HEAD_COMMIT);
        terminal.answers = ["13"];

        await command.run(["studio", "13"], context);
        await endPoll();

        assert.deepEqual(listPostedNumbers(gateway), [13, 12]);
    });
}

test("a second poll refuses while one runs, and the first one ends as usual", async (t) => {
    const { claude, context, endPoll, logger } = await startPollAtWork(t);

    const secondExitCode = await pollCommand.run([], context);
    const firstExitCode = await endPoll();

    assert.deepEqual([firstExitCode, secondExitCode], [0, 1]);
    assert.equal(logger.lines.filter((line) => line.startsWith("info poll not started: another reviewer run")).length, 1);
    assert.equal(claude.prompts.length, 1);
});

test("a command that ends in an exception frees its lock", async (t) => {
    const { context, remove, world } = await createCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, buildPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    world.claude.review = () => Promise.reject(new Error("a bug"));

    await assert.rejects(reviewCommand.run(["studio", "12"], context), /a bug/);

    const lock = await context.takeFileLock(buildPullRequestLockPath(context.paths, STANDARDS_REPOSITORY, 12));
    assert.equal(lock.isOk, true);
});
