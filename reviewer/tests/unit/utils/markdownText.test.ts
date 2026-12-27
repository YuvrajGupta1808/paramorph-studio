import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, escapeMarkdown, toInlineCode } from "../../../utils/markdownText.ts";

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

for (const [kind, address, escaped] of [
    ["an underscore", "https://example.com/pull_request.md", "https\\://example.com/pull\\_request.md"],
    ["a star", "http://example.com/a*b", "http\\://example.com/a\\*b"],
    ["www and no scheme", "www.example.com/a_b", "www\\.example.com/a\\_b"],
] as const) {
    test(`a web address with ${kind} is escaped where GitHub would start its link, so its other marks show as they are`, () => {
        assert.equal(escapeMarkdown(`See ${address}.`), `See ${escaped}.`);
    });
}

test("prose keeps its plain punctuation and has its HTML and inline Markdown marks escaped", () => {
    assert.equal(escapeMarkdown("Is a_b (1.5 - 2) < c? *Yes*, it's: [x]!"), "Is a\\_b (1.5 - 2) &lt; c? \\*Yes\\*, it's: \\[x\\]\\!");
});

test("HTML in prose is escaped", () => {
    assert.equal(escapeHtml("<!-- a & b -->"), "&lt;!-- a &amp; b --&gt;");
});
