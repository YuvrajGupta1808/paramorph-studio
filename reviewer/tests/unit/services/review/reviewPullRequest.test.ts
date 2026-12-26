import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PipelineState } from "../../../../models/reviewDecision.ts";
import { CLOSED_TITLE, reviewPullRequest } from "../../../../services/review/reviewPullRequest.ts";
import { toInlineCode } from "../../../../utils/markdownText.ts";
import { fail } from "../../../../utils/result.ts";
import {
    aChangedFile,
    aChangeSet,
    aFinding,
    aPullRequest,
    BASE_COMMIT,
    HEAD_COMMIT,
    MERGE_BASE_COMMIT,
    NEW_BASE_COMMIT,
    NEW_HEAD_COMMIT,
} from "../../../fakes/builders.ts";
import { aReviewWorld, aStateStore, FakeClaude, type FakeReviewWorld } from "../../../fakes/fakeServices.ts";

const PULL_REQUEST_NUMBER = 12;

function worldWith(pipelineState: PipelineState = "passed"): FakeReviewWorld {
    const world = aReviewWorld();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.branchHeads.set("main", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, pipelineState);
    world.gateway.pipelineStates.set(NEW_HEAD_COMMIT, pipelineState);
    return world;
}

function review(world: FakeReviewWorld, isDryRun = false) {
    return reviewPullRequest({ isDryRun, pullRequestNumber: PULL_REQUEST_NUMBER }, world.services);
}

function useClaude(world: FakeReviewWorld, claude: FakeClaude): void {
    world.claude = claude;
    world.services.claude = claude;
}

test("the check stays in progress and nothing is reviewed while ci / passed runs", async () => {
    const world = worldWith("pending");

    const outcome = await review(world);

    assert.equal(outcome.kind, "waiting-for-ci");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.equal(world.claude.prompts.length, 0);
});

test("a failed CI requests changes and fails the check without asking Claude", async () => {
    const world = worldWith("failed");

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "REQUEST_CHANGES");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
    assert.equal(world.claude.prompts.length, 0);
});

test("a blocking finding requests changes and fails the check", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "REQUEST_CHANGES");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a blocking finding requests changes even when a protected file also changed", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: ".github/workflows/ci.yml" })] });
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a clean change is approved and passes the check", async () => {
    const world = worldWith();

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.postedReviews[0]?.review.event, "APPROVE");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("advice alone does not stop an approval", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding({ severity: "advice" })], notJudged: [] }));

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("a protected file posts a comment and waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "scripts/next-version.sh" })] });

    await review(world);

    assert.equal(world.gateway.postedReviews[0]?.review.event, "COMMENT");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a change over 3,000 lines waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 3001, deletions: 0 })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a change of exactly 3,000 lines is approved", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 3000, deletions: 0 })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
});

test("anything Claude could not judge waits for the owner", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [], notJudged: [{ file: "src/volume.ts", reason: "Needs running to judge." }] }));

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a binary file waits for the owner even when Claude says nothing about it", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 0, deletions: 0, isBinary: true, path: "docs/logo.png" })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a changed submodule pin waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 1, deletions: 1, isSubmodule: true, path: "vendor/library" })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a diff cut at the size limit waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ isDiffTruncated: true });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("an exact copy of the synced standards passes without Claude", async () => {
    const world = worldWith();
    const workflow = "name: CI\n";
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, workflow);
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", workflow);

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.equal(world.claude.prompts.length, 0);
});

