import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { createPullRequestLocker } from "../../../routes/pullRequestLocker.ts";
import { fail } from "../../../utils/result.ts";
import { buildPullRequestLockPath } from "../../../utils/reviewerPaths.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("a lock file that the disk refuses is not reported as held by another run", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);
    // A folder in place of the lock, so the disk refuses to read it.
    await mkdir(buildPullRequestLockPath(context.paths, STANDARDS_REPOSITORY, 12), { recursive: true });

    const lock = await createPullRequestLocker(context, STANDARDS_REPOSITORY)(12);

    assert.deepEqual(lock, fail("unavailable", "cannot lock paramorph-studio#12: its lock file cannot be used (EISDIR)"));
});
