import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { commitLockFileFor } from "../../../utils/reviewerPaths.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

const REPOSITORY = fullNameOf(STANDARDS_REPOSITORY);

/**
 * Runs a poll over two pull requests, and the disk does not release the first one's lock.
 * @param t The test, which removes the files at its end.
 * @returns The fakes, after the poll.
 */
async function pollWithStuckLock(t: TestContext) {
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
    await pollCommand.run([], context);
    return world;
}

test("a lock that the disk does not release is logged", async (t) => {
    const { logger } = await pollWithStuckLock(t);

    assert.ok(logger.lines.includes(`error paramorph-studio-${HEAD_COMMIT}.lock was not released: its lock file cannot be used (EISDIR)`));
});

test("a poll goes on to the next pull request when the disk does not release a lock", async (t) => {
    const { gateway } = await pollWithStuckLock(t);

    assert.deepEqual(gateway.postedReviews.map((posted) => posted.pullRequestNumber), [12, 13]);
});

test("a poll that ends gives the run lock back", async (t) => {
    const { context, remove } = await aCommandWorld();
    t.after(remove);

    await pollCommand.run([], context);

    const lock = await context.takeFileLock(context.paths.lockFile);
    assert.equal(lock.isOk, true);
});

test("a poll that ends in an exception gives the run lock back", async (t) => {
    const { context, remove, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.listOpenPullRequests = () => Promise.reject(new Error("a bug"));

    await assert.rejects(pollCommand.run([], context), /a bug/);

    const lock = await context.takeFileLock(context.paths.lockFile);
    assert.equal(lock.isOk, true);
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