test("a protected file that differs from the standards waits for the owner", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/workflows/ci.yml`, "name: CI\non: push\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/workflows/ci.yml", "name: CI\n");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("an exact copy among other changes is not counted as protected", async () => {
    const world = worldWith();
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile(), aChangedFile({ path: ".github/SECURITY.md" })] });
    world.workspaces.files.set(`${HEAD_COMMIT}:.github/SECURITY.md`, "# Security\n");
    world.gateway.standardsFiles.set("standards/sync-to-all-repos/.github/SECURITY.md", "# Security\n");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.equal(world.claude.prompts.length, 1);
});

test("a develop-to-main pull request of passed work is approved without Claude", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "standards/dev-bible.md" })] });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.equal(world.claude.prompts.length, 0);
    assert.equal(world.workspaces.openCount, 0);
});

test("a develop-to-main pull request with one unreviewed commit gets a normal review", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ baseBranch: "main", headBranch: "develop" }));
    world.gateway.commitIdsByPullRequest.set(PULL_REQUEST_NUMBER, [NEW_HEAD_COMMIT, MERGE_BASE_COMMIT]);
    world.gateway.passedCommits = new Set([NEW_HEAD_COMMIT]);
    world.workspaces.changeSet = aChangeSet({ changedFiles: [aChangedFile({ path: "standards/dev-bible.md" })] });

    await review(world);

    assert.equal(world.claude.prompts.length, 1);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a head that moves before posting starts the review again on the new head", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        }
    };

    await review(world);

    assert.equal(world.gateway.postedReviews.length, 1);
    assert.equal(world.gateway.postedReviews[0]?.review.commitId, NEW_HEAD_COMMIT);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.conclusion, "success");
});

test("a target branch that moves before posting starts the review again", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.branchHeads.set("develop", NEW_BASE_COMMIT);
        }
    };

    await review(world);

    assert.equal(world.claude.prompts.length, 2);
    assert.equal(world.gateway.postedReviews.length, 1);
    assert.match(world.gateway.latestCheckOn(HEAD_COMMIT)?.externalId ?? "", new RegExp(NEW_BASE_COMMIT));
});

test("a plan limit whose wait cannot be recorded is logged and leaves the check waiting", async () => {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");
    world.ledger.backOffUntil = async () => fail("unavailable", "the state is locked");

    await review(world);

    const check = world.gateway.latestCheckOn(HEAD_COMMIT);
    assert.deepEqual([check?.status, check?.output.title], ["in_progress", "Waiting for Claude"]);
    assert.ok(world.logger.lines.includes("error could not record the wait for Claude's plan limit: the state is locked"));
});

test("a posted review stands when its failed attempts cannot be cleared", async () => {
    const world = worldWith();
    world.ledger.clearAttempts = async () => fail("unavailable", "the state is locked");

    const outcome = await review(world);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "success");
    assert.ok(world.logger.lines.includes("error could not clear the failed attempts: the state is locked"));
});

test("a failed attempt that cannot be recorded fails the check, so the review does not repeat for ever", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code took too long");
    world.ledger.recordAttempt = async () => fail("unavailable", "the state is locked");

    const outcome = await review(world);

    const check = world.gateway.latestCheckOn(HEAD_COMMIT);
    assert.ok(outcome.kind === "failed" && outcome.hasGivenUp);
    assert.deepEqual([check?.conclusion, check?.output.title], ["failure", "The reviewer could not finish"]);
    assert.match(check?.output.summary ?? "", /^The review failed and its attempts cannot be counted \(timeout: Claude Code took too long\)/);
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.ok(world.logger.lines.includes("error could not record the failed attempt: the state is locked"));
});

test("a state file that the disk refuses fails the check of a failed review", async (t) => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "reviewer-state-test-"));
    t.after(() => rm(stateDirectory, { force: true, recursive: true }));
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code took too long");
    // A folder in place of the file, so the disk refuses to read it.
    world.services.ledger = aStateStore(stateDirectory);

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a check that cannot be opened ends the review as a failure and counts no attempt", async () => {
    const world = worldWith();
    const error = { category: "unavailable", message: "GitHub is down" } as const;
    world.gateway.failures.set("createCheck", error);

    const outcome = await review(world);

    assert.deepEqual(outcome, { error, hasGivenUp: false, kind: "failed" });
    assert.deepEqual([world.claude.prompts.length, world.ledger.attempts.size], [0, 0]);
});

test("a commit lock that cannot be used is logged as an error, and nothing is reviewed", async () => {
    const world = worldWith();
    world.services.lockCommit = async () => fail("unavailable", "its lock file cannot be used (ENOSPC)");

    const outcome = await review(world);

    assert.equal(outcome.kind, "commit-locked");
    assert.equal(world.gateway.checks.length, 0);
    assert.deepEqual(world.logger.lines, [`error #12 not reviewed: head commit ${HEAD_COMMIT} of paramorph-core is locked: its lock file cannot be used (ENOSPC)`]);
});

