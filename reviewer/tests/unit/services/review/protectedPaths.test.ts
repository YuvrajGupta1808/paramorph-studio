import assert from "node:assert/strict";
import { test } from "node:test";
import { isProtectedPath } from "../../../../services/review/protectedPaths.ts";

test("the rules, pipeline, agent settings, license and reviewer are protected", () => {
    const paths = [
        ".claude/settings.json",
        ".github/workflows/ci.yml",
        "CLAUDE.md",
        "LICENSE",
        "LICENSE.md",
        "COPYING",
        "reviewer/main.ts",
        "scripts/tests/run.sh",
        "standards/dev-bible.md",
        "standards/scripts/tests/run.sh",
        "src/feature/CLAUDE.md",
        "src/feature/.claude/agents/review.md",
        ".GitHub/workflows/ci.yml",
        "AGENTS.md",
        "src/feature/AGENTS.md",
        "CLAUDE.local.md",
        "src/CLAUDE.local.md",
        ".mcp.json",
        "tools/.mcp.json",
        ".gitmodules",
    ];

    assert.deepEqual(paths.filter((path) => !isProtectedPath(path)), []);
});

test("ordinary source, tests and docs are not protected", () => {
    const paths = ["src/volume.ts", "tests/volume.test.ts", "docs/scripts/guide.md", "README.md", "src/licensing.ts"];

    assert.deepEqual(paths.filter(isProtectedPath), []);
});
