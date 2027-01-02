import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Finding } from "../../../../models/finding.ts";
import { SKILLS_REPOSITORY } from "../../../../models/paramorphRepositories.ts";
import type { PullRequest } from "../../../../models/pullRequest.ts";
import { formatFullName } from "../../../../models/repositoryIdentity.ts";
import type { PipelineState } from "../../../../models/reviewDecision.ts";
import { buildAttemptKey, isOverloadKey } from "../../../../services/review/failureKeys.ts";
import { writeFinding } from "../../../../services/review/findingText.ts";
import { type PullRequestLocker, reviewPullRequest } from "../../../../services/review/reviewPullRequest.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import {
    aChangedFile,
    aChangeSet,
    aFinding,
    aPullRequest,
    aPullRequestFile,
    BASE_COMMIT,
    HEAD_COMMIT,
    LARGE_MODEL,
    MERGE_BASE_COMMIT,
    NEW_BASE_COMMIT,
    NEW_HEAD_COMMIT,
    SMALL_MODEL,
} from "../../../fakes/builders.ts";
import { aRecordingLock, aReviewWorld, aStateStore, createLocks, FakeClaude, type FakeReviewWorld, takeAnyLock } from "../../../fakes/fakeServices.ts";

const COULD_NOT_FINISH = /^## Paramorph Code Reviewer: the review could not finish\n\nThis review ended without a decision/;
const OVERLOAD = fail("overloaded", "Claude Code reported an overload or a short limit on requests");
const PULL_REQUEST_NUMBER = 12;

/** @returns What a change of the state returns while another run holds its lock. */
async function failForLockedState() {
    return fail("unavailable", "the state is locked");
}

function worldWith(pipelineState: PipelineState = "passed"): FakeReviewWorld {
    const world = aReviewWorld();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.branchHeads.set("main", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, pipelineState);
    return world;
}

function review(world: FakeReviewWorld, isDryRun = false, lockPullRequest: PullRequestLocker = takeAnyLock) {
    return reviewPullRequest({ isDryRun, lockPullRequest, pullRequestNumber: PULL_REQUEST_NUMBER }, world.services);
}

/** @returns The event of each posted review, in order. */
function postedEvents({ gateway }: FakeReviewWorld): string[] {
    return gateway.postedReviews.map((posted) => posted.review.event);
}

// The review reads the pull request once at its start and once just before it posts.
function changeDuringReview(world: FakeReviewWorld, changes: Parameters<typeof aPullRequest>[0]): void {
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest(changes));
        }
    };
}

function useClaude(world: FakeReviewWorld, claude: FakeClaude): void {
    world.claude = claude;
    world.services.claude = claude;
}

test("a pull request that is reviewed again after a fix stays on the model of its first review", async () => {
    const world = worldWith();
    const largeFile = aChangedFile({ additions: 500 });
    world.workspaces.changeSet = aChangeSet({ changedFiles: [largeFile] });
    await review(world);
    world.workspaces.changeSet = aChangeSet();

    await review(world);

    assert.deepEqual(world.claude.models, [LARGE_MODEL, LARGE_MODEL]);
});

test("a pull request that has grown past the limit moves to the model for large changes", async () => {
    const world = worldWith();
    await review(world);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 500 })] });

    await review(world);

    assert.deepEqual(world.claude.models, [SMALL_MODEL, LARGE_MODEL]);
});

test("each posted review names its model in its last line", async () => {
    const world = worldWith();

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /\nReviewed locally by Claude \(claude-sonnet-5-6, for small changes\)\.$/);
});

test("the prompt gets the repo's name from the reviewer's own list, never from the pull request", async () => {
    const skillsRepository = formatFullName(SKILLS_REPOSITORY);
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseRepository: skillsRepository, headRepository: skillsRepository }));

    await review(world);

    const prompt = world.claude.prompts.join("\n");
    assert.match(prompt, /^Repository: example\/paramorph-core$/m);
    assert.doesNotMatch(prompt, /skills\//);
});

for (const [description, change, isDryRun, expectedOutcome] of [
    ["a pull request whose ci / passed failed", { pipelineState: "failed" }, false, { kind: "ci-not-passed", pipelineState: "failed" }],
    ["a pull request whose ci / passed is pending", { pipelineState: "pending" }, false, { kind: "ci-not-passed", pipelineState: "pending" }],
    ["a pull request into another branch", { baseBranch: "feature/other" }, false, { baseBranch: "feature/other", kind: "other-target" }],
    ["a dry run of a pull request into another branch", { baseBranch: "feature/other" }, true, { baseBranch: "feature/other", kind: "other-target" }],
    ["a pull request that is already closed", { isOpen: false }, false, { kind: "closed" }],
] as const) {
    /** @returns The outcome, the fakes and what happened to the lock. */
    const reviewUnstarted = async () => {
        const { pipelineState = "passed", ...overrides }: Partial<PullRequest> & { pipelineState?: PipelineState } = change;
        const world = worldWith(pipelineState);
        world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest(overrides));
        world.gateway.branchHeads.set("feature/other", BASE_COMMIT);
        const { events, lockPullRequest } = aRecordingLock();
        const outcome = await review(world, isDryRun, lockPullRequest);
        return { ...world, events, outcome };
    };

    test(`${description} ends with the reason`, async () => {
        const { outcome } = await reviewUnstarted();

        assert.deepEqual(outcome, expectedOutcome);
    });

    test(`${description} takes no lock`, async () => {
        const { events } = await reviewUnstarted();

        assert.deepEqual(events, []);
    });

    test(`${description} starts no Claude`, async () => {
        const { claude } = await reviewUnstarted();

        assert.deepEqual(claude.prompts, []);
    });

    test(`${description} gets no review`, async () => {
        const { gateway } = await reviewUnstarted();

        assert.deepEqual(gateway.postedReviews, []);
    });
}