test("nothing is reviewed or posted while the head commit is under review through another pull request", async () => {
    const world = worldWith();
    const lock = await world.services.lockCommit(HEAD_COMMIT);
    assert.ok(lock.isOk);

    const whileLocked = await review(world);
    const checkCount = world.gateway.checks.length;
    await lock.value();
    const afterwards = await review(world);

    assert.deepEqual([whileLocked.kind, checkCount, afterwards.kind], ["commit-locked", 0, "decided"]);
    assert.match(world.logger.lines[0] ?? "", new RegExp(`^info #12 not reviewed: head commit ${HEAD_COMMIT} of paramorph-core is locked: `));
});

test("a review that moves onto a commit under review elsewhere posts nothing", async () => {
    const world = worldWith();
    await world.services.lockCommit(NEW_HEAD_COMMIT);
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ headCommitId: NEW_HEAD_COMMIT }));
        }
    };

    const outcome = await review(world);

    assert.equal(outcome.kind, "commit-locked");
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a pull request closed during its review ends it after one Claude run, with no review and a failed check", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        if (readCount === 2) {
            world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
        }
    };

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.equal(world.claude.prompts.length, 1);
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
});

test("a pull request that is already closed gets no check, no Claude run and no review", async () => {
    const world = worldWith();
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.equal(world.gateway.checks.length, 0);
    assert.equal(world.claude.prompts.length, 0);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a pull request closed while its check waits for CI gets that check failed, and no other one", async () => {
    const world = worldWith("pending");
    await review(world);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.deepEqual(world.gateway.checks.map(({ conclusion, output }) => [conclusion, output.title]), [["failure", CLOSED_TITLE]]);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a finished check stays as it is when its pull request is closed", async () => {
    const world = worldWith();
    await review(world);
    const finished = structuredClone(world.gateway.checks);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));

    const outcome = await review(world);

    assert.equal(outcome.kind, "closed");
    assert.equal(finished[0]?.conclusion, "success");
    assert.deepEqual(world.gateway.checks, finished);
});

