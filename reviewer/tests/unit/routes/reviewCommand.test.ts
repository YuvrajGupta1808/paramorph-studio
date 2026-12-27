import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { fail } from "../../../utils/result.ts";
import { aFinding, aPullRequest, aPullRequestFile, BASE_COMMIT, HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { FakeClaude } from "../../fakes/fakeServices.ts";

/**
 * Opens pull request 12, whose CI passed.
 * @param t The test, which removes the files at its end.
 * @returns The fakes, and review, which runs the real command on it.
 */
async function aWorldToReview(t: TestContext) {
    const { context, openedRepositories, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    const review = (...flags: string[]) => reviewCommand.run(["core", "12", ...flags], context);
    return { context, gateway: world.gateway, openedRepositories, review, terminal, world };
}

test("review works on the repo it is given", async (t) => {
    const { openedRepositories, review } = await aWorldToReview(t);

    await review();

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});

test("review says that nothing was posted when the pull request is closed", async (t) => {
    const { gateway, review, terminal } = await aWorldToReview(t);
    gateway.pullRequests.set(12, aPullRequest({ isOpen: false }));

    const exitCode = await review();

    assert.equal(exitCode, 0);
    assert.deepEqual(terminal.printed, ["The pull request is closed or merged. No review was posted."]);
});

test("review says why nothing was posted when the head commit's lock cannot be taken", async (t) => {
    const { context, review, terminal } = await aWorldToReview(t);
    context.takeFileLock = async () => fail("held", "another run has the lock");

    const exitCode = await review();

    assert.equal(exitCode, 1);
    assert.deepEqual(terminal.printed, [`No review was posted: cannot lock head commit ${HEAD_COMMIT} of paramorph-core: another run has the lock.`]);
});

test("a review that fails exits with a failure", async (t) => {
    const { gateway, review } = await aWorldToReview(t);
    gateway.pullRequests.clear();

    const exitCode = await review();

    assert.equal(exitCode, 1);
});

test("a dry run posts nothing", async (t) => {
    const { gateway, review } = await aWorldToReview(t);

    await review("--dry-run");

    assert.deepEqual([gateway.checks, gateway.postedReviews], [[], []]);
});

test("a dry run prints the whole review", async (t) => {
    const { review, terminal } = await aWorldToReview(t);

    await review("--dry-run");

    assert.match(terminal.printed[0] ?? "", /\n\n## Paramorph Code Reviewer: approved\n[\s\S]*\nReviewed locally by Claude\.$/);
});

test("a dry run prints a finding that would get a thread", async (t) => {
    const { gateway, review, terminal, world } = await aWorldToReview(t);
    gateway.changedFiles.set(12, [aPullRequestFile()]);
    world.services.claude = new FakeClaude({ findings: [aFinding({ title: "The volume is wrong" })], notJudged: [] });

    await review("--dry-run");

    assert.match(terminal.printed[0] ?? "", /The volume is wrong/);
});

test("a dry run says that nothing was posted", async (t) => {
    const { review, terminal } = await aWorldToReview(t);

    await review("--dry-run");

    assert.match(terminal.printed[0] ?? "", /^Dry run, nothing posted\.\nAPPROVE \/ success/);
});
