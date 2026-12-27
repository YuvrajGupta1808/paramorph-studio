import assert from "node:assert/strict";
import { test } from "node:test";
import { FINDING_CATEGORIES } from "../../../../models/finding.ts";
import { FINDINGS_JSON_SCHEMA, validateFindings } from "../../../../services/claude/findingsSchema.ts";
import { aFinding } from "../../../fakes/builders.ts";

const CHANGED = new Set(["src/volume.ts"]);

function readMessage(fields: Record<string, unknown>): string {
    const findings = validateFindings({ findings: [{ ...aFinding(), ...fields }], notJudged: [] }, CHANGED);
    return findings.isOk ? "accepted" : findings.error.message;
}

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
    const severities = ["critical", "suggestion", "warning"] as const;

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

test("a finding with each of the 16 known categories is accepted", () => {
    const messages = FINDING_CATEGORIES.map((category) => readMessage({ category }));

    assert.deepEqual(messages, Array.from({ length: 16 }, () => "accepted"));
});

test("a finding with an unknown category rejects the whole answer", () => {
    const categories = ["Performance", "security", "", null];

    const messages = categories.map((category) => readMessage({ category }));

    assert.deepEqual(messages, categories.map(() => "a finding has an unknown category"));
});

test("the schema given to Claude allows the known categories and no other", () => {
    assert.deepEqual(FINDINGS_JSON_SCHEMA.properties.findings.items.properties.category.enum, FINDING_CATEGORIES);
});

test("each text of a finding is accepted up to its limit, and rejected when empty or one past it", () => {
    const limits = { fix: 1000, issue: 1500, rule: 500, title: 200 };
    const fieldChanges = Object.entries(limits).flatMap(([field, limit]) => ["", " ", "x", "x".repeat(limit), "x".repeat(limit + 1)].map((text) => ({ [field]: text })));

    const messages = fieldChanges.map(readMessage);

    const proseMessage = "a finding has an empty or overlong title, issue or fix";
    const listMessages = (message: string) => [message, message, "accepted", "accepted", message];
    assert.deepEqual(messages, [proseMessage, proseMessage, "a finding has an empty or overlong rule", proseMessage].flatMap(listMessages));
});

test("the limits in the schema given to Claude are the limits of the check", () => {
    const { fix, issue, rule, title } = FINDINGS_JSON_SCHEMA.properties.findings.items.properties;

    assert.deepEqual([fix.maxLength, issue.maxLength, rule.maxLength, title.maxLength], [1000, 1500, 500, 200]);
});

test("the schema given to Claude lets only the file, the line and the rule be null", () => {
    const fields = Object.entries(FINDINGS_JSON_SCHEMA.properties.findings.items.properties);

    assert.deepEqual(fields.filter(([, field]) => field.type.includes("null")).map(([name]) => name), ["file", "line", "rule"]);
});

test("a finding may have no rule, no line, or neither file nor line", () => {
    const messages = [{ rule: null }, { line: null }, { file: null, line: null }].map(readMessage);

    assert.deepEqual(messages, ["accepted", "accepted", "accepted"]);
});

test("a finding with a line but no file is rejected", () => {
    const message = readMessage({ file: null, line: 1 });

    assert.equal(message, "a finding has a line without a file");
});

test("a finding with a bad severity, line or extra field is rejected", () => {
    const answers = [
        { findings: [{ ...aFinding(), severity: "approve" }], notJudged: [] },
        { findings: [{ ...aFinding(), line: 0 }], notJudged: [] },
        { findings: [{ ...aFinding(), line: 2.5 }], notJudged: [] },
        { findings: [{ ...aFinding(), approved: true }], notJudged: [] },
        { findings: [{ ...aFinding(), evidence: "return 1;" }], notJudged: [] },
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