test("a closed pull request whose check cannot be read ends as a failure and passes nothing", async () => {
    const world = worldWith("pending");
    await review(world);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
    world.gateway.failures.set("readLatestReviewerCheck", { category: "unavailable", message: "GET /check-runs returned 502" });

    const outcome = await review(world);

    assert.equal(outcome.kind, "failed");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

for (const [moment, closingRead] of [["before", 2], ["during", 3]] as const) {
    test(`a check that cannot be failed after its pull request was closed ${moment} the review ends as a failure`, async () => {
        const world = worldWith("pending");
        await review(world);
        world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
        world.gateway.onReadPullRequest = (readCount) => {
            if (readCount === closingRead) {
                world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
            }
        };
        const error = { category: "unavailable", message: "GitHub is down" } as const;
        world.gateway.failures.set("completeCheck", error);

        const outcome = await review(world);

        assert.deepEqual(outcome, { error, hasGivenUp: false, kind: "failed" });
        assert.deepEqual([world.gateway.postedReviews.length, world.ledger.attempts.size], [0, 0]);
    });
}

test("a pull request that keeps moving is never posted and its check stays in progress", async () => {
    const world = worldWith();
    world.gateway.onReadPullRequest = (readCount) => {
        world.gateway.branchHeads.set("develop", readCount % 2 === 0 ? NEW_BASE_COMMIT : BASE_COMMIT);
    };

    const outcome = await review(world);

    assert.equal(outcome.kind, "kept-changing");
    assert.equal(world.gateway.postedReviews.length, 0);
    assert.ok(world.gateway.checks.every((check) => check.status === "in_progress"));
});

test("an error keeps the check in progress and never approves", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code ended with error_during_execution");

    const outcome = await review(world);

    assert.equal(outcome.kind, "failed");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("the third failed attempt fails the check without a review", async () => {
    const world = worldWith();
    world.claude.answer = fail("timeout", "Claude Code ran past its time limit");

    await review(world);
    await review(world);
    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "failure");
    assert.equal(world.gateway.checks.length, 1);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a plan limit keeps the check in progress, waits, and counts no attempt", async () => {
    const world = worldWith();
    world.claude.answer = fail("plan-limit", "Claude Code reported a usage limit");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.notEqual(world.ledger.limitedUntil, null);
    assert.equal(world.ledger.attempts.size, 0);
});

test("an answer that fails the schema never passes", async () => {
    const world = worldWith();
    world.claude.answer = fail("invalid-output", "a finding names a file that is not in the change");

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a failed post leaves the check unpassed", async () => {
    const world = worldWith();
    world.gateway.failures.set("postReview", { category: "unavailable", message: "POST /reviews returned 502" });

    await review(world);

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

test("findings go in the review body and never in inline comments", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    await review(world);

    const posted = world.gateway.postedReviews[0]?.review;
    assert.ok((posted?.body ?? "").includes(toInlineCode("src/volume.ts:3")));
    assert.equal(posted?.comments, undefined);
});

test("a secret quoted in a finding is masked before posting", async () => {
    const world = worldWith();
    const fakeKey = `AIza${"Q".repeat(35)}`;
    useClaude(world, new FakeClaude({ findings: [aFinding({ evidence: `const key = "${fakeKey}";` })], notJudged: [] }));

    await review(world);

    assert.doesNotMatch(world.gateway.postedReviews[0]?.review.body ?? "", new RegExp(fakeKey));
    assert.doesNotMatch(world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "", new RegExp(fakeKey));
});

test("a dry run posts nothing and opens no check", async () => {
    const world = worldWith();
    useClaude(world, new FakeClaude({ findings: [aFinding()], notJudged: [] }));

    const outcome = await review(world, true);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.checks.length, 0);
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a dry run reviews a closed pull request and leaves its waiting check alone", async () => {
    const world = worldWith("pending");
    await review(world);
    world.gateway.pullRequests.set(PULL_REQUEST_NUMBER, aPullRequest({ isOpen: false }));
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");

    const outcome = await review(world, true);

    assert.equal(outcome.kind, "decided");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
});

test("the job folder is removed even when Claude fails", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "Claude Code could not start");

    await review(world);

    assert.equal(world.workspaces.removedCount, world.workspaces.openCount);
});

test("a review waiting on CI reuses its check instead of opening another", async () => {
    const world = worldWith("pending");

    await review(world);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    await review(world);

    assert.equal(world.gateway.checks.length, 1);
    assert.equal(world.gateway.checks[0]?.conclusion, "success");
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

    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.conclusion, "action_required");
});

test("a CI result that cannot be read never passes", async () => {
    const world = worldWith();
    world.gateway.failures.set("readPipelineState", { category: "unavailable", message: "GET /check-runs returned 502" });

    const outcome = await review(world);

    assert.equal(outcome.kind, "failed");
    assert.equal(world.gateway.latestCheckOn(HEAD_COMMIT)?.status, "in_progress");
    assert.equal(world.gateway.postedReviews.length, 0);
});

test("a failure message that holds HTML cannot open it on the check", async () => {
    const world = worldWith();
    world.claude.answer = fail("unavailable", "GET /repos/a/b/git/ref/heads/<details> returned 502");

    await review(world);

    const summary = world.gateway.latestCheckOn(HEAD_COMMIT)?.output.summary ?? "";
    assert.doesNotMatch(summary, /<details>/);
    assert.match(summary, /&lt;details&gt;/);
});
