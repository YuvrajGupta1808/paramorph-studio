import assert from "node:assert/strict";
import { test } from "node:test";
import { decideReview } from "../../../../services/review/decideReview.ts";
import { buildReviewReport } from "../../../../services/review/reviewReport.ts";
import { toInlineCode } from "../../../../utils/markdownText.ts";
import { aFinding, aUsage, BASE_COMMIT, HEAD_COMMIT, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";

function reportWith(evidence: string) {
    const findings = { findings: [aFinding({ evidence }), aFinding({ severity: "advice" })], notJudged: [{ file: "docs/logo.png", reason: "binary" }] };
    const decision = decideReview({ changedLineCount: 10, exemption: null, findings: findings.findings, notJudged: findings.notJudged, pipelineState: "passed", protectedPaths: [] });
    return buildReviewReport({ baseBranch: "develop", baseCommitId: BASE_COMMIT, decision, findings, headCommitId: HEAD_COMMIT, usage: aUsage() });
}

test("the report lists blocking findings, advice and what was not judged", () => {
    const report = reportWith("return width * depth;");

    assert.match(report.body, /### Blocking[\s\S]*### Advice[\s\S]*### Not judged/);
    assert.equal(report.checkOutput.summary, report.body);
});

test("the report says how long Claude took, in seconds, turns and tokens", () => {
    const report = reportWith("return width * depth;");

    assert.match(report.body, / Review took 90 s, 8 turns and 43000 tokens\./);
});

test("the report masks a private key quoted as evidence", () => {
    const report = reportWith("-----BEGIN RSA PRIVATE KEY-----\nMIIEfake\n-----END RSA PRIVATE KEY-----");

    assert.doesNotMatch(report.body, /BEGIN RSA PRIVATE KEY/);
});

test("the report is cut to GitHub's size limit", () => {
    const report = reportWith("x ".repeat(40_000));

    assert.ok(report.body.length < 65_535);
});

function reportFor(protectedPaths: string[], findings: Parameters<typeof buildReviewReport>[0]["findings"] = null, baseBranch = "develop") {
    const decision = decideReview({ changedLineCount: 10, exemption: null, findings: findings?.findings ?? [], notJudged: findings?.notJudged ?? [], pipelineState: "passed", protectedPaths });
    return buildReviewReport({ baseBranch, baseCommitId: BASE_COMMIT, decision, findings, headCommitId: HEAD_COMMIT, usage: null });
}

const KEY_PEM = TEST_PRIVATE_KEY_PEM.trim();
const KEY_LINES = KEY_PEM.split("\n");
// Every line of the key's body, including the short last one: none of them may show.
const KEY_BODY_LINES = KEY_LINES.filter((line) => !line.startsWith("-----"));
const LATER_FILE = ".github/workflows/ci.yml";

function findingAt(file: string, evidence: string, rule = "No key ever enters git.") {
    return aFinding({ evidence, file, rule });
}

function assertNoKeyShows(body: string): void {
    for (const line of KEY_BODY_LINES) {
        assert.ok(!body.includes(line), `a line of the key shows: ${line}`);
    }
}

test("a protected file name that holds HTML is shown as code, so it cannot hide the names after it", () => {
    const report = reportFor([".github/a<details>", LATER_FILE]);

    assert.ok(report.body.includes(`${toInlineCode(".github/a<details>")}, ${toInlineCode(LATER_FILE)}`));
    assert.doesNotMatch(report.body, /<details>/);
});

test("a name with backticks, even 80 in a row, or a line break cannot hide the names after it", () => {
    const names = ["scripts/a`b.sh", `scripts/${"`".repeat(80)}<details>.sh`, "scripts/c\n<!--.sh", LATER_FILE];

    const report = reportFor(names);

    assert.ok(report.body.includes(names.map(toInlineCode).join(", ")));
    assert.doesNotMatch(report.body, /(?<!\\)`|<details>|<!--/);
});

test("finding names, rules, evidence and reasons cannot open HTML in the report", () => {
    const findings = {
        findings: [aFinding({ evidence: "<!-- the rest is hidden", file: "src/a<details>.ts", rule: "<details><summary>x</summary>" }), findingAt("src/later.ts", "later evidence")],
        notJudged: [{ file: "docs/b`c.md", reason: "<img src=x>" }],
    };

    const report = reportFor([], findings, "<details>");

    assert.doesNotMatch(report.body, /<!--|<details>|<img/);
    assert.ok(report.body.includes(toInlineCode("src/a<details>.ts:3")));
    assert.ok(report.body.includes(toInlineCode("src/later.ts:3")));
    assert.ok(report.body.includes(toInlineCode("docs/b`c.md")));
});

test("a private key header in a file name masks only that name, never the names after it", () => {
    const report = reportFor([".github/a-----BEGIN PRIVATE KEY-----", LATER_FILE, ".github/z-----END PRIVATE KEY-----"]);

    assert.ok(report.body.includes(toInlineCode(LATER_FILE)));
    assert.doesNotMatch(report.body, /BEGIN PRIVATE KEY|END PRIVATE KEY/);
});

test("a key header with no end line masks the key and leaves the findings after it", () => {
    const findings = { findings: [findingAt("src/key.ts", KEY_LINES.slice(0, 4).join("\n")), findingAt("src/later.ts", "later evidence")], notJudged: [] };

    const report = reportFor([], findings);

    assertNoKeyShows(report.body);
    assert.match(report.body, /later evidence/);
});

test("a whole key quoted in a finding is masked, and the findings after it still show", () => {
    const findings = { findings: [findingAt("src/key.ts", KEY_PEM), findingAt("src/later.ts", "later evidence")], notJudged: [] };

    const report = reportFor([], findings);

    assertNoKeyShows(report.body);
    assert.match(report.body, /later evidence/);
});

test("a key split over several findings shows no part of itself", () => {
    const third = Math.ceil(KEY_LINES.length / 3);
    const parts = [KEY_LINES.slice(0, third), KEY_LINES.slice(third, 2 * third), KEY_LINES.slice(2 * third)].map((lines) => lines.join("\n"));
    const findings = { findings: [...parts.map((part, index) => findingAt(`src/key${index}.ts`, part)), findingAt("src/later.ts", "later evidence")], notJudged: [] };

    const report = reportFor([], findings);

    assertNoKeyShows(report.body);
    assert.match(report.body, /later evidence/);
});

test("a long real file name shows in the report, as a finding's file and as a protected file", () => {
    const path = "packages/parametric/src/sketch/commands/sketchToggleConstruction.ts";
    // Advice, so the decision still lists the protected files.
    const findings = { findings: [{ ...findingAt(path, "evidence"), severity: "advice" as const }], notJudged: [] };

    const report = reportFor([`.github/${path}`], findings);

    assert.ok(report.body.includes(toInlineCode(`${path}:3`)));
    assert.ok(report.body.includes(toInlineCode(`.github/${path}`)));
});
