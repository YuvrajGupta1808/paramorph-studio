import assert from "node:assert/strict";
import { test } from "node:test";
import { type DecisionInput, decideReview } from "../../../../services/review/decideReview.ts";
import { aFinding } from "../../../fakes/builders.ts";

function inputWith(overrides: Partial<DecisionInput> = {}): DecisionInput {
    return { changedLineCount: 10, exemption: null, findings: [], notJudged: [], pipelineState: "passed", protectedPaths: [], ...overrides };
}

test("a failed CI requests changes before anything else is weighed", () => {
    const decision = decideReview(inputWith({ exemption: "standards-copy", pipelineState: "failed" }));

    assert.deepEqual([decision.reviewEvent, decision.checkConclusion], ["REQUEST_CHANGES", "failure"]);
});

test("a warning requests changes before a protected file is weighed", () => {
    const decision = decideReview(inputWith({ findings: [aFinding()], protectedPaths: ["LICENSE"] }));

    assert.deepEqual([decision.reviewEvent, decision.checkConclusion], ["REQUEST_CHANGES", "failure"]);
});

test("an exemption passes a change that would otherwise wait", () => {
    const decision = decideReview(inputWith({ changedLineCount: 9000, exemption: "release-of-passed-work", protectedPaths: ["standards/scripts/next-version.sh"] }));

    assert.deepEqual([decision.reviewEvent, decision.checkConclusion], ["APPROVE", "success"]);
});

test("a protected file, a large change and an unjudged part each wait for the owner", () => {
    const inputs = [inputWith({ protectedPaths: [".github/workflows/ci.yml"] }), inputWith({ changedLineCount: 3001 }), inputWith({ notJudged: [{ file: null, reason: "binary" }] })];

    const conclusions = inputs.map((input) => decideReview(input).checkConclusion);

    assert.deepEqual(conclusions, ["action_required", "action_required", "action_required"]);
});

test("critical findings and warnings request changes, alone or together, and the title counts them", () => {
    const [critical, suggestion, warning] = [aFinding({ severity: "critical" }), aFinding({ severity: "suggestion" }), aFinding({ severity: "warning" })];
    const reviews = [[critical, warning, warning, warning, suggestion], [critical, critical], [warning], [warning, warning]];

    const decisions = reviews.map((findings) => decideReview(inputWith({ findings })));

    assert.deepEqual(decisions.map((decision) => decision.headline), [
        "Changes requested: 1 critical, 3 warnings",
        "Changes requested: 2 critical",
        "Changes requested: 1 warning",
        "Changes requested: 2 warnings",
    ]);
    assert.ok(decisions.every((decision) => decision.reviewEvent === "REQUEST_CHANGES" && decision.checkConclusion === "failure"));
    assert.deepEqual(decisions[0]?.reasons, ["Critical findings and warnings request changes."]);
});

test("a change with only suggestions is approved", () => {
    const decision = decideReview(inputWith({ findings: [aFinding({ severity: "suggestion" }), aFinding({ severity: "suggestion" })] }));

    assert.deepEqual([decision.reviewEvent, decision.checkConclusion], ["APPROVE", "success"]);
    assert.deepEqual(decision.reasons, ["No critical findings and no warnings, and nothing needs the owner."]);
});
