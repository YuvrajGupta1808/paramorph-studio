import assert from "node:assert/strict";
import { test } from "node:test";
import { type DecisionInput, decideReview } from "../../../../services/review/decideReview.ts";
import { aFinding } from "../../../fakes/builders.ts";

function inputWith(overrides: Partial<DecisionInput> = {}): DecisionInput {
    return { changedLineCount: 10, exemption: null, findings: [], notJudged: [], protectedPaths: [], ...overrides };
}

test("a warning requests changes before a protected file is weighed", () => {
    const decision = decideReview(inputWith({ findings: [aFinding()], protectedPaths: ["LICENSE"] }));

    assert.equal(decision.reviewEvent, "REQUEST_CHANGES");
});

test("an exemption passes a change that would otherwise wait", () => {
    const decision = decideReview(inputWith({ changedLineCount: 9000, exemption: "release-of-passed-work", protectedPaths: ["standards/scripts/next-version.sh"] }));

    assert.equal(decision.reviewEvent, "APPROVE");
});

test("a protected file, a large change and an unjudged part each wait for the owner", () => {
    const inputs = [inputWith({ protectedPaths: [".github/workflows/ci.yml"] }), inputWith({ changedLineCount: 3001 }), inputWith({ notJudged: [{ file: null, reason: "binary" }] })];

    const events = inputs.map((input) => decideReview(input).reviewEvent);

    assert.deepEqual(events, ["COMMENT", "COMMENT", "COMMENT"]);
});

const [critical, suggestion, warning] = [aFinding({ severity: "critical" }), aFinding({ severity: "suggestion" }), aFinding({ severity: "warning" })];

for (const [description, findings, expected] of [
    ["critical findings and warnings together request changes", [critical, warning, suggestion], { reasons: [], reviewEvent: "REQUEST_CHANGES" }],
    ["a critical finding alone requests changes", [critical], { reasons: [], reviewEvent: "REQUEST_CHANGES" }],
    ["a warning alone requests changes", [warning], { reasons: [], reviewEvent: "REQUEST_CHANGES" }],
    ["a change with only suggestions is approved", [suggestion, suggestion], { reasons: [], reviewEvent: "APPROVE" }],
] as const) {
    test(`${description}, and the findings alone explain it`, () => {
        const decision = decideReview(inputWith({ findings: [...findings] }));

        assert.deepEqual(decision, expected);
    });
}