test("a pull request into main is reviewed", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main" }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("a warning requests changes", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["REQUEST_CHANGES"]);
});

test("a warning requests changes even when a protected file also changed", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: ".github/workflows/ci.yml" })] });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["REQUEST_CHANGES"]);
});

test("a clean change is approved", async () => {
    const world = worldWith();

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("suggestions alone do not stop an approval", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding({ severity: "suggestion" })], notJudged: [] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("a protected file posts a comment and waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "reviewer/services/review/decideReview.ts" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a change to the Dev Bible without findings is approved", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "standards/dev-bible.md" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("the size of a change does not make it wait for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 9000, deletions: 1000 })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

test("anything Claude could not judge waits for the owner", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [], notJudged: [{ file: "src/volume.ts", reason: "Needs running to judge." }] }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a review names what Claude could not judge", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [], notJudged: [{ file: "src/volume.ts", reason: "Needs running to judge." }] }));

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /Needs running to judge\./);
});

test("a binary file waits for the owner even when Claude says nothing about it", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 0, deletions: 0, isBinary: true, path: "docs/logo.png" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a changed submodule pin waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 1, deletions: 1, isSubmodule: true, path: "vendor/library" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a diff cut at the size limit waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ isDiffTruncated: true });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a description cut at the size limit waits for the owner, also when Claude does not name it", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ body: "a".repeat(65_537) }));

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /The description was longer than the prompt holds, so its end was cut\./);
});

test("an exact copy of the synced standards passes without Claude", async () => {
    const world = worldWith();
    const workflow = "name: CI\n";
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, workflow);
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", workflow);

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
    assert.equal(world.claude.prompts.length, 0);
});

