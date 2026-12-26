import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isProtectedPath } from "../../../../services/review/protectedPaths.ts";

const APPROVAL_RULE_FILES = ["assessChange.ts", "decideReview.ts", "protectedPaths.ts", "releaseException.ts", "standardsCopy.ts"].map((name) => `reviewer/services/review/${name}`);
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");

test("the approval rules, workflows and licenses are protected, in any case", () => {
    const paths = [
        ...APPROVAL_RULE_FILES,
        ".github/actions/setup/action.yml",
        ".github/workflows",
        ".github/workflows/ci.yml",
        "packages/part/LICENCE",
        "standards/sync-to-all-repos/.github/workflows/ci.yml",
        "standards/sync-to-non-forks/.github/workflows/release.yml",
        "vendor/library/.github/actions/build/index.js",
        "COPYING",
        "LICENSE",
        "LICENSE-MIT",
        "LICENSE.md",
    ];

    const unprotected = [...paths, ...paths.map((path) => path.toLowerCase()), ...paths.map((path) => path.toUpperCase())].filter((path) => !isProtectedPath(path));

    assert.deepEqual(unprotected, []);
});

test("each approval rule file exists, so a rename cannot drop one from the list unnoticed", () => {
    assert.deepEqual(APPROVAL_RULE_FILES.filter((path) => !existsSync(join(REPOSITORY_ROOT, path))), []);
});

test("the rest of the reviewer, the scripts, the standards, agent files and ordinary files are not protected", () => {
    const paths = [
        ".claude/settings.json",
        ".github/dependabot.yml",
        ".github/workflows-guide.md",
        ".gitmodules",
        ".mcp.json",
        "docs/github/workflows/guide.md",
        "docs/scripts/guide.md",
        "reviewer/main.ts",
        "reviewer/services/claude/reviewPrompt.ts",
        "reviewer/tests/unit/services/review/decideReview.test.ts",
        "scripts/tests/run.sh",
        "src/decideReview.ts",
        "src/licensing.ts",
        "src/volume.ts",
        "standards/dev-bible.md",
        "tests/volume.test.ts",
        "AGENTS.md",
        "CLAUDE.md",
        "README.md",
    ];

    assert.deepEqual(paths.filter(isProtectedPath), []);
});
