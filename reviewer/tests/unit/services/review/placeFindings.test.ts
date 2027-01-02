import assert from "node:assert/strict";
import { test } from "node:test";
import { placeFindings } from "../../../../services/review/placeFindings.ts";
import { buildFinding, buildPullRequestFile } from "../../../fakes/builders.ts";

const DELETED = buildPullRequestFile({ patch: "@@ -1,2 +0,0 @@\n-a\n-b", path: "src/old.ts", status: "removed" });
const RENAMED = buildPullRequestFile({ patch: "@@ -20 +20 @@\n-a\n+b", path: "src/after.ts", status: "renamed" });
const TWO_HUNKS = buildPullRequestFile({ patch: "@@ -3,2 +3,3 @@\n a\n+b\n c\n@@ -8 +9 @@\n-d\n+e" });
const WITHOUT_PATCH = buildPullRequestFile({ patch: null, path: "docs/logo.png" });

const CHANGED_FILES = [WITHOUT_PATCH, RENAMED, TWO_HUNKS, DELETED];

for (const [kind, line, expectedLine] of [
    ["on the first line of a hunk stays there", 3, 3],
    ["on the last line of a hunk stays there", 5, 5],
    ["above the first hunk goes to that hunk's first line", 1, 3],
    ["just past a hunk goes to that hunk's last line", 6, 5],
    ["as near to one hunk as to the next goes to the upper one", 7, 5],
    ["below the last hunk goes to that hunk's last line", 90, 9],
    ["on no line goes to the first line of its file that takes a comment", null, 3],
] as const) {
    test(`a finding ${kind}`, () => {
        const [placed] = placeFindings([buildFinding({ line })], CHANGED_FILES);

        assert.deepEqual(placed?.place, { line: expectedLine, path: "src/volume.ts", side: "RIGHT" });
    });
}

test("a finding in a deleted file goes on the old side", () => {
    const [placed] = placeFindings([buildFinding({ file: "src/old.ts", line: 2 })], CHANGED_FILES);

    assert.deepEqual(placed?.place, { line: 2, path: "src/old.ts", side: "LEFT" });
});

test("the number of a removed line in a file that stays is no place for a comment", () => {
    const file = buildPullRequestFile({ patch: "@@ -8,2 +3 @@\n-a\n-b\n+c" });

    const [placed] = placeFindings([buildFinding({ line: 8 })], [file]);

    assert.deepEqual(placed?.place, { line: 3, path: "src/volume.ts", side: "RIGHT" });
});

for (const [kind, finding] of [
    ["without a file", { file: null, line: null }],
    ["in a file without a patch", { file: "docs/logo.png", line: 1 }],
    ["under a renamed file's old name", { file: "src/before.ts", line: 1 }],
] as const) {
    test(`a finding ${kind} goes to the first line of the change that takes a comment`, () => {
        const [placed] = placeFindings([buildFinding(finding)], CHANGED_FILES);

        assert.deepEqual(placed?.place, { line: 20, path: "src/after.ts", side: "RIGHT" });
    });
}

test("no finding gets a place when no line of the change takes a comment", () => {
    const placed = placeFindings([buildFinding()], [WITHOUT_PATCH]);

    assert.deepEqual(placed, []);
});

test("every finding gets a place, in the order the findings came in", () => {
    const places = [{ line: 4 }, { file: null, line: null }, { line: 90 }, { line: 4 }, { file: "src/old.ts", line: 1 }];
    const findings = places.map((place) => buildFinding(place));

    const placed = placeFindings(findings, CHANGED_FILES);

    assert.deepEqual(placed.map(({ finding }) => finding), findings);
});
