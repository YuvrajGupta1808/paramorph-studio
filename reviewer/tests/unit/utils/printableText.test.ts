import assert from "node:assert/strict";
import { test } from "node:test";
import { toPrintableLine, toPrintableText } from "../../../utils/printableText.ts";

test("printed text keeps its line breaks and cleans each line", () => {
    assert.equal(toPrintableText("first\u001b[2K\nsecond\r\nthird"), "first?[2K\nsecond?\nthird");
});

test("one printed line never holds a line break", () => {
    assert.equal(toPrintableLine("first\nsecond"), "first?second");
});
