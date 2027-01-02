import assert from "node:assert/strict";
import { test } from "node:test";
import type { Finding } from "../../../../models/finding.ts";
import { quoteProse, writeFinding } from "../../../../services/review/findingText.ts";
import { buildFinding } from "../../../fakes/builders.ts";

const PROSE_FIELDS = ["fix", "issue", "rule", "title"] as const;

function writeWithEachField(text: string): string[] {
    return PROSE_FIELDS.map((field) => writeFinding(buildFinding({ [field]: text } as Partial<Finding>)));
}

test("a finding is written as severity, category, title, issue, rule and fix, with a blank line between them", () => {
    const finding = buildFinding({ category: "Tests", fix: "Add a test.", issue: "Nothing checks the volume.", rule: "Every behaviour change ships with a test.", severity: "warning", title: "The new volume has no test" });

    assert.equal(
        writeFinding(finding),
        "🟡 Warning (Tests) - The new volume has no test\n\nIssue: Nothing checks the volume.\n\nRule: Every behaviour change ships with a test.\n\nFix: Add a test.",
    );
});

test("a finding that breaks no Dev Bible rule has no rule line", () => {
    const finding = buildFinding({ category: "Logic", fix: "Multiply by the height.", issue: "The height is dropped.", rule: null, severity: "critical", title: "The volume is wrong" });

    assert.equal(writeFinding(finding), "🔴 Critical (Logic) - The volume is wrong\n\nIssue: The height is dropped.\n\nFix: Multiply by the height.");
});

test("a suggestion starts with its own sign", () => {
    const text = writeFinding(buildFinding({ category: "Style", severity: "suggestion", title: "The name could be shorter" }));

    assert.match(text, /^💡 Suggestion \(Style\) - The name could be shorter\n/);
});

test("a key in the title, the issue, the rule or the fix is masked", () => {
    const fakeKey = `AIza${"Q".repeat(35)}`;

    const texts = writeWithEachField(`const estimator = "${fakeKey}";`);

    assert.ok(texts.every((text) => !text.includes(fakeKey) && text.includes("masked secret")));
});

test("a key is masked before escaping could split it", () => {
    // The underscore gets a backslash, which would end the key's pattern early.
    const fakeKey = `AIza${"Q_".repeat(17)}Q`;

    const texts = writeWithEachField(fakeKey);

    assert.ok(texts.every((text) => !text.includes("AIza")));
});

test("a line break in any field starts no heading, list, table or block quote", () => {
    const texts = writeWithEachField("first\n# heading\r\n- item\n> quote\n| cell |\n\n1. item");

    assert.ok(texts.every((text) => text.split("\n").every((line) => line === "" || /^(?:🟡|Issue: |Rule: |Fix: )/u.test(line))));
});

test("the marks in the title, the issue, the rule or the fix come out as plain text", () => {
    const texts = writeWithEachField("<b> *a* `c`");

    assert.ok(texts.every((text) => text.includes("&lt;b&gt; \\*a\\* 'c'")));
});

test("HTML, links from brackets, images, emphasis and tables come out as plain text", () => {
    assert.equal(
        quoteProse("<b>x</b> & [a](b) ![i](u) *s* _e_ ~~d~~ a|b \\"),
        "&lt;b&gt;x&lt;/b&gt; &amp; \\[a\\](b) \\!\\[i\\](u) \\*s\\* \\_e\\_ \\~\\~d\\~\\~ a\\|b \\\\",
    );
});

test("a suggestion block, which GitHub offers as a commit, comes out as plain text", () => {
    assert.equal(quoteProse("```suggestion\nreturn 1;\n```"), "'''suggestion return 1; '''");
});

test("spaces around a text are dropped", () => {
    assert.equal(quoteProse("  return 1;\n"), "return 1;");
});

test("control and hidden characters are shown as plain marks", () => {
    assert.equal(quoteProse("a\u001b[2Kb\u202ec\u200bd"), "a?\\[2Kb?c?d");
});
