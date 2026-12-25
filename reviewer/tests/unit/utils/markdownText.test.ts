import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, toInlineCode } from "../../../utils/markdownText.ts";

test("text becomes one code span whose fence is longer than any backtick run inside it", () => {
    assert.deepEqual([toInlineCode("a.ts"), toInlineCode("a`b"), toInlineCode("a``b"), toInlineCode("`a")], ["`a.ts`", "``a`b``", "```a``b```", "`` `a ``"]);
});

test("a line break inside a code span is shown as a plain mark", () => {
    assert.equal(toInlineCode("a\n<!--"), "`a?<!--`");
});

test("HTML in prose is escaped", () => {
    assert.equal(escapeHtml("<!-- a & b -->"), "&lt;!-- a &amp; b --&gt;");
});
