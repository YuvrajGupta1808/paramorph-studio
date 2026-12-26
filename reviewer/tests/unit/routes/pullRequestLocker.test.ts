import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { test } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { commitLockerFor } from "../../../routes/commitLocker.ts";
import { fail } from "../../../utils/result.ts";
import { commitLockFileFor } from "../../../utils/reviewerPaths.ts";
import { HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

test("a lock file that the disk refuses is not reported as held by another run", async (t) => {
    const { context, remove } = await aCommandWorld();
    t.after(remove);
    // A folder in place of the lock, so the disk refuses to read it.
    await mkdir(commitLockFileFor(context.paths, STANDARDS_REPOSITORY, HEAD_COMMIT), { recursive: true });

    const lock = await commitLockerFor(context, STANDARDS_REPOSITORY)(HEAD_COMMIT);

    assert.deepEqual(lock, fail("unavailable", `cannot lock head commit ${HEAD_COMMIT} of paramorph-studio: its lock file cannot be used (EISDIR)`));
});
