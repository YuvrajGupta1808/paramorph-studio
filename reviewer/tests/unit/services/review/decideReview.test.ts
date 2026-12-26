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
    assert.ok(decisions.every((decision) => decision.reviewEvent === "REQUEST_CHANGES"));
    assert.deepEqual(decisions[0]?.reasons, ["Critical findings and warnings request changes."]);
});

test("a change with only suggestions is approved", () => {
    const decision = decideReview(inputWith({ findings: [aFinding({ severity: "suggestion" }), aFinding({ severity: "suggestion" })] }));

    assert.equal(decision.reviewEvent, "APPROVE");
    assert.deepEqual(decision.reasons, ["No critical findings and no warnings, and nothing needs the owner."]);
});
