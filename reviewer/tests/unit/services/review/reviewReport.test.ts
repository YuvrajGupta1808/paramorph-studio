import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewFindings } from "../../../../models/finding.ts";
import { decideReview } from "../../../../services/review/decideReview.ts";
import { writeFinding } from "../../../../services/review/findingText.ts";
import { placeFindings } from "../../../../services/review/placeFindings.ts";
import { buildReviewReport } from "../../../../services/review/reviewReport.ts";
import { toInlineCode } from "../../../../utils/markdownText.ts";
import { aFinding, aPullRequestFile, aUsage, BASE_COMMIT, HEAD_COMMIT, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";

function reportWith(issue: string) {
    const findings = { findings: [aFinding({ severity: "suggestion" }), aFinding({ issue }), aFinding({ severity: "critical" })], notJudged: [{ file: "docs/logo.png", reason: "binary" }] };
    const decision = decideReview({ changedLineCount: 10, exemption: null, findings: findings.findings, notJudged: findings.notJudged, pipelineState: "passed", protectedPaths: [] });
    return buildReviewReport({ baseBranch: "develop", baseCommitId: BASE_COMMIT, decision, headCommitId: HEAD_COMMIT, notJudged: findings.notJudged, placedFindings: placeFindings(findings.findings, [aPullRequestFile()]), usage: aUsage() });
}

test("the report lists critical findings, warnings, suggestions and what was not judged, in that order", () => {
    const report = reportWith("return width * depth;");

    assert.match(report.body, /### Critical[\s\S]*### Warnings[\s\S]*### Suggestions[\s\S]*### Not judged/);
    assert.equal(report.checkOutput.summary, report.body);
});

test("a severity without findings gets no heading", () => {
    const report = reportFor([], { findings: [aFinding()], notJudged: [] });

    assert.deepEqual(report.body.match(/^### .*$/gm), ["### Warnings"]);
});

test("a finding stands under its file and line, and those without a line of the diff come after them", () => {
    const findings = [aFinding({ title: "First" }), aFinding({ line: null, title: "Second" }), aFinding({ file: null, line: null, title: "Third" })];

    const report = reportFor([], { findings, notJudged: [] });

    const warnings = report.body.slice(report.body.indexOf("### Warnings"), report.body.indexOf("<sub>")).trim();
    const texts = findings.map(writeFinding);
    assert.equal(warnings, `### Warnings\n\n${toInlineCode("src/volume.ts:3")}\n\n${texts[0]}\n\nCould not be placed on a line of the diff:\n\n${toInlineCode("src/volume.ts")}\n\n${texts[1]}\n\nThe change\n\n${texts[2]}`);
});

test("a severity whose findings all have a line in the diff has no part for the others", () => {
    const report = reportFor([], { findings: [aFinding()], notJudged: [] });

    assert.doesNotMatch(report.body, /Could not be placed/);
});

test("the report masks a private key quoted in an issue", () => {
    const report = reportWith("-----BEGIN RSA PRIVATE KEY-----\nMIIEfake\n-----END RSA PRIVATE KEY-----");

    assert.doesNotMatch(report.body, /BEGIN RSA PRIVATE KEY/);
});

test("the report is cut to GitHub's size limit", () => {
    const report = reportWith("x ".repeat(40_000));

    assert.ok(report.body.length < 65_535);
});

function reportFor(protectedPaths: string[], findings: ReviewFindings = { findings: [], notJudged: [] }, baseBranch = "develop") {
    const decision = decideReview({ changedLineCount: 10, exemption: null, findings: findings.findings, notJudged: findings.notJudged, pipelineState: "passed", protectedPaths });
    return buildReviewReport({ baseBranch, baseCommitId: BASE_COMMIT, decision, headCommitId: HEAD_COMMIT, notJudged: findings.notJudged, placedFindings: placeFindings(findings.findings, [aPullRequestFile()]), usage: null });
}

const KEY_PEM = TEST_PRIVATE_KEY_PEM.trim();
const KEY_LINES = KEY_PEM.split("\n");
// Every line of the key's body, including the short last one: none of them may show.
const KEY_BODY_LINES = KEY_LINES.filter((line) => !line.startsWith("-----"));
const LATER_FILE = ".github/workflows/ci.yml";

function findingAt(file: string, issue: string) {
    return aFinding({ file, issue });
}

function reportKeyParts(keyParts: string[]) {
    const keyFindings = keyParts.map((keyPart, index) => findingAt(`src/key${index}.ts`, keyPart));
    return reportFor([], { findings: [...keyFindings, findingAt("src/later.ts", "later issue")], notJudged: [] });
}

function assertNoKeyShows(body: string): void {
    for (const line of KEY_BODY_LINES) {
        assert.ok(!body.includes(line), `a line of the key shows: ${line}`);
    }
}

test("a protected file name that holds HTML is shown as code, so it cannot hide the names after it", () => {
    const report = reportFor([".github/workflows/a<details>.yml", LATER_FILE]);

    assert.ok(report.body.includes(`${toInlineCode(".github/workflows/a<details>.yml")}, ${toInlineCode(LATER_FILE)}`));
    assert.doesNotMatch(report.body, /<details>/);
});

test("a name with backticks, even 80 in a row, or a line break cannot hide the names after it", () => {
    const names = [".github/workflows/a`b.yml", `.github/workflows/${"`".repeat(80)}<details>.yml`, ".github/workflows/c\n<!--.yml", LATER_FILE];

    const report = reportFor(names);

    assert.ok(report.body.includes(names.map(toInlineCode).join(", ")));
    assert.doesNotMatch(report.body, /(?<!\\)`|<details>|<!--/);
});

test("finding names, texts and reasons cannot open HTML in the report", () => {
    const findings = {
        findings: [aFinding({ file: "src/a<details>.ts", fix: "<img src=x>", issue: "<!-- the rest is hidden", rule: "<details>", title: "<details><summary>x</summary>" }), findingAt("src/later.ts", "later issue")],
        notJudged: [{ file: "docs/b`c.md", reason: "<img src=x>" }],
    };

    const report = reportFor([], findings, "<details>");

    assert.doesNotMatch(report.body, /<!--|<details>|<img/);
    assert.ok(report.body.includes(toInlineCode("src/a<details>.ts:3")));
    assert.ok(report.body.includes(toInlineCode("src/later.ts:3")));
    assert.ok(report.body.includes(toInlineCode("docs/b`c.md")));
});

test("a link from brackets and emphasis in a reason come out as plain text", () => {
    const report = reportFor([], { findings: [], notJudged: [{ file: "docs/logo.png", reason: "[x](y) *z*" }] });

    assert.ok(report.body.includes(`- ${toInlineCode("docs/logo.png")}: \\[x\\](y) \\*z\\*`));
});

test("each entry that was not judged stands on a line of its own", () => {
    const report = reportFor([], { findings: [], notJudged: [{ file: null, reason: "first" }, { file: null, reason: "second" }] });

    assert.ok(report.body.includes("### Not judged\n\n- The change: first\n- The change: second\n\n"));
});

test("a reason without a file stands behind fixed words, so it cannot open a heading", () => {
    const report = reportFor([], { findings: [], notJudged: [{ file: null, reason: "# Title" }] });

    assert.match(report.body, /^- The change: # Title$/m);
});

test("a private key header in a file name masks only that name, never the names after it", () => {
    const report = reportFor([".github/workflows/a-----BEGIN PRIVATE KEY-----", LATER_FILE, ".github/workflows/z-----END PRIVATE KEY-----"]);

    assert.ok(report.body.includes(toInlineCode(LATER_FILE)));
    assert.doesNotMatch(report.body, /BEGIN PRIVATE KEY|END PRIVATE KEY/);
});

test("a key header with no end line masks the key and leaves the findings after it", () => {
    const report = reportKeyParts([KEY_LINES.slice(0, 4).join("\n")]);

    assertNoKeyShows(report.body);
    assert.match(report.body, /later issue/);
});

test("a whole key quoted in a finding is masked, and the findings after it still show", () => {
    const report = reportKeyParts([KEY_PEM]);

    assertNoKeyShows(report.body);
    assert.match(report.body, /later issue/);
});

test("a key split over several findings shows no part of itself", () => {
    const third = Math.ceil(KEY_LINES.length / 3);
    const parts = [KEY_LINES.slice(0, third), KEY_LINES.slice(third, 2 * third), KEY_LINES.slice(2 * third)].map((lines) => lines.join("\n"));

    const report = reportKeyParts(parts);

    assertNoKeyShows(report.body);
    assert.match(report.body, /later issue/);
});

test("a long real file name shows in the report, as a finding's file and as a protected file", () => {
    const path = "packages/parametric/src/sketch/commands/sketchToggleConstruction.ts";
    // A suggestion, so the decision still lists the protected files.
    const findings = { findings: [{ ...findingAt(path, "issue"), severity: "suggestion" as const }], notJudged: [] };

    const report = reportFor([`.github/workflows/${path}`], findings);

    assert.ok(report.body.includes(toInlineCode(`${path}:3`)));
    assert.ok(report.body.includes(toInlineCode(`.github/workflows/${path}`)));
});
