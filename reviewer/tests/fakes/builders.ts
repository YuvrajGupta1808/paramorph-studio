import { generateKeyPairSync } from "node:crypto";
import type { ChangedFile, ChangeSet } from "../../models/changeSet.ts";
import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { Finding } from "../../models/finding.ts";
import { STANDARDS_REPOSITORY } from "../../models/paramorphRepositories.ts";
import type { PullRequest, PullRequestFile } from "../../models/pullRequest.ts";
import { formatFullName, type RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import { REVIEW_MODEL_SETTINGS, type ReviewModel } from "../../models/reviewModels.ts";
import type { ReviewThread } from "../../models/reviewThread.ts";
import type { ProcessOutcome } from "../../utils/runProcess.ts";

/** Fixed commit IDs, one letter repeated, so a failing test shows which commit it means. */
export const BASE_COMMIT = "b".repeat(40);
export const HEAD_COMMIT = "a".repeat(40);
export const MERGE_BASE_COMMIT = "e".repeat(40);
export const NEW_BASE_COMMIT = "c".repeat(40);
export const NEW_HEAD_COMMIT = "d".repeat(40);

/** A state in which nothing holds a poll back. */
export const IDLE_STATE: ReviewerState = { attempts: {}, isPaused: false, lastPollFinishedAt: null, lastPollSummary: null, limitedUntil: null };

/** The two models that a review can run on, as the settings name them. */
export const LARGE_MODEL: ReviewModel = { id: REVIEW_MODEL_SETTINGS.largeChangeModel, isForSmallChanges: false };
export const SMALL_MODEL: ReviewModel = { id: REVIEW_MODEL_SETTINGS.smallChangeModel, isForSmallChanges: true };

/** A private key made fresh for each test run, so no key is ever committed. */
export const TEST_PRIVATE_KEY_PEM = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();

/** @returns How a process ended: exit code 0 and no output, unless overridden. */
export function aProcessOutcome(overrides: Partial<ProcessOutcome> = {}): ProcessOutcome {
    return { exitCode: 0, isOutputTruncated: false, isTimedOut: false, spawnError: null, standardError: "", standardOutput: "", ...overrides };
}

/** @returns A repo the tests own. */
export function aRepository(overrides: Partial<RepositoryIdentity> = {}): RepositoryIdentity {
    return { isFork: false, isParent: false, name: "paramorph-core", owner: "example", ...overrides };
}

/** @returns An open pull request from a branch in the same repo into develop. */
export function aPullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
    return {
        author: "ada",
        baseBranch: "develop",
        baseRepository: "example/paramorph-core",
        body: "Adds the volume check.",
        headBranch: "fix/volume",
        headCommitId: HEAD_COMMIT,
        headRepository: "example/paramorph-core",
        isDraft: false,
        isOpen: true,
        number: 12,
        title: "fix: check the volume",
        url: "https://github.invalid/example/paramorph-core/pull/12",
        ...overrides,
    };
}

/** @returns An open pull request from a branch in paramorph-studio into develop, a repo that a real command knows. */
export function aStudioPullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
    const repositoryName = formatFullName(STANDARDS_REPOSITORY);
    return aPullRequest({ baseRepository: repositoryName, headRepository: repositoryName, ...overrides });
}

/** @returns One changed source file. */
export function aChangedFile(overrides: Partial<ChangedFile> = {}): ChangedFile {
    return { additions: 10, deletions: 2, isBinary: false, isSubmodule: false, path: "src/volume.ts", status: "M", ...overrides };
}

/** @returns One changed file as GitHub lists it, with the lines 3 to 5 in its patch. */
export function aPullRequestFile(overrides: Partial<PullRequestFile> = {}): PullRequestFile {
    return { additions: 1, deletions: 0, patch: "@@ -3,2 +3,3 @@\n a\n+b\n c", path: "src/volume.ts", status: "modified", ...overrides };
}

/** @returns A small change with a Dev Bible on the target branch. */
export function aChangeSet(overrides: Partial<ChangeSet> = {}): ChangeSet {
    const changedFiles = overrides.changedFiles ?? [aChangedFile()];
    return {
        changedFiles,
        changedLineCount: changedFiles.reduce((total, file) => total + file.additions + file.deletions, 0),
        devBible: "# Paramorph Dev Bible\n",
        diff: "diff --git a/src/volume.ts b/src/volume.ts\n",
        isDiffTruncated: false,
        license: null,
        ...overrides,
    };
}

/** @returns The error that Node throws when the disk refuses a call, for example with ENOSPC. */
export function aDiskError(code: string): Error {
    return Object.assign(new Error(code), { code, syscall: "mkdir" });
}

/** @returns A warning about src/volume.ts. */
export function aFinding(overrides: Partial<Finding> = {}): Finding {
    return {
        category: "Tests",
        file: "src/volume.ts",
        fix: "Add a test for the volume.",
        issue: "Nothing checks return width * depth;",
        line: 3,
        rule: "Every behaviour change ships with a test.",
        severity: "warning",
        title: "The new volume has no test",
        ...overrides,
    };
}

/** @returns An open thread with one comment. */
export function aReviewThread(overrides: Partial<ReviewThread> = {}): ReviewThread {
    return { comments: [{ author: "ada", body: "Why a new function?" }], isResolved: false, ...overrides };
}

/** @returns What one Claude review cost. */
export function aUsage(): ClaudeUsage {
    return { costUsd: 0.5, durationMilliseconds: 90_000, inputTokens: 40_000, model: SMALL_MODEL, outputTokens: 3_000, turnCount: 8 };
}
