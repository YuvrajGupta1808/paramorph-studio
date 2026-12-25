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
