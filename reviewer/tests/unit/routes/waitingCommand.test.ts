import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { waitingCommand } from "../../../routes/waitingCommand.ts";
import { BASE_COMMIT, buildPullRequest, buildReviewThread } from "../../fakes/builders.ts";
import { createCommandWorld, type FakeCommandWorld } from "../../fakes/fakeCommandContext.ts";

async function createWaitingCommandWorld(t: TestContext): Promise<FakeCommandWorld> {
    const commandWorld = await createCommandWorld();
    t.after(commandWorld.remove);
    return commandWorld;
}

test("waiting says that nothing waits, and succeeds", async (t) => {
    const { context, terminal } = await createWaitingCommandWorld(t);

    const exitCode = await waitingCommand.run([], context);

    assert.deepEqual([exitCode, terminal.printed], [EXIT_CODES.success, ["No pull request waits for you."]]);
});

test("waiting names an approved pull request that an open thread holds", async (t) => {
    const { context, terminal, world } = await createWaitingCommandWorld(t);
    const pullRequest = buildPullRequest();
    world.gateway.pullRequests.set(pullRequest.number, pullRequest);
    world.gateway.branchHeads.set(pullRequest.baseBranch, BASE_COMMIT);
    await world.gateway.postReview(pullRequest.number, { body: "## Paramorph Code Reviewer: approved", commitId: pullRequest.headCommitId, event: "APPROVE" });
    world.gateway.threadsByPullRequest.set(pullRequest.number, [buildReviewThread()]);

    await waitingCommand.run([], context);

    assert.match(terminal.printed.join("\n"), /Approved, but an open comment thread holds the merge:\n.*#\d+/);
});

test("waiting says which repo it could not read, and fails", async (t) => {
    const { context, terminal, world } = await createWaitingCommandWorld(t);
    world.gateway.failures.set("listOpenPullRequests", { category: "unavailable", message: "GitHub is down" });

    const exitCode = await waitingCommand.run([], context);

    assert.equal(exitCode, EXIT_CODES.failure);
    assert.match(terminal.printed.join("\n"), /^Could not read .*GitHub is down$/m);
});
