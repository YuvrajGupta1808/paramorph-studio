import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import type { CommandContext } from "../../../routes/commandContext.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { readReviewHeadline } from "../../../services/review/reviewHeading.ts";
import { fail } from "../../../utils/result.ts";
import { buildStudioPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";
import type { FakeGateway } from "../../fakes/fakeGateway.ts";

const runPoll = (context: CommandContext) => pollCommand.run([], context);
const runReview = (context: CommandContext) => reviewCommand.run(["studio", "12"], context);

/**
 * Opens pull request 12 and prepares the owner's accept of it.
 * @param t The test, which removes the files at its end.
 * @returns The world, setPullRequest, which changes the pull request, and accept, which runs the real command.
 */
async function createWorldToAccept(t: TestContext) {
    const { context, remove, terminal, world } = await createCommandWorld();
    t.after(remove);
    const { claude, gateway } = world;
    const setPullRequest = (changes: Parameters<typeof buildStudioPullRequest>[0] = {}) => void gateway.pullRequests.set(12, buildStudioPullRequest(changes));
    const accept = () => {
        terminal.answers.push("12");
        return acceptCommand.run(["studio", "12"], context);
    };
    setPullRequest();
    gateway.branchHeads.set("develop", BASE_COMMIT);
    gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "passed");
    return { accept, claude, context, gateway, setPullRequest };
}

/** @returns The headline of the newest review of a commit. */
async function readHeadlineOn(gateway: FakeGateway, commitId: string): Promise<string | null> {
    const latestReview = await gateway.readLatestReview(12, commitId);
    return latestReview.isOk && latestReview.value !== null ? readReviewHeadline(latestReview.value.body) : null;
}

for (const [runner, run] of [["a poll", runPoll], ["a review by hand", runReview]] as const) {
    test(`accept is refused while ${runner} reviews, also when the head commit is new`, async (t) => {
        const world = await createWorldToAccept(t);
        const exitCodes: number[] = [];
        world.claude.onFirstReview = async () => {
            world.setPullRequest({ headCommitId: NEW_HEAD_COMMIT });
            exitCodes.push(await world.accept());
        };

        await run(world.context);

        assert.deepEqual(exitCodes, [1]);
    });

    test(`accept is refused on the pull request that ${runner} is reviewing`, async (t) => {
        const world = await createWorldToAccept(t);
        const exitCodes: number[] = [];
        world.claude.onFirstReview = async () => exitCodes.push(await world.accept());

        await run(world.context);

        assert.deepEqual(exitCodes, [1]);
    });

    test(`an accept stands at the next poll after ${runner} found that CI still runs`, async (t) => {
        const world = await createWorldToAccept(t);
        world.gateway.pipelineStates.set(HEAD_COMMIT, "pending");
        await run(world.context);
        await world.accept();
        world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");

        await runPoll(world.context);

        assert.equal(await readHeadlineOn(world.gateway, HEAD_COMMIT), "accepted by the owner");
    });

    test(`an accept stands at the next poll after a failed attempt of ${runner}`, async (t) => {
        const world = await createWorldToAccept(t);
        world.claude.answer = fail("timeout", "Claude Code took too long");
        await run(world.context);
        await world.accept();

        await runPoll(world.context);

        assert.equal(await readHeadlineOn(world.gateway, HEAD_COMMIT), "accepted by the owner");
    });
}

test("a poll leaves out the pull request that a review by hand works on, also when its head commit is new", async (t) => {
    const { claude, context, gateway, setPullRequest } = await createWorldToAccept(t);
    claude.onFirstReview = async () => {
        setPullRequest({ headCommitId: NEW_HEAD_COMMIT });
        await runPoll(context);
    };

    await runReview(context);

    assert.deepEqual(gateway.postedReviews.map(({ review }) => review.commitId), [NEW_HEAD_COMMIT]);
});

test("a review by hand always reviews once, also after an accept", async (t) => {
    const { accept, context, gateway } = await createWorldToAccept(t);
    await accept();
    const reviewsBefore = gateway.postedReviews.length;

    await runReview(context);

    assert.deepEqual(gateway.postedReviews.slice(reviewsBefore).map(({ review }) => review.commitId), [HEAD_COMMIT]);
});