test("a protected file that differs from the standards waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, "name: CI\non: push\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", "name: CI\n");

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("an exact copy among other changes is not counted as protected", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: "LICENSE" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:LICENSE`, "MIT License\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/LICENSE", "MIT License\n");

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
    assert.equal(world.claude.prompts.length, 1);
});

test("a develop-to-main pull request of passed work is approved without Claude", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });

    await review(world);

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
    assert.equal(world.claude.prompts.length, 0);
    assert.equal(world.workspaces.openCount, 0);
});

test("an approval by an exemption shows only the heading and the reason", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT]);

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", /^## Paramorph Code Reviewer: approved\n\n- [^\n]+$/);
});

test("a develop-to-main pull request with one unreviewed commit gets a normal review", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });

    await review(world);

    assert.equal(world.claude.prompts.length, 1);
    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a head that moves before posting starts the review again on the new head", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });

    await review(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => [posted.review.commitId, posted.review.event]), [[NEW_HEAD_COMMIT, "APPROVE"]]);
});

test("a change during the review is logged, with the repo and the number", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });

    await review(world);

    assert.ok(world.logger.lines.includes("info paramorph-core#12: changed during the review"));
});

test("a target branch that moves during the review does not start it again", async () => {
    const world = worldWith();
    world.claude.onFirstReview = async () => world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await review(world);

    assert.deepEqual([world.claude.prompts.length, postedEvents(world)], [1, ["APPROVE"]]);
});

/** @returns The fakes after a review whose pull request got another target branch, with another tip, while Claude ran. */
async function reviewWithNewTarget(): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.gateway.branchHeads.set("main", NEW_BASE_COMMIT);
    changeDuringReview(world, { baseBranch: "main" });
    await review(world);
    return world;
}

test("another target branch before posting starts the review again on its tip", async () => {
    const { workspaces } = await reviewWithNewTarget();

    assert.deepEqual(workspaces.requests.map(({ baseCommitId }) => baseCommitId), [BASE_COMMIT, NEW_BASE_COMMIT]);
});

test("a review that starts again for another target branch is posted once", async () => {
    const world = await reviewWithNewTarget();

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

for (const [change, changes, kind] of [
    ["closes", { isOpen: false }, "closed"],
    ["gets a head whose CI still runs", { headCommitId: NEW_HEAD_COMMIT }, "ci-not-passed"],
    ["changes to a branch that gets no reviews", { baseBranch: "feature/other" }, "other-target"],
] as const) {
    /** @returns The outcome and the fakes of a review whose pull request changed this way while Claude ran. */
    const reviewUntilChange = async () => {
        const world = worldWith();
        world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, "pending");
        changeDuringReview(world, changes);
        const outcome = await review(world);
        return { ...world, outcome };
    };

    test(`a pull request that ${change} during its review ends it as ${kind}`, async () => {
        const { outcome } = await reviewUntilChange();

        assert.equal(outcome.kind, kind);
    });

    test(`a pull request that ${change} during its review is not read a second time`, async () => {
        const { claude } = await reviewUntilChange();

        assert.equal(claude.prompts.length, 1);
    });

    test(`a pull request that ${change} during its review gets no review`, async () => {
        const { gateway } = await reviewUntilChange();

        assert.deepEqual(gateway.postedReviews, []);
    });
}

/** @returns The outcome and the fakes of a review whose target branch has no tip that can be read. */
async function reviewWithoutTargetTip() {
    const world = worldWith();
    world.gateway.branchHeads.clear();
    const outcome = await review(world);
    return { ...world, outcome };
}

test("a target branch whose tip cannot be read ends the review", async () => {
    const { outcome } = await reviewWithoutTargetTip();

    assert.deepEqual(outcome, { error: { category: "not-found", message: "no branch develop" }, hasGivenUp: false, kind: "failed" });
});

test("a target branch whose tip cannot be read counts no attempt", async () => {
    const { ledger } = await reviewWithoutTargetTip();

    assert.equal(ledger.attempts.size, 0);
});

/** @returns The fakes after a review that has to wait for Claude, while the state cannot be changed. */
async function reviewWithoutSavedWait(category: "overloaded" | "plan-limit"): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = fail(category, "no answer");
    world.ledger.backOffUntil = failForLockedState;
    await review(world);
    return world;
}

for (const [category, cause] of [["overloaded", "overload"], ["plan-limit", "plan limit"]] as const) {
    test(`a wait for Claude's ${cause} that cannot be recorded posts nothing`, async () => {
        const { gateway } = await reviewWithoutSavedWait(category);

        assert.deepEqual(gateway.postedReviews, []);
    });

    test(`a wait for Claude's ${cause} that cannot be recorded is logged`, async () => {
        const { logger } = await reviewWithoutSavedWait(category);

        assert.ok(logger.lines.includes(`error paramorph-core#12: could not record the wait for Claude's ${cause}: the state is locked`));
    });
}

/** @returns The outcome and the fakes of a review that is posted while the state cannot be changed. */
async function reviewWithoutClearedFailures() {
    const world = worldWith();
    world.ledger.clearFailures = failForLockedState;
    const outcome = await review(world);
    return { ...world, outcome };
}

test("a posted review is decided when its failures cannot be cleared", async () => {
    const { outcome } = await reviewWithoutClearedFailures();

    assert.equal(outcome.kind, "decided");
});

test("a review stands on GitHub when its failures cannot be cleared", async () => {
    const world = await reviewWithoutClearedFailures();

    assert.deepEqual(postedEvents(world), ["APPROVE"]);
});

for (const failures of ["failed attempts", "overloads"]) {
    test(`a posted review whose ${failures} cannot be cleared says so in the log`, async () => {
        const { logger } = await reviewWithoutClearedFailures();

        assert.ok(logger.lines.includes(`error paramorph-core#12: could not clear the ${failures}: the state is locked`));
    });
}

/** @returns The outcome and the fakes of a review that fails while the state cannot be changed. */
async function reviewWithoutCount(category: "overloaded" | "timeout") {
    const world = worldWith();
    world.claude.answer = fail(category, "no answer");
    world.ledger.recordFailure = failForLockedState;
    const outcome = await review(world);
    return { ...world, outcome };
}

