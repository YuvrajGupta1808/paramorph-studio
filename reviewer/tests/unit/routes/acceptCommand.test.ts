import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import { aPullRequest, BASE_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("accept works on the repo it is given", async (t) => {
    const { context, openedRepositories, remove, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);

    await acceptCommand.run(["core", "12"], context);

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});
