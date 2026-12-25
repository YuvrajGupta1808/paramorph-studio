import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, toInlineCode } from "../../../utils/markdownText.ts";

test("a name is shown as code with every HTML and Markdown character escaped", () => {
    assert.equal(toInlineCode("a<b>&c`d_e*.ts"), "<code>a&lt;b&gt;&amp;c\\`d\\_e\\*\\.ts</code>");
});

test("any number of backticks stays escaped, so no code span can open", () => {
    const shown = toInlineCode(`${"`".repeat(200)}<details>`);

    assert.equal(shown, `<code>${"\\`".repeat(200)}&lt;details&gt;</code>`);
});

test("a line break in a name is shown as a plain mark", () => {
    assert.equal(toInlineCode("a\n<!--"), "<code>a\\?&lt;\\!\\-\\-</code>");
});

test("HTML in prose is escaped", () => {
    assert.equal(escapeHtml("<!-- a & b -->"), "&lt;!-- a &amp; b --&gt;");
});