for (const [category, failure, counted] of [["overloaded", "an overload", "overloads"], ["timeout", "a failed attempt", "failed attempts"]] as const) {
    test(`${failure} that cannot be counted ends the review, so it does not repeat for ever`, async () => {
        const { outcome } = await reviewWithoutCount(category);

        assert.ok(outcome.kind === "failed" && outcome.hasGivenUp);
    });

    test(`${failure} that cannot be counted says on the pull request that the review could not finish`, async () => {
        const { gateway } = await reviewWithoutCount(category);

        assert.match(gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
    });

    test(`${failure} that cannot be counted posts a review that only comments`, async () => {
        const world = await reviewWithoutCount(category);

        assert.deepEqual(postedEvents(world), ["COMMENT"]);
    });

    test(`${failure} that cannot be counted is logged`, async () => {
        const { logger } = await reviewWithoutCount(category);

        assert.ok(logger.lines.includes(`error paramorph-core#12: could not count the ${counted}: the state is locked`));
    });
}

test("polls also wait after an overload that ends the review", async () => {
    const { ledger } = await reviewWithoutCount("overloaded");

    assert.equal(ledger.limitedUntil?.toISOString(), "2026-12-25T12:10:00.000Z");
});

test("a state file that the disk refuses ends a failed review", async (t) => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    t.after(() => rm(stateDirectory, { force: true, recursive: true }));
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code took too long");
    // A folder in place of the file, so the disk refuses to read it.
    world.services.ledger = aStateStore(stateDirectory, `${stateDirectory}.lock`);

    await review(world);

    assert.match(world.gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
});

for (const isDryRun of [false, true]) {
    const runName = isDryRun ? "dry run" : "review";
    /** @returns The outcome and the fakes of a run while another one holds the pull request's lock. */
    const reviewWhileLocked = async () => {
        const world = worldWith();
        const lockPullRequest = createLocks();
        await lockPullRequest(PULL_REQUEST_NUMBER);
        const outcome = await review(world, isDryRun, lockPullRequest);
        return { ...world, outcome };
    };

    test(`a ${runName} says that another run holds the pull request's lock`, async () => {
        const { outcome } = await reviewWhileLocked();

        assert.equal(outcome.kind, "locked");
    });

    test(`a ${runName} starts no Claude while another run holds the pull request's lock`, async () => {
        const { claude } = await reviewWhileLocked();

        assert.deepEqual(claude.prompts, []);
    });

    test(`a ${runName} posts nothing while another run holds the pull request's lock`, async () => {
        const { gateway } = await reviewWhileLocked();

        assert.deepEqual(gateway.postedReviews, []);
    });
}

test("a finished review gives its pull request's lock back", async () => {
    const world = worldWith();
    const lockPullRequest = createLocks();

    await review(world, false, lockPullRequest);

    const lock = await lockPullRequest(PULL_REQUEST_NUMBER);
    assert.equal(lock.isOk, true);
});

test("a review that starts again holds its pull request's lock the whole time", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });
    const { events, lockPullRequest } = aRecordingLock();

    await review(world, false, lockPullRequest);

    assert.deepEqual([events, world.claude.prompts.length], [["take 12", "release 12"], 2]);
});

test("a pull request that cannot be read again before posting counts as a failed attempt", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.delete(PULL_REQUEST_NUMBER);
        }
    };

    await review(world);

    assert.equal(world.ledger.attempts.size, 1);
});

test("every log line about a review names its pull request", async () => {
    const world = worldWith();
    changeDuringReview(world, { headCommitId: NEW_HEAD_COMMIT });
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.deepEqual(world.logger.lines, [
        "info paramorph-core#12: review started",
        "info paramorph-core#12: looked at head aaaaaaa, target develop at bbbbbbb: Claude took 90 s with claude-sonnet-5-6, 8 turns, 40000 input and 3000 output tokens",
        "info paramorph-core#12: changed during the review",
        "info paramorph-core#12: review started",
        "info paramorph-core#12: looked at head ddddddd, target develop at bbbbbbb: Claude took 90 s with claude-sonnet-5-6, 8 turns, 40000 input and 3000 output tokens",
        "error paramorph-core#12: review failed: unavailable: GitHub is down",
        "info paramorph-core#12: failed attempts at this commit: 1, limit 3",
    ]);
});

/** @returns The outcome and the fakes of a review whose pull request gets another target branch at every read. */
async function reviewWhileChanging() {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: readCount % 2 === 0 ? "main" : "develop" }));
    };
    const outcome = await review(world);
    return { ...world, outcome };
}

test("a pull request that keeps changing ends its review as such", async () => {
    const { outcome } = await reviewWhileChanging();

    assert.equal(outcome.kind, "kept-changing");
});

test("a pull request that keeps changing starts Claude three times", async () => {
    const { claude } = await reviewWhileChanging();

    assert.equal(claude.prompts.length, 3);
});

test("a pull request that keeps changing gets nothing posted", async () => {
    const { gateway } = await reviewWhileChanging();

    assert.deepEqual(gateway.postedReviews, []);
});

test("an error posts nothing", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code ended with error_during_execution");

    await review(world);

    assert.deepEqual(postedEvents(world), []);
});

async function reviewRepeatedly(world: FakeReviewWorld, reviewCount: number): Promise<void> {
    for (let count = 0; count < reviewCount; count += 1) {
        await review(world);
    }
}

/** @returns The fakes after three failed attempts at one head commit. */
async function worldOutOfAttempts(): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = fail("timeout", "an-internal-detail");
    await reviewRepeatedly(world, 3);
    return world;
}

test("the second failed attempt posts nothing", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");

    await reviewRepeatedly(world, 2);

    assert.deepEqual(postedEvents(world), []);
});

test("the third failed attempt posts a review that only comments on the head commit", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.deepEqual(gateway.postedReviews.map((posted) => [posted.review.commitId, posted.review.event]), [[HEAD_COMMIT, "COMMENT"]]);
});

