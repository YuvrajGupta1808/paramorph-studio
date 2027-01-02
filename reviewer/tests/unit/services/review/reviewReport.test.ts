import assert from "node:assert/strict";
import { test } from "node:test";
import type { Finding, ReviewFindings } from "../../../../models/finding.ts";
import type { PullRequestFile } from "../../../../models/pullRequest.ts";
import { decideReview } from "../../../../services/review/decideReview.ts";
import { writeFinding } from "../../../../services/review/findingText.ts";
import { placeFindings } from "../../../../services/review/placeFindings.ts";
import { buildReviewReport } from "../../../../services/review/reviewReport.ts";
import { toInlineCode } from "../../../../utils/markdownText.ts";
import { aFinding, aPullRequestFile, LARGE_MODEL, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";

const LATER_FILE = ".github/workflows/ci.yml";
const NOTHING_REPORTED: ReviewFindings = { findings: [], notJudged: [] };

/** @returns The report on a change without an exemption. No line of the change takes a thread, so the main comment lists the findings, unless a file with a patch is given. */
function reportFor(protectedPaths: string[], reported: ReviewFindings = NOTHING_REPORTED, changedFiles: PullRequestFile[] = []) {
    const decision = decideReview({ exemption: null, ...reported, protectedPaths });
    return buildReviewReport({ decision, model: LARGE_MODEL, placedFindings: placeFindings(reported.findings, changedFiles), reported });
}

/** @returns The report on findings that all get a thread, because the lines 3 to 5 of src/volume.ts are in the diff. */
function reportWithThreads(...findings: Finding[]) {
    return reportFor([], { findings, notJudged: [] }, [aPullRequestFile()]);
}

function reportWith(issue: string) {
    const findings = { findings: [aFinding({ severity: "suggestion" }), aFinding({ issue }), aFinding({ severity: "critical" })], notJudged: [{ file: "docs/logo.png", reason: "binary" }] };
    return reportFor([], findings);
}

test("a clean change is approved with the counts, no findings and who read it", () => {
    const report = reportFor([]);

    assert.equal(report.body, "## Paramorph Code Reviewer: approved\n\n🔴 Critical: 0, 🟡 Warnings: 0, 💡 Suggestions: 0\n\nNo findings.\n\nReviewed locally by Claude (claude-opus-5-6, for large or important changes).");
});

test("an approval with a suggestion does not say that there are no findings", () => {
    const report = reportWithThreads(aFinding({ severity: "suggestion" }));

    assert.equal(report.body, "## Paramorph Code Reviewer: approved\n\n🔴 Critical: 0, 🟡 Warnings: 0, 💡 Suggestions: 1\n\nReviewed locally by Claude (claude-opus-5-6, for large or important changes).");
});

test("a request for changes gives no reason beside its counts", () => {
    const report = reportWithThreads(aFinding());

    assert.equal(report.body, "## Paramorph Code Reviewer: changes requested\n\n🔴 Critical: 0, 🟡 Warnings: 1, 💡 Suggestions: 0\n\nReviewed locally by Claude (claude-opus-5-6, for large or important changes).");
});

test("a change that waits for the owner says why under its counts", () => {
    const report = reportFor([LATER_FILE]);

    assert.equal(
        report.body,
        `## Paramorph Code Reviewer: waiting for the owner\n\n🔴 Critical: 0, 🟡 Warnings: 0, 💡 Suggestions: 0\n\n- It changes protected files: ${toInlineCode(LATER_FILE)}.\n\nReviewed locally by Claude (claude-opus-5-6, for large or important changes).`,
    );
});

test("the report on an exempt change gives the reason only, because Claude read nothing", () => {
    const decision = decideReview({ exemption: "standards-copy", ...NOTHING_REPORTED, protectedPaths: [] });

    const report = buildReviewReport({ decision, model: null, placedFindings: [], reported: null });

    assert.equal(report.body, "## Paramorph Code Reviewer: approved\n\n- Every changed file is an exact copy of the standards on paramorph-studio's main.");
});

test("the counts include the findings without a line", () => {
    const findings = [aFinding(), aFinding({ line: null }), aFinding({ file: null, line: null }), aFinding({ severity: "critical" })];

    const report = reportFor([], { findings, notJudged: [] });

    assert.match(report.body, /^🔴 Critical: 1, 🟡 Warnings: 3, 💡 Suggestions: 0$/m);
});

test("the report lists critical findings, warnings, suggestions, what could not be checked and who read it, in that order", () => {
    const report = reportWith("return width * depth;");

    assert.match(report.body, /### 🔴 Critical[\s\S]*### 🟡 Warnings[\s\S]*### 💡 Suggestions[\s\S]*Could not be checked:\n[\s\S]*\n\nReviewed locally by Claude \(claude-opus-5-6, for large or important changes\)\.$/);
});

test("the full text lists the findings that have threads too", () => {
    const finding = aFinding();

    const report = reportWithThreads(finding);

    assert.ok(report.fullText.includes(`### 🟡 Warnings\n\n${toInlineCode("src/volume.ts:3")}\n\n${writeFinding(finding)}\n\n`));
});

test("the main comment is the full text when no line of the change takes a thread", () => {
    const report = reportFor([], { findings: [aFinding()], notJudged: [] });

    assert.equal(report.body, report.fullText);
});

test("a thread on the finding's own line holds only the finding", () => {
    const finding = aFinding();

    const report = reportWithThreads(finding);

    assert.deepEqual(report.comments, [{ body: writeFinding(finding), line: 3, path: "src/volume.ts", side: "RIGHT" }]);
});

for (const [kind, place, firstSentence] of [
    ["for a line outside the diff", { line: 12 }, "About line 12 of this file."],
    ["for a finding without a line", { line: null }, "About this file."],
    ["for a finding without a file", { file: null, line: null }, "About the whole change."],
    ["for a file that takes no thread", { file: "docs/logo.png", line: null }, `About ${toInlineCode("docs/logo.png")}.`],
    ["for a line of a file that takes no thread", { file: "src/before.ts", line: 3 }, `About ${toInlineCode("src/before.ts:3")}.`],
] as const) {
    test(`a thread ${kind} says first what it is about`, () => {
        const finding = aFinding(place);

        const report = reportWithThreads(finding);

        assert.equal(report.comments[0]?.body, `${firstSentence}\n\n${writeFinding(finding)}`);
    });
}

test("the worst findings get the first threads", () => {
    const findings = (["suggestion", "warning", "critical"] as const).map((severity) => aFinding({ severity }));

    const report = reportWithThreads(...findings);

    assert.deepEqual(report.comments.map(({ body }) => body), findings.toReversed().map(writeFinding));
});

test("a secret in the name of a file that takes no thread is masked in the thread", () => {
    const fakeKey = `AIza${"Q".repeat(35)}`;

    const report = reportWithThreads(aFinding({ file: `${fakeKey}.png`, line: null }));

    assert.ok(!report.comments[0]?.body.includes(fakeKey));
});

test("a severity without findings gets no heading", () => {
    const report = reportFor([], { findings: [aFinding()], notJudged: [] });

    assert.deepEqual(report.body.match(/^### .*$/gm), ["### 🟡 Warnings"]);
});

test("each finding in the full text stands under its place", () => {
    const findings = [aFinding(), aFinding({ line: null }), aFinding({ file: null, line: null })];

    const { fullText } = reportFor([], { findings, notJudged: [] });

    const warnings = fullText.slice(fullText.indexOf("### "), fullText.indexOf("Reviewed locally")).trim();
    const texts = findings.map(writeFinding);
    assert.equal(warnings, `### 🟡 Warnings\n\n${toInlineCode("src/volume.ts:3")}\n\n${texts[0]}\n\n${toInlineCode("src/volume.ts")}\n\n${texts[1]}\n\nThe change\n\n${texts[2]}`);
});

test("the report masks a private key quoted in an issue", () => {
    const report = reportWith("-----BEGIN RSA PRIVATE KEY-----\nMIIEfake\n-----END RSA PRIVATE KEY-----");

    assert.doesNotMatch(report.body, /BEGIN RSA PRIVATE KEY/);
});

test("the report is cut to GitHub's size limit", () => {
    const report = reportWith("x ".repeat(40_000));

    assert.ok(report.body.length < 65_535);
});

test("a report that is cut still ends with the model, which a later review reads", () => {
    const report = reportWith("x ".repeat(40_000));

    assert.match(report.body, /cut at GitHub's size limit\.\)\n\nReviewed locally by Claude \(claude-opus-5-6, for large or important changes\)\.$/);
});

const KEY_PEM = TEST_PRIVATE_KEY_PEM.trim();
const KEY_LINES = KEY_PEM.split("\n");
// Every line of the key's body, including the short last one: none of them may show.
const KEY_BODY_LINES = KEY_LINES.filter((line) => !line.startsWith("-----"));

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

    const report = reportFor([], findings);

    assert.doesNotMatch(report.body, /<!--|<details>|<img/);
    assert.ok(report.body.includes(toInlineCode("src/a<details>.ts:3")));
    assert.ok(report.body.includes(toInlineCode("src/later.ts:3")));
    assert.ok(report.body.includes(toInlineCode("docs/b`c.md")));
});

test("a link from brackets and emphasis in a reason come out as plain text", () => {
    const report = reportFor([], { findings: [], notJudged: [{ file: "docs/logo.png", reason: "[x](y) *z*" }] });

    assert.ok(report.body.includes(`- ${toInlineCode("docs/logo.png")}: \\[x\\](y) \\*z\\*`));
});

test("each entry that could not be checked stands on a line of its own", () => {
    const report = reportFor([], { findings: [], notJudged: [{ file: null, reason: "first" }, { file: null, reason: "second" }] });

    assert.ok(report.body.includes("Could not be checked:\n- The change: first\n- The change: second\n\n"));
});

for (const [mark, shown] of [["# x", "# x"], ["- x", "- x"], ["1. x", "1. x"], ["---", "---"], ["[x] y", "\\[x\\] y"]] as const) {
    test(`a reason without a file that starts with "${mark}" stands behind fixed words, so it stays plain text`, () => {
        const report = reportFor([], { findings: [], notJudged: [{ file: null, reason: mark }] });

        assert.ok(report.body.includes(`\n- The change: ${shown}\n`));
    });
}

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
