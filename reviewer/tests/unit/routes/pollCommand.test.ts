import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { test } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { commitLockFileFor } from "../../../utils/reviewerPaths.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

const REPOSITORY = fullNameOf(STANDARDS_REPOSITORY);

test("a lock that the disk does not release is logged, and the poll keeps its review and goes on", async (t) => {
    const { context, remove, world } = await aCommandWorld();
    t.after(remove);
    const first = aPullRequest({ baseRepository: REPOSITORY, headRepository: REPOSITORY });
    world.gateway.pullRequests.set(12, first).set(13, aPullRequest({ ...first, headCommitId: NEW_HEAD_COMMIT, number: 13 }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "passed");
    const lockFile = commitLockFileFor(context.paths, STANDARDS_REPOSITORY, HEAD_COMMIT);
    const review = world.claude.review.bind(world.claude);
    world.claude.review = async (prompt) => {
        world.claude.review = review;
        // A folder in place of the lock, so the disk refuses to read it.
        await rm(lockFile);
        await mkdir(lockFile);
        return review(prompt);
    };

    const exitCode = await pollCommand.run([], context);

    assert.equal(exitCode, 0);
    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12, 13]);
    assert.ok(world.logger.lines.includes(`error paramorph-studio-${HEAD_COMMIT}.lock was not released: its lock file cannot be used (EISDIR)`));
});

test("a poll whose state cannot be read reviews nothing, logs an error and exits with a failure", async (t) => {
    const { context, remove, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest({ baseRepository: REPOSITORY, headRepository: REPOSITORY }));
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    // A folder in place of the file, so the disk refuses to read it.
    await mkdir(context.paths.stateFile, { recursive: true });

    const exitCode = await pollCommand.run([], context);

    assert.equal(exitCode, 1);
    assert.deepEqual(world.logger.lines, ["error not polled: the state file cannot be used (EISDIR)"]);
    assert.equal(world.gateway.checks.length, 0);
});
