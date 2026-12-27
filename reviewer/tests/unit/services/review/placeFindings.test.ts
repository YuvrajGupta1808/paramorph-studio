import assert from "node:assert/strict";
import { test } from "node:test";
import { placeFindings } from "../../../../services/review/placeFindings.ts";
import { aFinding, aPullRequestFile } from "../../../fakes/builders.ts";

const CHANGED = aPullRequestFile({ patch: "@@ -3,2 +3,3 @@\n a\n+b\n c" });
const DELETED = aPullRequestFile({ patch: "@@ -1,2 +0,0 @@\n-a\n-b", path: "src/old.ts", status: "removed" });
const RENAMED = aPullRequestFile({ patch: "@@ -20 +20 @@\n-a\n+b", path: "src/after.ts", status: "renamed" });
const WITHOUT_PATCH = aPullRequestFile({ patch: null, path: "docs/logo.png" });

test("a finding goes on its line only from the first line of a hunk to the last", () => {
    const findings = [2, 3, 5, 6].map((line) => aFinding({ line }));

    const placed = placeFindings(findings, [CHANGED]);

    assert.deepEqual(placed, {
        inline: [{ finding: findings[1], side: "RIGHT" }, { finding: findings[2], side: "RIGHT" }],
        mainComment: [findings[0], findings[3]],
    });
});

test("a finding in a deleted file goes on the old side", () => {
    const [inside, outside] = [aFinding({ file: "src/old.ts", line: 2 }), aFinding({ file: "src/old.ts", line: 3 })];

    const placed = placeFindings([inside, outside], [DELETED]);

    assert.deepEqual(placed, { inline: [{ finding: inside, side: "LEFT" }], mainComment: [outside] });
});

test("the number of a removed line in a file that stays is no place for a comment", () => {
    const file = aPullRequestFile({ patch: "@@ -8,2 +3 @@\n-a\n-b\n+c" });

    const placed = placeFindings([aFinding({ line: 8 })], [file]);

    assert.equal(placed.inline.length, 0);
});

for (const [kind, place] of [
    ["without a line", { line: null }],
    ["without a file", { file: null, line: null }],
    ["in a file without a patch", { file: "docs/logo.png", line: 1 }],
    ["under a renamed file's old name", { file: "src/before.ts", line: 20 }],
] as const) {
    test(`a finding ${kind} goes in the main comment`, () => {
        const finding = aFinding(place);

        const placed = placeFindings([finding], [CHANGED, WITHOUT_PATCH, RENAMED]);

        assert.deepEqual(placed, { inline: [], mainComment: [finding] });
    });
}

test("a finding in a renamed file goes on its line only where the patch holds that line", () => {
    const [changed, unchanged] = [aFinding({ file: "src/after.ts", line: 20 }), aFinding({ file: "src/after.ts", line: 1 })];

    const placed = placeFindings([changed, unchanged], [RENAMED]);

    assert.deepEqual(placed, { inline: [{ finding: changed, side: "RIGHT" }], mainComment: [unchanged] });
});

test("a mixed set of findings keeps its order in both lists", () => {
    const places = [{ line: 4 }, { file: null, line: null }, { line: 90 }, { line: 3 }, { file: "src/old.ts", line: 1 }, { line: null }];
    const findings = places.map((place, index) => aFinding({ ...place, title: `${index}` }));

    const placed = placeFindings(findings, [CHANGED, DELETED]);

    const titles = [placed.inline.map(({ finding }) => finding.title), placed.mainComment.map(({ title }) => title)];
    assert.deepEqual(titles, [["0", "3", "4"], ["1", "2", "5"]]);
});
