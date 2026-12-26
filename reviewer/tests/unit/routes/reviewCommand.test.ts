import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { fail } from "../../../utils/result.ts";
import { aPullRequest, BASE_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("review says that nothing was posted when the pull request is closed", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest({ isOpen: false }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);

    const exitCode = await reviewCommand.run(["core", "12"], context);

    assert.equal(exitCode, 0);
    assert.deepEqual(terminal.printed, ["The pull request is closed or merged. No review was posted."]);
});

test("review says why nothing was posted, and fails, when the head commit is locked", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.services.lockCommit = async () => fail("unavailable", "its lock file cannot be used (ENOSPC)");

    const exitCode = await reviewCommand.run(["core", "12"], context);

    assert.equal(exitCode, 1);
    assert.match(terminal.printed.join("\n"), /^No review was posted: .*ENOSPC/);
});
