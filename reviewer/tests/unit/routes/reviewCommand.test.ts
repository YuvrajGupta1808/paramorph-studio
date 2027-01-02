import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { EXIT_CODES } from "../../../routes/commandContext.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { fail } from "../../../utils/result.ts";
import { buildFinding, buildPullRequest, buildPullRequestFile, BASE_COMMIT, HEAD_COMMIT } from "../../fakes/builders.ts";
import { createCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { FakeClaude } from "../../fakes/fakeServices.ts";

/**
 * Opens pull request 12, whose CI passed.
 * @param t The test, which removes the files at its end.
 * @returns The fakes, and review, which runs the real command on it.
 */
async function createWorldToReview(t: TestContext) {
    const { context, openedRepositories, remove, terminal, world } = await createCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, buildPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    const review = (...flags: string[]) => reviewCommand.run(["core", "12", ...flags], context);
    return { context, gateway: world.gateway, openedRepositories, review, terminal, world };
}

test("review works on the repo it is given", async (t) => {
    const { openedRepositories, review } = await createWorldToReview(t);

    await review();

    assert.deepEqual(openedRepositories, ["paramorph-core"]);
});

test("review says that nothing was posted when the pull request is closed", async (t) => {
    const { gateway, review, terminal } = await createWorldToReview(t);
    gateway.pullRequests.set(12, buildPullRequest({ isOpen: false }));

    const exitCode = await review();

    assert.equal(exitCode, 0);
    assert.deepEqual(terminal.printed, ["The pull request is closed or merged. No review was posted."]);
});

test("review says why nothing was posted when the pull request's lock cannot be taken", async (t) => {
    const { context, review, terminal } = await createWorldToReview(t);
    context.takeFileLock = async () => fail("held", "another run has the lock");

    const exitCode = await review();

    assert.equal(exitCode, 1);
    assert.deepEqual(terminal.printed, ["No review was posted: cannot lock paramorph-core#12: another run has the lock."]);
});

for (const [pipelineState, message] of [
    ["failed", "ci / passed failed on the newest commit. No review was posted."],
    ["pending", "ci / passed is not green yet on the newest commit. No review was posted."],
] as const) {
    test(`review says that CI is not green while ci / passed is ${pipelineState}`, async (t) => {
        const { gateway, review, terminal } = await createWorldToReview(t);
        gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);

        await review();

        assert.deepEqual(terminal.printed, [message]);
    });
}

test("review says that it does not review a pull request into another branch", async (t) => {
    const { gateway, review, terminal } = await createWorldToReview(t);
    gateway.pullRequests.set(12, buildPullRequest({ baseBranch: "feature/other" }));

    await review();

    assert.deepEqual(terminal.printed, ["The pull request goes into feature/other, and the reviewer reviews only what goes into develop or main. No review was posted."]);
});

test("review says that the pull request kept changing", async (t) => {
    const { gateway, review, terminal } = await createWorldToReview(t);
    gateway.branchHeads.set("main", BASE_COMMIT);
    gateway.onReadPullRequest = (readCount) => void gateway.pullRequests.set(12, buildPullRequest({ baseBranch: readCount % 2 === 0 ? "main" : "develop" }));

    await review();

    assert.deepEqual(terminal.printed, ["The pull request kept changing during the review. No review was posted."]);
});

test("review prints a finding that got a thread", async (t) => {
    const { gateway, review, terminal, world } = await createWorldToReview(t);
    gateway.changedFiles.set(12, [buildPullRequestFile()]);
    world.services.claude = new FakeClaude({ findings: [buildFinding({ title: "The volume is wrong" })], notJudged: [] });

    await review();

    assert.match(terminal.printed[0] ?? "", /The volume is wrong/);
});

for (const [attempt, printedIndex, message] of [["second", 1, "The review failed (timeout): no answer."], ["third", 2, "The review failed (timeout): no answer. The pull request says so."]] as const) {
    test(`review says after the ${attempt} failed attempt whether the pull request shows it`, async (t) => {
        const { review, terminal, world } = await createWorldToReview(t);
        world.claude.answer = fail("timeout", "no answer");

        await review();
        await review();
        await review();

        assert.equal(terminal.printed[printedIndex], message);
    });
}

test("a review that fails exits with a failure", async (t) => {
    const { gateway, review } = await createWorldToReview(t);
    gateway.pullRequests.clear();

    const exitCode = await review();

    assert.equal(exitCode, 1);
});

test("review refuses a mistyped --dry-run, and starts no review", async (t) => {
    const { openedRepositories, review, terminal } = await createWorldToReview(t);

    const exitCode = await review("--dryrun");

    assert.equal(exitCode, EXIT_CODES.usage);
    assert.deepEqual([openedRepositories, terminal.printed], [[], ["unknown argument '--dryrun'. Usage: review <repo> <number> [--dry-run]"]]);
});

test("a dry run posts nothing", async (t) => {
    const { gateway, review } = await createWorldToReview(t);

    await review("--dry-run");

    assert.deepEqual(gateway.postedReviews, []);
});

test("a dry run prints the whole review", async (t) => {
    const { review, terminal } = await createWorldToReview(t);

    await review("--dry-run");

    assert.match(terminal.printed[0] ?? "", /\n\n## Paramorph Code Reviewer: approved\n[\s\S]*\nReviewed locally by Claude\.$/);
});

test("a dry run prints a finding", async (t) => {
    const { review, terminal, world } = await createWorldToReview(t);
    world.services.claude = new FakeClaude({ findings: [buildFinding({ title: "The volume is wrong" })], notJudged: [] });

    await review("--dry-run");

    assert.match(terminal.printed[0] ?? "", /The volume is wrong/);
});

test("a dry run says that nothing was posted", async (t) => {
    const { review, terminal } = await createWorldToReview(t);

    await review("--dry-run");

    assert.match(terminal.printed[0] ?? "", /^Dry run, nothing posted\.\nAPPROVE\n/);
});
