import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isProtectedPath } from "../../../../services/review/protectedPaths.ts";

const NAMED_FILES = [
    ...["acceptPullRequest.ts", "assessChange.ts", "decideReview.ts", "protectedPaths.ts", "releaseException.ts", "standardsCopy.ts"].map((name) => `reviewer/services/review/${name}`),
    "standards/scripts/check-pr-policy.sh",
    "standards/scripts/merge-approved.sh",
    "standards/scripts/next-version.sh",
];
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");

test("the approval rules, the scripts of the workflows, workflows and licenses are protected, in any case", () => {
    const paths = [
        ...NAMED_FILES,
        ...NAMED_FILES.map((path) => `standards/sync-to-all-repos/${path}`),
        ...NAMED_FILES.map((path) => `standards/sync-to-non-forks/${path}`),
        ".github/actions/setup/action.yml",
        ".github/workflows",
        ".github/workflows/ci.yml",
        "COPYING",
        "LICENSE",
        "LICENSE-MIT",
        "LICENSE.md",
        "packages/part/LICENCE",
        "scripts/check-pr-policy.sh",
        "scripts/next-version.sh",
        "standards/sync-to-all-repos/.github/workflows/ci.yml",
        "standards/sync-to-non-forks/.github/workflows/release.yml",
        "vendor/library/.github/actions/build/index.js",
    ];

    const unprotected = [...paths, ...paths.map((path) => path.toLowerCase()), ...paths.map((path) => path.toUpperCase())].filter((path) => !isProtectedPath(path));

    assert.deepEqual(unprotected, []);
});

test("each named file exists, so a rename cannot drop one from the list unnoticed", () => {
    assert.deepEqual(NAMED_FILES.filter((path) => !existsSync(join(REPOSITORY_ROOT, path))), []);
});

test("the rest of the reviewer, the other scripts, the standards, agent files and ordinary files are not protected", () => {
    const paths = [
        ".claude/settings.json",
        ".github/dependabot.yml",
        ".github/workflows-guide.md",
        ".gitmodules",
        ".mcp.json",
        "AGENTS.md",
        "CLAUDE.md",
        "README.md",
        "docs/github/workflows/guide.md",
        "docs/scripts/guide.md",
        "reviewer/main.ts",
        "reviewer/services/claude/reviewPrompt.ts",
        "reviewer/services/github/githubReviewGateway.ts",
        "reviewer/services/review/pollRepositories.ts",
        "reviewer/tests/unit/services/review/decideReview.test.ts",
        "src/decideReview.ts",
        "src/licensing.ts",
        "src/volume.ts",
        "standards/dev-bible.md",
        "standards/scripts/sync-standards.sh",
        "standards/scripts/tests/run.sh",
        "tests/volume.test.ts",
        "tools/scripts/next-version.sh",
    ];

    assert.deepEqual(paths.filter(isProtectedPath), []);
});
