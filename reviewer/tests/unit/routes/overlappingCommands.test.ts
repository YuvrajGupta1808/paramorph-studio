import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { commitLockFileFor, pullRequestLockFileFor } from "../../../utils/reviewerPaths.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { FakeClaude, type ScriptedTerminal } from "../../fakes/fakeServices.ts";

const REPOSITORY = fullNameOf(STANDARDS_REPOSITORY);

/** A Claude whose review of the poll's pull request ends only when the test says so. */
class HeldClaude extends FakeClaude {
    readonly finished = Promise.withResolvers<void>();
    readonly started = Promise.withResolvers<void>();

    override async review(prompt: string) {
        this.started.resolve();
        await this.finished.promise;
        return super.review(prompt);
    }
}

/**
 * Starts a poll that reviews pull request 12 until the test ends that review.
 * @param t The test, which removes the files at its end.
 * @param otherHeadCommitId The head commit of pull request 13. It is a draft, so the poll leaves it to the owner.
 * @returns The world, and endPoll, which lets the review end and returns the poll's exit code.
 */
async function aPollAtWork(t: TestContext, otherHeadCommitId: string = NEW_HEAD_COMMIT) {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    const polled = aPullRequest({ baseRepository: REPOSITORY, headRepository: REPOSITORY });
    world.gateway.pullRequests.set(12, polled).set(13, aPullRequest({ ...polled, headCommitId: otherHeadCommitId, isDraft: true, number: 13 }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "failed");
    const claude = new HeldClaude();
    Object.assign(world.services, { claude, lockCommit: (commitId: string) => context.takeFileLock(commitLockFileFor(context.paths, STANDARDS_REPOSITORY, commitId)) });
    const polling = pollCommand.run([], context);
    await claude.started.promise;
    const endPoll = () => {
        claude.finished.resolve();
        return polling;
    };
    return { claude, context, endPoll, gateway: world.gateway, terminal };
}

function countPrinted(terminal: ScriptedTerminal, text: string): number {
    return terminal.printed.filter((printed) => printed.includes(text)).length;
}

test("review and accept work on another pull request while a poll reviews one", async (t) => {
    const { context, endPoll, gateway, terminal } = await aPollAtWork(t);
    terminal.answers = ["13"];

    const exitCodes = [await reviewCommand.run(["studio", "13"], context), await acceptCommand.run(["studio", "13"], context)];
    await endPoll();

    assert.deepEqual(exitCodes, [0, 0]);
    assert.equal(gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.title, "Accepted by the owner");
});

test("review and accept refuse the pull request that a poll reviews", async (t) => {
    const { claude, context, endPoll, terminal } = await aPollAtWork(t);

    const exitCodes = [await reviewCommand.run(["studio", "12"], context), await acceptCommand.run(["studio", "12"], context)];
    await endPoll();

    assert.deepEqual(exitCodes, [1, 1]);
    assert.equal(countPrinted(terminal, "Not started: another reviewer run"), 2);
    assert.equal(terminal.questions.length, 0);
    assert.equal(claude.prompts.length, 1);
});

test("a second poll refuses while one runs, and the first one ends as usual", async (t) => {
    const { claude, context, endPoll, terminal } = await aPollAtWork(t);

    const secondExitCode = await pollCommand.run([], context);
    const firstExitCode = await endPoll();

    assert.deepEqual([firstExitCode, secondExitCode], [0, 1]);
    assert.equal(countPrinted(terminal, "Not started: another reviewer run"), 1);
    assert.equal(claude.prompts.length, 1);
});

test("review and accept refuse a pull request whose head commit the poll reviews through another one", async (t) => {
    const { claude, context, endPoll, terminal } = await aPollAtWork(t, HEAD_COMMIT);

    const exitCodes = [await reviewCommand.run(["studio", "13"], context), await acceptCommand.run(["studio", "13"], context)];
    await endPoll();

    assert.deepEqual(exitCodes, [1, 1]);
    assert.equal(countPrinted(terminal, `head commit ${HEAD_COMMIT} of paramorph-core is locked: another reviewer run`), 2);
    assert.equal(terminal.questions.length, 0);
    assert.equal(claude.prompts.length, 1);
});

test("a command that ends in an exception frees its lock", async (t) => {
    const { context, remove, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.readPullRequest = () => Promise.reject(new Error("a bug"));

    await assert.rejects(reviewCommand.run(["studio", "12"], context), /a bug/);

    const lock = await context.takeFileLock(pullRequestLockFileFor(context.paths, STANDARDS_REPOSITORY, 12));
    assert.equal(lock.isOk, true);
});
