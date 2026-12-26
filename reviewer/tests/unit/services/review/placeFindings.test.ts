import assert from "node:assert/strict";
import { test } from "node:test";
import { placeFindings } from "../../../../services/review/placeFindings.ts";
import { aFinding, aPullRequestFile } from "../../../fakes/builders.ts";

const CHANGED = aPullRequestFile({ path: "src/volume.ts", patch: "@@ -3,2 +3,3 @@\n a\n+b\n c" });
const DELETED = aPullRequestFile({ path: "src/old.ts", patch: "@@ -1,2 +0,0 @@\n-a\n-b", status: "removed" });

test("a finding on the first or the last line of a hunk goes on that line, and one past either end does not", () => {
    const findings = [2, 3, 5, 6].map((line) => aFinding({ line }));

    const placed = placeFindings(findings, [CHANGED]);

    assert.deepEqual(placed.inline, [{ finding: findings[1], side: "RIGHT" }, { finding: findings[2], side: "RIGHT" }]);
    assert.deepEqual(placed.mainComment, [findings[0], findings[3]]);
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

test("a finding without a line or a file, in a file without a patch, or under a renamed file's old name goes in the main comment", () => {
    const findings = [
        aFinding({ line: null }),
        aFinding({ file: null, line: null }),
        aFinding({ file: "docs/logo.png", line: 1 }),
        aFinding({ file: "src/before.ts", line: 1 }),
    ];
    const renamed = aPullRequestFile({ path: "src/after.ts", patch: "@@ -1 +1 @@\n-a\n+b", status: "renamed" });

    const placed = placeFindings(findings, [CHANGED, aPullRequestFile({ patch: null, path: "docs/logo.png" }), renamed]);

    assert.deepEqual(placed, { inline: [], mainComment: findings });
});

test("a finding in a renamed file goes on a line that its patch holds, never on an unchanged line far from it", () => {
    const renamed = aPullRequestFile({ path: "src/after.ts", patch: "@@ -20 +20 @@\n-a\n+b", status: "renamed" });
    const [changed, unchanged] = [aFinding({ file: "src/after.ts", line: 20 }), aFinding({ file: "src/after.ts", line: 1 })];

    const placed = placeFindings([changed, unchanged], [renamed]);

    assert.deepEqual(placed, { inline: [{ finding: changed, side: "RIGHT" }], mainComment: [unchanged] });
});

test("no finding is lost, doubled or changed, and each list keeps the order", () => {
    const places = [{ line: 4 }, { file: null, line: null }, { line: 90 }, { line: 3 }, { file: "src/old.ts", line: 1 }, { line: null }];
    const findings = places.map((place, index) => aFinding({ ...place, title: `Finding ${index}` }));

    const placed = placeFindings(findings, [CHANGED, DELETED]);

    assert.deepEqual(placed.inline.map(({ finding }) => finding), [findings[0], findings[3], findings[4]]);
    assert.deepEqual(placed.mainComment, [findings[1], findings[2], findings[5]]);
});
