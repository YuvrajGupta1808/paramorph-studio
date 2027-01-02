import assert from "node:assert/strict";
import { test } from "node:test";
import { decideReview, type DecisionInput } from "../../../../services/review/decideReview.ts";
import { buildFinding } from "../../../fakes/builders.ts";

function buildInput(overrides: Partial<DecisionInput> = {}): DecisionInput {
    return { exemption: null, findings: [], notJudged: [], protectedPaths: [], ...overrides };
}

test("a warning requests changes before a protected file is weighed", () => {
    const decision = decideReview(buildInput({ findings: [buildFinding()], protectedPaths: ["LICENSE"] }));

    assert.equal(decision.reviewEvent, "REQUEST_CHANGES");
});

test("an exemption passes a change that would otherwise wait", () => {
    const decision = decideReview(buildInput({ exemption: "release-of-passed-work", protectedPaths: ["standards/scripts/next-version.sh"] }));

    assert.equal(decision.reviewEvent, "APPROVE");
});

for (const [description, input] of [
    ["a protected file", buildInput({ protectedPaths: [".github/workflows/ci.yml"] })],
    ["an unjudged part", buildInput({ notJudged: [{ file: null, reason: "binary" }] })],
] as const) {
    test(`${description} waits for the owner`, () => {
        const decision = decideReview(input);

        assert.equal(decision.reviewEvent, "COMMENT");
    });
}

const [critical, suggestion, warning] = [buildFinding({ severity: "critical" }), buildFinding({ severity: "suggestion" }), buildFinding({ severity: "warning" })];

for (const [description, findings, expected] of [
    ["critical findings and warnings together request changes", [critical, warning, suggestion], { reasons: [], reviewEvent: "REQUEST_CHANGES" }],
    ["a critical finding alone requests changes", [critical], { reasons: [], reviewEvent: "REQUEST_CHANGES" }],
    ["a warning alone requests changes", [warning], { reasons: [], reviewEvent: "REQUEST_CHANGES" }],
    ["a change with only suggestions is approved", [suggestion, suggestion], { reasons: [], reviewEvent: "APPROVE" }],
] as const) {
    test(`${description}, and the findings alone explain it`, () => {
        const decision = decideReview(buildInput({ findings: [...findings] }));

        assert.deepEqual(decision, expected);
    });
}
