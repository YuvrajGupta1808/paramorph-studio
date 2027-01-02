import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { BASE_COMMIT, buildPullRequest } from "../../fakes/builders.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("accept works on the repo it is given", async (t) => {
    const { context, openedRepositories, remove, world } = await createCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, buildPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);

    await acceptCommand.run(["core", "12"], context);

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});

test("accept refuses an argument that it does not know, and approves nothing", async (t) => {
    const { context, openedRepositories, remove, terminal } = await createCommandWorld();
    t.after(remove);

    const exitCode = await acceptCommand.run(["core", "12", "--dry-run"], context);

    assert.equal(exitCode, EXIT_CODES.usage);
    assert.deepEqual([openedRepositories, terminal.printed], [[], ["unknown argument '--dry-run'. Usage: accept <repo> <number>"]]);
});