test("the review after the third failed attempt says that it ended without a decision, without counts and without a last line", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.equal(
        gateway.postedReviews[0]?.review.body,
        "## Paramorph Code Reviewer: the review could not finish\n\nThis review ended without a decision. The reviewer's log has the error. Run `review` on this pull request to try again, or push a new commit.",
    );
});

test("the review that could not finish opens no thread", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.equal(gateway.postedReviews[0]?.review.comments, undefined);
});

test("the review that could not finish leaves the error out", async () => {
    const { gateway } = await worldOutOfAttempts();

    assert.doesNotMatch(gateway.postedReviews[0]?.review.body ?? "", /an-internal-detail/);
});

/** @returns The fakes after a review by hand that succeeds, once three attempts have failed. */
async function reviewByHandAfterFailures(): Promise<FakeReviewWorld> {
    const world = await worldOutOfAttempts();
    world.claude.answer = new FakeClaude().answer;
    await review(world);
    return world;
}

test("a review by hand can still approve after three failed attempts", async () => {
    const world = await reviewByHandAfterFailures();

    assert.deepEqual(postedEvents(world), ["COMMENT", "APPROVE"]);
});

test("a finished review forgets the failed attempts", async () => {
    const { ledger } = await reviewByHandAfterFailures();

    assert.equal(ledger.attempts.size, 0);
});

test("a review by hand that fails again starts Claude", async () => {
    const world = await worldOutOfAttempts();

    await review(world);

    assert.equal(world.claude.prompts.length, 4);
});

test("a review by hand that fails again does not say a second time that it could not finish", async () => {
    const world = await worldOutOfAttempts();

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

for (const method of ["postReview", "readLatestReview"]) {
    /** Fails three attempts while GitHub refuses this call, and returns the last outcome with the fakes. */
    const reviewWithoutPost = async () => {
        const world = worldWith();
        world.claude.answer = fail("timeout", "no answer");
        world.gateway.failures.set(method, { category: "unavailable", message: "GitHub is down" });
        await reviewRepeatedly(world, 2);
        const outcome = await review(world);
        return { ...world, outcome };
    };

    test(`the reviewer has not given up when ${method} fails after the third failed attempt`, async () => {
        const { outcome } = await reviewWithoutPost();

        assert.deepEqual(outcome, { error: { category: "timeout", message: "no answer" }, hasGivenUp: false, kind: "failed" });
    });

    test(`nothing is posted when ${method} fails after the third failed attempt`, async () => {
        const { gateway } = await reviewWithoutPost();

        assert.deepEqual(gateway.postedReviews, []);
    });

    test(`the log says when ${method} fails after the third failed attempt`, async () => {
        const { logger } = await reviewWithoutPost();

        assert.equal(logger.lines.at(-1), "error paramorph-core#12: could not end the unfinished review: GitHub is down");
    });

    test(`a review by hand that fails too says that it could not finish, once ${method} works again`, async () => {
        const world = await reviewWithoutPost();
        world.gateway.failures.delete(method);

        await review(world);

        assert.deepEqual(postedEvents(world), ["COMMENT"]);
    });
}

function reviewInPoll(world: FakeReviewWorld) {
    return reviewPullRequest({ isAttemptLimited: true, isDryRun: false, lockPullRequest: takeAnyLock, pullRequestNumber: PULL_REQUEST_NUMBER }, world.services);
}

test("a poll does not start Claude after a fourth failed attempt, by hand, either", async () => {
    const world = await worldOutOfAttempts();
    await review(world);

    await reviewInPoll(world);

    assert.equal(world.claude.prompts.length, 4);
});

/** @returns The outcome and the fakes of a poll at a commit whose attempts are used up, and whose last failure could not be posted. */
async function pollAfterFailedPost(category: "overloaded" | "timeout", failureCount: number) {
    const world = worldWith();
    world.claude.answer = fail(category, "no answer");
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });
    await reviewRepeatedly(world, failureCount);
    world.gateway.failures.delete("postReview");
    const outcome = await reviewInPoll(world);
    return { ...world, outcome };
}

for (const [category, failureCount, description] of [["overloaded", 12, "Claude was overloaded 12 times"], ["timeout", 3, "The review failed 3 times"]] as const) {
    test(`a poll whose attempts are used up by ${category} has given up`, async () => {
        const { outcome } = await pollAfterFailedPost(category, failureCount);

        assert.deepEqual(outcome, { error: { category: "rejected", message: `${description} on this commit` }, hasGivenUp: true, kind: "failed" });
    });
}

/** @returns The fakes after a finished review with these findings, and then three failed attempts at the same commit. */
async function failAfterReview(findings: Finding[]): Promise<FakeReviewWorld> {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings, notJudged: [] }));
    await review(world);
    world.claude.answer = fail("timeout", "no answer");
    await reviewRepeatedly(world, 3);
    return world;
}

