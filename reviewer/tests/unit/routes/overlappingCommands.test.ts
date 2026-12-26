import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { commitLockFileFor } from "../../../utils/reviewerPaths.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { FakeClaude, type ScriptedTerminal } from "../../fakes/fakeServices.ts";

const REPOSITORY = fullNameOf(STANDARDS_REPOSITORY);

/** A Claude whose first review ends only when the test says so. A later one ends at once, so a review that should not run fails its test and does not hang it. */
class HeldClaude extends FakeClaude {
    readonly finished = Promise.withResolvers<void>();
    readonly started = Promise.withResolvers<void>();

    override async review(prompt: string) {
        const answer = await super.review(prompt);
        if (this.prompts.length === 1) {
            this.started.resolve();
            await this.finished.promise;
        }
        return answer;
    }
}

/**
 * Starts a poll that reviews pull request 12 until the test ends that review.
 * @param t The test, which removes the files at its end.
 * @param otherHeadCommitId The head commit of pull request 13, which the poll leaves alone.
 * @returns The world, and endPoll, which lets the review end and returns the poll's exit code.
 */
async function aPollAtWork(t: TestContext, otherHeadCommitId = NEW_HEAD_COMMIT) {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    const polled = aPullRequest({ baseRepository: REPOSITORY, headRepository: REPOSITORY });
    // Pull request 13 is a draft, so the poll leaves it to the owner. Its CI failed, so its review needs no Claude.
    world.gateway.pullRequests.set(12, polled).set(13, aPullRequest({ ...polled, headCommitId: otherHeadCommitId, isDraft: true, number: 13 }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "failed");
    const claude = new HeldClaude();
    world.services.claude = claude;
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

test("review works on another pull request while a poll reviews one", async (t) => {
    const { context, endPoll, gateway } = await aPollAtWork(t);

    const exitCode = await reviewCommand.run(["studio", "13"], context);
    await endPoll();

    assert.equal(exitCode, 0);
    assert.equal(gateway.latestCheckOn(NEW_HEAD_COMMIT)?.conclusion, "failure");
});

test("accept works on another pull request while a poll reviews one", async (t) => {
    const { context, endPoll, gateway, terminal } = await aPollAtWork(t);
    terminal.answers = ["13"];

    const exitCode = await acceptCommand.run(["studio", "13"], context);
    await endPoll();

    assert.equal(exitCode, 0);
    assert.equal(gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.title, "Accepted by the owner");
});

for (const [name, command, number] of [
    ["accept refuses the pull request that a poll reviews", acceptCommand, "12"],
    ["review refuses the pull request that a poll reviews", reviewCommand, "12"],
    ["two pull requests with one head commit never run together: accept refuses the second one", acceptCommand, "13"],
    ["two pull requests with one head commit never run together: review refuses the second one", reviewCommand, "13"],
] as const) {
    test(name, async (t) => {
        const { claude, context, endPoll, gateway, terminal } = await aPollAtWork(t, HEAD_COMMIT);

        const exitCode = await command.run(["studio", number], context);
        await endPoll();

        assert.equal(exitCode, 1);
        assert.equal(countPrinted(terminal, `cannot lock head commit ${HEAD_COMMIT} of paramorph-studio: another reviewer run`), 1);
        assert.deepEqual([terminal.questions.length, claude.prompts.length, gateway.checks.length], [0, 1, 1]);
    });
}

test("a second poll refuses while one runs, and the first one ends as usual", async (t) => {
    const { claude, context, endPoll, terminal } = await aPollAtWork(t);

    const secondExitCode = await pollCommand.run([], context);
    const firstExitCode = await endPoll();

    assert.deepEqual([firstExitCode, secondExitCode], [0, 1]);
    assert.equal(countPrinted(terminal, "Not started: another reviewer run"), 1);
    assert.equal(claude.prompts.length, 1);
});

test("a command that ends in an exception frees its lock", async (t) => {
    const { context, remove, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.readLatestReviewerCheck = () => Promise.reject(new Error("a bug"));

    await assert.rejects(reviewCommand.run(["studio", "12"], context), /a bug/);

    const lock = await context.takeFileLock(commitLockFileFor(context.paths, STANDARDS_REPOSITORY, HEAD_COMMIT));
    assert.equal(lock.isOk, true);
});
