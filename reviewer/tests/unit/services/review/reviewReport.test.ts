import assert from "node:assert/strict";
import { test } from "node:test";
import { decideReview } from "../../../../services/review/decideReview.ts";
import { buildReviewReport } from "../../../../services/review/reviewReport.ts";
import { aFinding, aUsage, BASE_COMMIT, HEAD_COMMIT } from "../../../fakes/builders.ts";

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

// Inside a code span HTML is shown as text, so only the rest of the report must hold none.
function outsideCodeSpans(body: string): string {
    return body.replace(/(`+)[^`].*?\1/g, "");
}

test("a protected file name that holds HTML is shown as code, so it cannot hide the names after it", () => {
    const report = reportFor([".github/a<details>", ".github/workflows/ci.yml"]);

    assert.match(report.body, /`\.github\/a<details>`, `\.github\/workflows\/ci\.yml`/);
});

test("a protected file name that holds a backtick or a line break stays in its own code span", () => {
    const report = reportFor(["scripts/a`b.sh", "scripts/c\n<!--.sh"]);

    assert.match(report.body, /``scripts\/a`b\.sh``, `scripts\/c\?<!--\.sh`/);
    assert.doesNotMatch(report.body, /\n<!--/);
});

test("finding names, rules, evidence and reasons cannot open HTML in the report", () => {
    const findings = {
        findings: [aFinding({ evidence: "<!-- the rest is hidden", file: "src/a<details>.ts", rule: "<details><summary>x</summary>" })],
        notJudged: [{ file: "docs/b`c.md", reason: "<img src=x>" }],
    };

    const report = reportFor([], findings, "<details>");

    assert.doesNotMatch(outsideCodeSpans(report.body), /<!--|<details>|<img/);
    assert.match(report.body, /`src\/a<details>\.ts:3`/);
    assert.match(report.body, /``docs\/b`c\.md``/);
});
