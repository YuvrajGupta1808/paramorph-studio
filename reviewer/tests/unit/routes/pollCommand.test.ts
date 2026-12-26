import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { aPullRequest, BASE_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

const REPOSITORY = fullNameOf(STANDARDS_REPOSITORY);

test("a poll whose state cannot be read reviews nothing and says why", async (t) => {
    const { context, remove, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest({ baseRepository: REPOSITORY, headRepository: REPOSITORY }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    // A folder in place of the file, so the disk refuses to read it.
    await mkdir(context.paths.stateFile, { recursive: true });

    await pollCommand.run([], context);

    assert.deepEqual(world.logger.lines, ["info not polled: the state file cannot be used (EISDIR)"]);
    assert.equal(world.gateway.checks.length, 0);
});