for (const [verdict, findings, event] of [["approved", [], "APPROVE"], ["requested changes", [aFinding()], "REQUEST_CHANGES"]] as const) {
    test(`a review that ${verdict} stays the newest one when a later review could not finish`, async () => {
        const world = await failAfterReview([...findings]);

        assert.deepEqual(postedEvents(world), [event]);
    });
}

test("a failed review of an approved commit does not claim that the pull request says so", async () => {
    const world = await failAfterReview([]);

    const outcome = await review(world);

    assert.ok(outcome.kind === "failed" && !outcome.hasGivenUp);
});

/** @returns The outcome and the fakes after three failed attempts, with this change during the last one. */
async function changeDuringThirdAttempt(change: (world: FakeReviewWorld) => void) {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await reviewRepeatedly(world, 2);
    useClaude(world, Object.assign(new FakeClaude(), { answer: world.claude.answer, onFirstReview: async () => change(world) }));
    const outcome = await review(world);
    return { ...world, outcome };
}

for (const [change, changes] of [
    ["is closed", { isOpen: false }],
    ["gets a new head commit", { headCommitId: NEW_HEAD_COMMIT }],
    ["gets another target branch", { baseBranch: "main" }],
] as const) {
    const failDuringChange = () => changeDuringThirdAttempt(({ gateway }) => gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest(changes)));

    test(`a pull request that ${change} during the third attempt gets no review`, async () => {
        const { gateway } = await failDuringChange();

        assert.deepEqual(gateway.postedReviews, []);
    });

    test(`a review whose pull request ${change} during the third attempt does not claim that the pull request says so`, async () => {
        const { outcome } = await failDuringChange();

        assert.ok(outcome.kind === "failed" && !outcome.hasGivenUp);
    });
}

/** @returns The fakes after three failed attempts, the last of which could not read the pull request again. */
const loseDuringThirdAttempt = () => changeDuringThirdAttempt(({ gateway }) => gateway.pullRequests.delete(PULL_REQUEST_NUMBER));

test("a pull request that cannot be read after the third failed attempt is logged", async () => {
    const { logger } = await loseDuringThirdAttempt();

    assert.equal(logger.lines.at(-1), "error paramorph-core#12: could not end the unfinished review: no such pull request");
});

test("a pull request that cannot be read after the third failed attempt gets its review from the next poll, without Claude", async () => {
    const world = await loseDuringThirdAttempt();
    const reviewCountBefore = world.gateway.postedReviews.length;
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest());

    await reviewInPoll(world);

    assert.deepEqual([reviewCountBefore, postedEvents(world), world.claude.prompts.length], [0, ["COMMENT"], 1]);
});

/** @returns The fakes after this many reviews in a row in which a bug threw. Claude answers again after them. */
async function reviewWithExceptions(reviewCount: number, isDryRun = false): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.services.claude = {
        review: async () => {
            throw new Error("a bug");
        },
    };
    for (let count = 0; count < reviewCount; count += 1) {
        await assert.rejects(review(world, isDryRun), /a bug/);
    }
    world.services.claude = world.claude;
    return world;
}

test("a review that ends in an exception counts as a failed attempt", async () => {
    const { logger } = await reviewWithExceptions(1);

    assert.equal(logger.lines.at(-1), "info paramorph-core#12: failed attempts at this commit: 1, limit 3");
});

test("a dry run that ends in an exception counts no attempt", async () => {
    const { ledger } = await reviewWithExceptions(1, true);

    assert.equal(ledger.attempts.size, 0);
});

for (const [description, exceptionCount, promptCount] of [["after two exceptions", 2, 1], ["no more after three exceptions", 3, 0]] as const) {
    test(`a poll starts Claude ${description} at one head commit`, async () => {
        const world = await reviewWithExceptions(exceptionCount);

        await reviewInPoll(world);

        assert.equal(world.claude.prompts.length, promptCount);
    });
}

test("the third exception posts a review that only comments", async () => {
    const world = await reviewWithExceptions(3);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

for (const category of ["overloaded", "plan-limit", "timeout"] as const) {
    test(`a first review that ends as ${category} has not given up`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        const outcome = await review(world);

        assert.ok(outcome.kind === "failed" && !outcome.hasGivenUp);
    });

    test(`a dry run that ends as ${category} sets no wait`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world, true);

        assert.equal(world.ledger.limitedUntil, null);
    });

    test(`a dry run that ends as ${category} logs its error`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world, true);

        assert.equal(world.logger.lines.at(-1), `error paramorph-core#12: review failed: ${category}: no answer`);
    });

    test(`a dry run that ends as ${category} counts nothing`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world, true);

        assert.equal(world.ledger.attempts.size, 0);
    });
}

test("a review that could not finish and cannot say so is logged", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    world.ledger.recordFailure = failForLockedState;
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.equal(world.logger.lines.at(-1), "error paramorph-core#12: could not end the unfinished review: GitHub is down");
});

/** @returns The fakes after a review that Claude's plan limit ended. */
async function reviewAtPlanLimit(): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");
    await review(world);
    return world;
}

