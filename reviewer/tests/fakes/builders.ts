import type { ChangedFile, ChangeSet } from "../../models/changeSet.ts";
import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { Finding } from "../../models/finding.ts";
import type { PullRequest } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";

/** Fixed commit IDs, one letter repeated, so a failing test shows which commit it means. */
export const BASE_COMMIT = "b".repeat(40);
export const HEAD_COMMIT = "a".repeat(40);
export const MERGE_BASE_COMMIT = "e".repeat(40);
export const NEW_BASE_COMMIT = "c".repeat(40);
export const NEW_HEAD_COMMIT = "d".repeat(40);

/** @returns A repo the tests own. */
export function aRepository(overrides: Partial<RepositoryIdentity> = {}): RepositoryIdentity {
    return { isFork: false, isParent: false, name: "paramorph-core", owner: "example", ...overrides };
}

/** @returns An open pull request from a branch in the same repo into develop. */
export function aPullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
    return {
        author: "ada",
        autoMergeMethod: null,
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

/** @returns One changed source file. */
export function aChangedFile(overrides: Partial<ChangedFile> = {}): ChangedFile {
    return { additions: 10, deletions: 2, isBinary: false, isSubmodule: false, path: "src/volume.ts", status: "M", ...overrides };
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

/** @returns A finding about src/volume.ts. */
export function aFinding(overrides: Partial<Finding> = {}): Finding {
    return { evidence: "return width * depth;", file: "src/volume.ts", line: 3, rule: "Every behaviour change ships with a test.", severity: "blocking", ...overrides };
}

/** @returns What one Claude review cost. */
export function aUsage(): ClaudeUsage {
    return { costUsd: 0.5, durationMilliseconds: 90_000, inputTokens: 40_000, outputTokens: 3_000, turnCount: 8 };
}
