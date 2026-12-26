import assert from "node:assert/strict";
import { test } from "node:test";
import { FINDINGS_JSON_SCHEMA, validateFindings } from "../../../../services/claude/findingsSchema.ts";
import { aFinding } from "../../../fakes/builders.ts";

const CHANGED = new Set(["src/volume.ts"]);

test("a well-formed answer is accepted", () => {
    const answer = { findings: [aFinding()], notJudged: [{ file: null, reason: "Needs a run." }] };

    const findings = validateFindings(answer, CHANGED);

    assert.deepEqual(findings.isOk && findings.value, answer);
});

test("an answer with a verdict is rejected", () => {
    const findings = validateFindings({ findings: [], notJudged: [], verdict: "approve" }, CHANGED);

    assert.equal(findings.isOk, false);
});

test("a finding about a file outside the change is rejected", () => {
    const outside = validateFindings({ findings: [aFinding({ file: "../../etc/passwd" })], notJudged: [] }, CHANGED);
    const unjudgedOutside = validateFindings({ findings: [], notJudged: [{ file: "src/other.ts", reason: "x" }] }, CHANGED);

    assert.deepEqual([outside.isOk, unjudgedOutside.isOk], [false, false]);
});

test("a finding with each known severity is accepted as it is", () => {
    const severities = ["critical", "warning", "suggestion"] as const;

    const answers = severities.map((severity) => validateFindings({ findings: [aFinding({ severity })], notJudged: [] }, CHANGED));

    assert.deepEqual(answers.map((findings) => findings.isOk && findings.value.findings[0]?.severity), severities);
});

test("one finding with an unknown severity, such as an earlier name, rejects the whole answer", () => {
    const severities = ["advice", "blocking", "Critical", "info", "", null];

    const answers = severities.map((severity) => validateFindings({ findings: [aFinding(), { ...aFinding(), severity }], notJudged: [] }, CHANGED));

    const messages = answers.map((findings) => (findings.isOk ? "accepted" : findings.error.message));
    assert.deepEqual(messages, severities.map(() => "a finding has a severity other than critical, suggestion or warning"));
});

test("the schema given to Claude allows the three severities and no other", () => {
    assert.deepEqual(FINDINGS_JSON_SCHEMA.properties.findings.items.properties.severity.enum, ["critical", "suggestion", "warning"]);
});

test("a finding with a bad severity, line or extra field is rejected", () => {
    const answers = [
        { findings: [{ ...aFinding(), severity: "approve" }], notJudged: [] },
        { findings: [{ ...aFinding(), line: 0 }], notJudged: [] },
        { findings: [{ ...aFinding(), line: 2.5 }], notJudged: [] },
        { findings: [{ ...aFinding(), approved: true }], notJudged: [] },
        { findings: [{ ...aFinding(), evidence: " " }], notJudged: [] },
    ];

    assert.deepEqual(answers.map((answer) => validateFindings(answer, CHANGED).isOk), [false, false, false, false, false]);
});

test("an answer that is not an object, or misses a list, is rejected", () => {
    const answers = [null, "approve", [], { findings: [] }, { findings: "none", notJudged: [] }];

    assert.deepEqual(answers.map((answer) => validateFindings(answer, CHANGED).isOk), [false, false, false, false, false]);
});

test("too many findings are rejected", () => {
    const findings = validateFindings({ findings: Array.from({ length: 201 }, () => aFinding()), notJudged: [] }, CHANGED);

    assert.equal(findings.isOk, false);
});

test("the schema given to Claude has no field for a verdict", () => {
    assert.deepEqual(Object.keys(FINDINGS_JSON_SCHEMA.properties), ["findings", "notJudged"]);
    assert.equal(FINDINGS_JSON_SCHEMA.additionalProperties, false);
});