test("a plan limit posts nothing", async () => {
    const { gateway } = await reviewAtPlanLimit();

    assert.deepEqual(gateway.postedReviews, []);
});

test("a plan limit counts no attempt", async () => {
    const { ledger } = await reviewAtPlanLimit();

    assert.equal(ledger.attempts.size, 0);
});

/** @returns The fakes after this many reviews in a row that Claude was too busy for. */
async function reviewUnderOverload(reviewCount: number): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.claude.answer = OVERLOAD;
    await reviewRepeatedly(world, reviewCount);
    return world;
}

test("the eleventh overload posts nothing", async () => {
    const { gateway } = await reviewUnderOverload(11);

    assert.deepEqual(gateway.postedReviews, []);
});

test("the log of a review under overload says how many overloads there were", async () => {
    const { logger } = await reviewUnderOverload(11);

    assert.equal(logger.lines.at(-1), "info paramorph-core#12: overloads at this commit: 11, limit 12");
});

test("the twelfth overload ends the review the way a third failed attempt does", async () => {
    const { gateway } = await reviewUnderOverload(12);

    assert.match(gateway.postedReviews[0]?.review.body ?? "", COULD_NOT_FINISH);
});

for (const [description, overloadCount, promptCount] of [["after eleven overloads", 11, 12], ["no more after twelve overloads", 12, 12]] as const) {
    test(`a poll starts Claude ${description} at one head commit`, async () => {
        const world = await reviewUnderOverload(overloadCount);

        await reviewInPoll(world);

        assert.equal(world.claude.prompts.length, promptCount);
    });
}

test("twelve overloads are said once on the pull request", async () => {
    const world = await reviewUnderOverload(13);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("overloads count for the head commit, also when the target branch moves", async () => {
    const world = await reviewUnderOverload(11);
    world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

test("a new head commit starts with no overloads", async () => {
    const world = await reviewUnderOverload(11);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));

    await review(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: overloads at this commit: 1, limit 12");
});

test("overloads do not add to the failed attempts", async () => {
    const world = await reviewUnderOverload(11);
    world.claude.answer = fail("timeout", "no answer");

    await review(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: failed attempts at this commit: 1, limit 3");
});

test("failed attempts do not add to the overloads", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "no answer");
    await review(world);
    await review(world);
    world.claude.answer = OVERLOAD;

    await review(world);

    assert.equal(world.logger.lines.at(-1), "info paramorph-core#12: overloads at this commit: 1, limit 12");
});

test("a finished review forgets the overloads", async () => {
    const world = worldWith();
    const { answer } = world.claude;
    world.claude.answer = OVERLOAD;
    await review(world);
    world.claude.answer = answer;

    await review(world);

    assert.equal(world.ledger.attempts.size, 0);
});

test("a review that cannot be posted keeps the overloads", async () => {
    const world = worldWith();
    const { answer } = world.claude;
    world.claude.answer = OVERLOAD;
    await review(world);
    world.claude.answer = answer;
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.equal([...world.ledger.attempts.keys()].filter(isOverloadKey).length, 1);
});

for (const [category, resumeAt] of [["overloaded", "2026-12-25T12:10:00.000Z"], ["plan-limit", "2026-12-25T12:30:00.000Z"]] as const) {
    test(`a review that ends as ${category} keeps polls from starting reviews until ${resumeAt}`, async () => {
        const world = worldWith();
        world.claude.answer = fail(category, "no answer");

        await review(world);

        assert.equal(world.ledger.limitedUntil?.toISOString(), resumeAt);
    });
}

test("an answer that fails the schema never passes", async () => {
    const world = worldWith();
    world.claude.answer = fail("invalid-output", "a finding names a file that is not in the change");

    await review(world);

    assert.deepEqual(postedEvents(world), []);
});

test("a review that cannot be posted ends as a failure", async () => {
    const world = worldWith();
    const error = { category: "unavailable", message: "POST /reviews returned 502" } as const;
    world.gateway.failures.set("postReview", error);

    const outcome = await review(world);

    assert.deepEqual(outcome, { error, hasGivenUp: false, kind: "failed" });
});

test("each finding is posted as a thread on its line, in one review", async () => {
    const world = worldWith();
    world.gateway.changedFiles.set(PULL_REQUEST_NUMBER, [aPullRequestFile()]);
    const [first, second] = [aFinding(), aFinding({ line: 5, title: "Another problem" })];
    useClaude(world, new FakeClaude({ findings: [first, second], notJudged: [] }));

    await review(world);

    const threads = world.gateway.postedReviews.map((posted) => posted.review.comments);
    assert.deepEqual(threads, [[
        { body: writeFinding(first), line: 3, path: "src/volume.ts", side: "RIGHT" },
        { body: writeFinding(second), line: 5, path: "src/volume.ts", side: "RIGHT" },
    ]]);
});

test("a finished review that cannot be posted counts as a failed attempt", async () => {
    const world = worldWith();
    world.gateway.failures.set("postReview", { category: "unavailable", message: "GitHub is down" });

    await review(world);

    assert.deepEqual([...world.ledger.attempts], [[buildAttemptKey(world.gateway.repository, aPullRequest()), 1]]);
});

/** @returns The fakes after a review with one finding, for which GitHub's file list could not be read. */
async function reviewWithoutFileList(isDryRun = false) {
    const world = worldWith();
    world.gateway.failures.set("listChangedFiles", { category: "unavailable", message: "GitHub is down" });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));
    const outcome = await review(world, isDryRun);
    return { ...world, outcome };
}

