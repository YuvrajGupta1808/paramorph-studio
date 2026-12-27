import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import type { CommandContext } from "../../../routes/commandContext.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { fail } from "../../../utils/result.ts";
import { commitLockFileFor } from "../../../utils/reviewerPaths.ts";
import { aStudioPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_BASE_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

const ACCEPTED_TITLE = "Accepted by the owner";

const runPoll = (context: CommandContext) => pollCommand.run([], context);
const runReview = (context: CommandContext) => reviewCommand.run(["studio", "12"], context);

/**
 * Opens pull request 12 and prepares the owner's accept of it.
 * @param t The test, which removes the files at its end.
 * @returns The world, setPullRequest, which changes the pull request, and accept, which runs the real command.
 */
async function aWorldToAccept(t: TestContext) {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    const { claude, gateway } = world;
    const setPullRequest = (changes: Parameters<typeof aStudioPullRequest>[0] = {}) => void gateway.pullRequests.set(12, aStudioPullRequest(changes));
    const accept = () => {
        terminal.answers.push("12");
        return acceptCommand.run(["studio", "12"], context);
    };
    setPullRequest();
    gateway.branchHeads.set("develop", BASE_COMMIT);
    gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "passed");
    return { accept, claude, context, gateway, setPullRequest, terminal };
}

type AcceptWorld = Awaited<ReturnType<typeof aWorldToAccept>>;

// The review has given its lock back and not taken it again, so the owner can accept in between.
function acceptBeforeSecondStart({ accept, context }: AcceptWorld): void {
    const { takeFileLock } = context;
    const commitLockFile = commitLockFileFor(context.paths, STANDARDS_REPOSITORY, HEAD_COMMIT);
    let takeCount = 0;
    context.takeFileLock = async (lockFile) => {
        takeCount += lockFile === commitLockFile ? 1 : 0;
        if (lockFile === commitLockFile && takeCount === 2) {
            await accept();
        }
        return takeFileLock(lockFile);
    };
}

for (const [runner, run] of [["a poll", runPoll], ["a review by hand", runReview]] as const) {
    test(`an accept of the new head stands when ${runner} reviewed the old one`, async (t) => {
        const world = await aWorldToAccept(t);
        world.claude.onFirstReview = async () => {
            world.setPullRequest({ headCommitId: NEW_HEAD_COMMIT });
            await world.accept();
        };

        await run(world.context);

        assert.equal(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.title, ACCEPTED_TITLE);
    });

    test(`an accept of the new head stands when ${runner} reviewed the old one and the pull request is closed`, async (t) => {
        const world = await aWorldToAccept(t);
        world.claude.onFirstReview = async () => {
            world.setPullRequest({ headCommitId: NEW_HEAD_COMMIT });
            await world.accept();
            world.setPullRequest({ headCommitId: NEW_HEAD_COMMIT, isOpen: false });
        };

        await run(world.context);

        assert.equal(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.title, ACCEPTED_TITLE);
    });

    test(`an accept stands when ${runner} is about to start again because the target branch moved`, async (t) => {
        const world = await aWorldToAccept(t);
        world.claude.onFirstReview = async () => world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
        acceptBeforeSecondStart(world);

        await run(world.context);

        assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.title, ACCEPTED_TITLE);
    });

    test(`accept is refused on the commit that ${runner} is reviewing`, async (t) => {
        const world = await aWorldToAccept(t);
        const exitCodes: number[] = [];
        world.claude.onFirstReview = async () => exitCodes.push(await world.accept());

        await run(world.context);

        assert.deepEqual(exitCodes, [1]);
    });

    test(`an accept stands at the next poll after ${runner} left the check waiting for CI`, async (t) => {
        const world = await aWorldToAccept(t);
        world.gateway.pipelineStates.set(HEAD_COMMIT, "pending");
        await run(world.context);
        await world.accept();

        await runPoll(world.context);

        assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.title, ACCEPTED_TITLE);
    });

    test(`an accept stands at the next poll after a failed attempt of ${runner}`, async (t) => {
        const world = await aWorldToAccept(t);
        world.claude.answer = fail("timeout", "Claude Code took too long");
        await run(world.context);
        await world.accept();

        await runPoll(world.context);

        assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.title, ACCEPTED_TITLE);
    });
}

test("a review by hand does not repeat the review that a poll finished on the new head", async (t) => {
    const { claude, context, gateway, setPullRequest } = await aWorldToAccept(t);
    claude.onFirstReview = async () => {
        setPullRequest({ headCommitId: NEW_HEAD_COMMIT });
        await runPoll(context);
    };

    await runReview(context);

    assert.deepEqual(gateway.postedReviews.map(({ review }) => review.commitId), [NEW_HEAD_COMMIT]);
});

test("a review by hand that does not start again exits well and says why", async (t) => {
    const { accept, claude, context, setPullRequest, terminal } = await aWorldToAccept(t);
    claude.onFirstReview = async () => {
        setPullRequest({ headCommitId: NEW_HEAD_COMMIT });
        await accept();
    };

    const exitCode = await runReview(context);

    assert.equal(exitCode, 0);
    assert.equal(terminal.printed.at(-1), "The pull request changed during the review, and its head commit already has a finished check. No review was posted.");
});

test("a review by hand always reviews once, also after an accept", async (t) => {
    const { accept, context, gateway } = await aWorldToAccept(t);
    await accept();
    const reviewsBefore = gateway.postedReviews.length;

    await runReview(context);

    assert.deepEqual(gateway.postedReviews.slice(reviewsBefore).map(({ review }) => review.commitId), [HEAD_COMMIT]);
});
