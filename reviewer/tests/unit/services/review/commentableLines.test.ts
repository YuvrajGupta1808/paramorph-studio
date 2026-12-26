import assert from "node:assert/strict";
import { test } from "node:test";
import { readCommentableLines } from "../../../../services/review/commentableLines.ts";

function linesOf(...patch: string[]): { left: number[]; right: number[] } {
    const { left, right } = readCommentableLines(patch.join("\n"));
    return { left: [...left], right: [...right] };
}

test("every line of a hunk counts from its first to its last, and none before, after or between hunks", () => {
    const lines = linesOf("@@ -10,3 +10,4 @@ function a()", " a", "-b", "+c", "+d", " e", "@@ -40,2 +41,2 @@", " f", "-g", "+h");

    assert.deepEqual(lines, { left: [11, 41], right: [10, 11, 12, 13, 41, 42] });
});

test("a hunk header without a count stands for one line", () => {
    assert.deepEqual(linesOf("@@ -7 +7 @@", "-a", "+b"), { left: [7], right: [7] });
});

test("content that starts with ++, -- or @@ is a line like any other", () => {
    const lines = linesOf("@@ -1,3 +1,3 @@", "--- old", "+++ new", " @@ -90 +90 @@", "+@@ -80 +80 @@", "-@@ -70 +70 @@");

    assert.deepEqual(lines, { left: [1, 3], right: [1, 2, 3] });
});

test("a new file has only new lines, and a deleted file only old ones", () => {
    const added = linesOf("@@ -0,0 +1,2 @@", "+a", "+b");
    const deleted = linesOf("@@ -1,2 +0,0 @@", "-a", "-b");

    assert.deepEqual([added, deleted], [{ left: [], right: [1, 2] }, { left: [1, 2], right: [] }]);
});

test("git's note about a missing last line break is no line of the file", () => {
    const lines = linesOf("@@ -1,2 +1,3 @@", " a", "-b", "\\ No newline at end of file", "+b", "+c", "\\ No newline at end of file");

    assert.deepEqual(lines, { left: [2], right: [1, 2, 3] });
});

test("an empty patch has no lines", () => {
    assert.deepEqual(linesOf(""), { left: [], right: [] });
});