test("nothing is posted when GitHub's file list cannot be read", async () => {
    const world = await reviewWithoutFileList();

    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a review whose file list cannot be read counts as a failed attempt at its head commit", async () => {
    const world = await reviewWithoutFileList();

    assert.deepEqual([...world.ledger.attempts], [[buildAttemptKey(world.gateway.repository, aPullRequest()), 1]]);
});

test("a dry run gives its finding when GitHub's file list cannot be read", async () => {
    const { outcome } = await reviewWithoutFileList(true);

    assert.ok(outcome.kind === "decided" && outcome.report.fullText.includes(writeFinding(aFinding())));
});

test("a head that moves while the file list is read gets the only review", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));
    world.gateway.listChangedFiles = async () => {
        world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        return succeed([aPullRequestFile()]);
    };

    await review(world);

    assert.deepEqual(world.gateway.postedReviews.map((posted) => posted.review.commitId), [NEW_HEAD_COMMIT]);
});

test("nothing is posted when the comments cannot be read", async () => {
    const world = worldWith();
    const error = { category: "unavailable", message: "GitHub is down" } as const;
    world.gateway.failures.set("listComments", error);

    const outcome = await review(world);

    assert.deepEqual([outcome, world.gateway.postedReviews], [{ error, hasGivenUp: false, kind: "failed" }, []]);
});

test("nothing is posted and Claude does not start when the earlier reviews of a small change cannot be read", async () => {
    const world = worldWith();
    const error = { category: "unavailable", message: "GitHub is down" } as const;
    world.gateway.failures.set("listReviewBodies", error);

    const outcome = await review(world);

    assert.deepEqual([outcome, world.gateway.postedReviews, world.claude.prompts], [{ error, hasGivenUp: false, kind: "failed" }, [], []]);
});

test("a review without findings does not ask for the file list", async () => {
    const world = worldWith();
    let isListRead = false;
    world.gateway.listChangedFiles = async () => {
        isListRead = true;
        return succeed([]);
    };

    await review(world);

    assert.equal(isListRead, false);
});

test("a secret quoted in a finding is masked before posting", async () => {
    const world = worldWith();
    world.gateway.changedFiles.set(PULL_REQUEST_NUMBER, [aPullRequestFile()]);
    const fakeKey = `AIza${"Q".repeat(35)}`;
    useClaude(world, new FakeClaude({ findings: [aFinding({ issue: `const key = "${fakeKey}";` })], notJudged: [] }));

    await review(world);

    assert.doesNotMatch(world.gateway.postedReviews[0]?.review.comments?.[0]?.body ?? fakeKey, new RegExp(fakeKey));
});

test("a dry run posts nothing", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    const outcome = await review(world, true);

    assert.deepEqual([outcome.kind, postedEvents(world)], ["decided", []]);
});

test("a dry run reviews a closed pull request", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world, true);

    assert.equal(outcome.kind, "decided");
});

test("the job folder is removed even when Claude fails", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code could not start");

    await review(world);

    assert.equal(world.workspaces.removedCount, world.workspaces.openCount);
});

test("the job folder is fetched from the merge base, the head and the target branch's tip", async () => {
    const world = worldWith();

    await review(world);

    assert.deepEqual(world.workspaces.requests[0], {
        baseCommitId: BASE_COMMIT,
        fetchSource: { authorizationHeader: null, remoteUrl: "https://github.invalid/fake.git" },
        headCommitId: HEAD_COMMIT,
        mergeBaseCommitId: MERGE_BASE_COMMIT,
    });
});

test("a target branch with no Dev Bible waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ devBible: null });

    await review(world);

    assert.deepEqual(postedEvents(world), ["COMMENT"]);
});

/** @returns The fakes after a review whose CI result GitHub could not give. */
async function reviewWithoutPipelineState(): Promise<FakeReviewWorld> {
    const world = worldWith();
    world.gateway.failures.set("readPipelineState", { category: "unavailable", message: "GET /check-runs returned 502" });
    await review(world);
    return world;
}

test("a CI result that cannot be read never passes", async () => {
    const world = await reviewWithoutPipelineState();

    assert.deepEqual(postedEvents(world), []);
});

test("a CI result that cannot be read counts no attempt", async () => {
    const { ledger } = await reviewWithoutPipelineState();

    assert.equal(ledger.attempts.size, 0);
});

