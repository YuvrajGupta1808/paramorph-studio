import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { fail } from "../../../utils/result.ts";
import { buildPullRequestLockPath } from "../../../utils/reviewerPaths.ts";
import { BASE_COMMIT, buildStudioPullRequest, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { waitForever } from "../../fakes/fakeServices.ts";

/** @returns A command world, removed at the test's end, with one pull request that waits for a review. */
async function createWaitingWorld(t: TestContext) {
    const { context, remove, world } = await createCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, buildStudioPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    return { context, world };
}

/**
 * Runs a poll over two pull requests, and the disk does not release the first one's lock.
 * @param t The test, which removes the files at its end.
 * @returns The fakes, after the poll.
 */
async function pollWithStuckLock(t: TestContext) {
    const { context, world } = await createWaitingWorld(t);
    world.gateway.pullRequests.set(13, buildStudioPullRequest({ headCommitId: NEW_HEAD_COMMIT, number: 13 }));
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "passed");
    const lockFile = buildPullRequestLockPath(context.paths, STANDARDS_REPOSITORY, 12);
    world.claude.onFirstReview = async () => {
        // A folder in place of the lock, so the disk refuses to read it.
        await rm(lockFile);
        await mkdir(lockFile);
    };
    await pollCommand.run([], context);
    return world;
}

test("a lock that the disk does not release is logged", async (t) => {
    const { logger } = await pollWithStuckLock(t);

    assert.ok(logger.lines.includes("error paramorph-studio-12.lock was not released: its lock file cannot be used (EISDIR)"));
});

test("a poll goes on to the next pull request when the disk does not release a lock", async (t) => {
    const { gateway } = await pollWithStuckLock(t);

    // Both reviews run at once, so either can post first.
    assert.deepEqual(gateway.postedReviews.map((posted) => posted.pullRequestNumber).toSorted(), [12, 13]);
});

test("a poll that ends gives the run lock back", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);

    await pollCommand.run([], context);

    const lock = await context.takeFileLock(context.paths.lockFile);
    assert.equal(lock.isOk, true);
});

test("a poll that ends in an exception gives the run lock back", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);
    const failToWrite = () => {
        throw new Error("the log cannot be written");
    };

    await assert.rejects(pollCommand.run([], { ...context, logger: { error: failToWrite, info: failToWrite } }), /the log cannot be written/);

    const lock = await context.takeFileLock(context.paths.lockFile);
    assert.equal(lock.isOk, true);
});

/**
 * Runs a poll whose state file cannot be read, with one pull request that waits for a review.
 * @param t The test, which removes the files at its end.
 * @returns The poll's exit code and the fakes.
 */
async function pollWithUnreadableState(t: TestContext) {
    const { context, world } = await createWaitingWorld(t);
    // A folder in place of the file, so the disk refuses to read it.
    await mkdir(context.paths.stateFile, { recursive: true });
    const exitCode = await pollCommand.run([], context);
    return { exitCode, world };
}

test("a poll whose state cannot be read reviews nothing", async (t) => {
    const { world } = await pollWithUnreadableState(t);

    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a poll whose state cannot be read exits with a failure", async (t) => {
    const { exitCode } = await pollWithUnreadableState(t);

    assert.equal(exitCode, 1);
});

test("a poll whose state cannot be read logs why", async (t) => {
    const { world } = await pollWithUnreadableState(t);

    assert.deepEqual(world.logger.lines, [
        "error could not record the round: the state file cannot be used (EISDIR)",
        "error started nothing more: the state file cannot be used (EISDIR); reviews running: 0",
    ]);
});

test("a poll that cannot start while another one runs logs that as info", async (t) => {
    const { context, remove, world } = await createCommandWorld();
    t.after(remove);
    await context.takeFileLock(context.paths.lockFile);

    const exitCode = await pollCommand.run([], context);

    assert.equal(exitCode, 1);
    assert.deepEqual(world.logger.lines, [`info poll not started: another reviewer run (process ${process.pid}) is in progress`]);
});

test("a poll whose lock file cannot be used logs an error", async (t) => {
    const { context, remove, world } = await createCommandWorld();
    t.after(remove);
    // A folder in place of the lock, so the disk refuses to read it.
    await mkdir(context.paths.lockFile, { recursive: true });

    const exitCode = await pollCommand.run([], context);

    assert.equal(exitCode, 1);
    assert.deepEqual(world.logger.lines, ["error poll not started: its lock file cannot be used (EISDIR)"]);
});

test("a poll that cannot connect fails and logs why", async (t) => {
    const { context, remove, world } = await createCommandWorld();
    t.after(remove);
    context.connect = async () => fail("unavailable", "the Keychain has no key");

    const exitCode = await pollCommand.run([], context);

    assert.equal(exitCode, 1);
    assert.deepEqual(world.logger.lines, ["error poll skipped: the Keychain has no key"]);
});

test("a poll exits with a failure when a review ended in an exception", async (t) => {
    const { context, world } = await createWaitingWorld(t);
    world.claude.review = () => Promise.reject(new Error("a bug"));

    const exitCode = await pollCommand.run([], context);

    assert.equal(exitCode, 1);
});

test("a poll that ends stops its last wait, which would keep the process alive", async (t) => {
    const { context, world } = await createWaitingWorld(t);
    const wait = Promise.withResolvers<AbortSignal>();
    context.sleep = (_milliseconds, signal) => {
        wait.resolve(signal);
        return waitForever();
    };
    world.claude.onFirstReview = async () => void (await wait.promise);

    await pollCommand.run([], context);

    const signal = await wait.promise;
    assert.equal(signal.aborted, true);
});

test("a poll records what it did", async (t) => {
    const { context, remove } = await createCommandWorld();
    t.after(remove);

    await pollCommand.run([], context);

    const state = await context.stateStore.load();
    assert.equal(state.isOk && state.value.lastPollSummary, "polled every repo; reviews running: 0");
});

test("a poll logs what it did", async (t) => {
    const { context, remove, world } = await createCommandWorld();
    t.after(remove);

    await pollCommand.run([], context);

    assert.deepEqual(world.logger.lines, ["info polled every repo; reviews running: 0"]);
});
