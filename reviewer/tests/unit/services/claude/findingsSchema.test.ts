import assert from "node:assert/strict";
import { test } from "node:test";
import { FINDING_CATEGORIES } from "../../../../models/finding.ts";
import { FINDINGS_JSON_SCHEMA, validateFindings } from "../../../../services/claude/findingsSchema.ts";
import { buildFinding } from "../../../fakes/builders.ts";

const CHANGED = new Set(["src/volume.ts"]);

function readMessage(fields: Record<string, unknown>): string {
    const findings = validateFindings({ findings: [{ ...buildFinding(), ...fields }], notJudged: [] }, CHANGED);
    return findings.isOk ? "accepted" : findings.error.message;
}

/** The longest title that the schema Claude gets allows. */
function readTitleLimit(): number {
    const schema = typeof FINDINGS_JSON_SCHEMA === "string" ? JSON.parse(FINDINGS_JSON_SCHEMA) : FINDINGS_JSON_SCHEMA;
    return schema.properties.findings.items.properties.title.maxLength;
}

function acceptsUnjudged(notJudged: unknown[]): boolean {
    return validateFindings({ findings: [], notJudged }, CHANGED).isOk;
}

test("a well-formed answer is accepted", () => {
    const answer = { findings: [buildFinding()], notJudged: [{ file: null, reason: "Needs a run." }] };

    const findings = validateFindings(answer, CHANGED);

    assert.deepEqual(findings.isOk && findings.value, answer);
});

test("an answer with a verdict is rejected", () => {
    const findings = validateFindings({ findings: [], notJudged: [], verdict: "approve" }, CHANGED);

    assert.equal(findings.isOk, false);
});

test("a finding about a file outside the change is rejected", () => {
    const outside = validateFindings({ findings: [buildFinding({ file: "../../etc/passwd" })], notJudged: [] }, CHANGED);
    const unjudgedOutside = validateFindings({ findings: [], notJudged: [{ file: "src/other.ts", reason: "x" }] }, CHANGED);

    assert.deepEqual([outside.isOk, unjudgedOutside.isOk], [false, false]);
});

test("a finding with each known severity is accepted as it is", () => {
    const severities = ["critical", "suggestion", "warning"] as const;

    const answers = severities.map((severity) => validateFindings({ findings: [buildFinding({ severity })], notJudged: [] }, CHANGED));

    assert.deepEqual(answers.map((findings) => findings.isOk && findings.value.findings[0]?.severity), severities);
});

test("one finding with an unknown severity, such as an earlier name, rejects the whole answer", () => {
    const severities = ["advice", "blocking", "Critical", "info", "", null];

    const answers = severities.map((severity) => validateFindings({ findings: [buildFinding(), { ...buildFinding(), severity }], notJudged: [] }, CHANGED));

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
    const { findings, notJudged } = FINDINGS_JSON_SCHEMA.properties;
    const { fix, issue, line, rule, title } = findings.items.properties;

    assert.deepEqual([fix.maxLength, issue.maxLength, line.maximum, rule.maxLength, title.maxLength], [1000, 1500, 10_000_000, 500, 200]);
    assert.deepEqual([findings.maxItems, notJudged.maxItems, notJudged.items.properties.reason.maxLength], [200, 100, 1000]);
});

test("the schema given to Claude allows no empty text and no line before the first", () => {
    const { file, fix, issue, line, rule, title } = FINDINGS_JSON_SCHEMA.properties.findings.items.properties;

    assert.deepEqual([file.minLength, fix.minLength, issue.minLength, line.minimum, rule.minLength, title.minLength], [1, 1, 1, 1, 1, 1]);
});

test("the schema given to Claude requires every field of a finding", () => {
    assert.deepEqual(FINDINGS_JSON_SCHEMA.properties.findings.items.required, Object.keys(buildFinding()).toSorted());
});

test("the schema given to Claude lets only the file, the line and the rule be null", () => {
    const fields = Object.entries(FINDINGS_JSON_SCHEMA.properties.findings.items.properties);

    assert.deepEqual(fields.filter(([, field]) => field.type.includes("null")).map(([name]) => name), ["file", "line", "rule"]);
});

test("a finding may have no rule, no line, or neither file nor line", () => {
    const messages = [{ rule: null }, { line: null }, { file: null, line: null }].map(readMessage);

    assert.deepEqual(messages, ["accepted", "accepted", "accepted"]);
});

test("a finding that misses one of its fields is rejected", () => {
    const fieldNames = Object.keys(buildFinding());

    const answers = fieldNames.map((missingName) => {
        const fields = Object.entries(buildFinding()).filter(([name]) => name !== missingName);
        return validateFindings({ findings: [Object.fromEntries(fields)], notJudged: [] }, CHANGED);
    });

    const messages = answers.map((findings) => (findings.isOk ? "accepted" : findings.error.message));
    assert.deepEqual(messages, fieldNames.map(() => "a finding has missing or extra fields"));
});

test("a finding with a line but no file is rejected", () => {
    const message = readMessage({ file: null, line: 1 });

    assert.equal(message, "a finding has a line without a file");
});

test("a finding with a bad severity, line or extra field is rejected", () => {
    const answers = [
        { findings: [{ ...buildFinding(), severity: "approve" }], notJudged: [] },
        { findings: [{ ...buildFinding(), line: 0 }], notJudged: [] },
        { findings: [{ ...buildFinding(), line: 2.5 }], notJudged: [] },
        { findings: [{ ...buildFinding(), approved: true }], notJudged: [] },
        { findings: [{ ...buildFinding(), evidence: "return 1;" }], notJudged: [] },
    ];

    assert.deepEqual(answers.map((answer) => validateFindings(answer, CHANGED).isOk), [false, false, false, false, false]);
});

test("an answer that is not an object, or misses a list, is rejected", () => {
    const answers = [null, "approve", [], { findings: [] }, { findings: "none", notJudged: [] }];

    assert.deepEqual(answers.map((answer) => validateFindings(answer, CHANGED).isOk), [false, false, false, false, false]);
});

test("a line is accepted up to its limit, and rejected one past it", () => {
    const messages = [1, 10_000_000, 10_000_001].map((line) => readMessage({ line }));

    assert.deepEqual(messages, ["accepted", "accepted", "a finding has a line that is not a whole number from 1 to 10000000"]);
});

test("up to 200 findings are accepted, and one more is rejected", () => {
    const answers = [200, 201].map((length) => ({ findings: Array.from({ length }, () => buildFinding()), notJudged: [] }));

    assert.deepEqual(answers.map((answer) => validateFindings(answer, CHANGED).isOk), [true, false]);
});

test("up to 100 not-judged entries are accepted, and one more is rejected", () => {
    const lists = [100, 101].map((length) => Array.from({ length }, () => ({ file: null, reason: "binary" })));

    assert.deepEqual(lists.map(acceptsUnjudged), [true, false]);
});

test("the reason of a not-judged entry is accepted up to its limit, and rejected when empty or one past it", () => {
    const reasons = ["", " ", "x", "x".repeat(1000), "x".repeat(1001)];

    assert.deepEqual(reasons.map((reason) => acceptsUnjudged([{ file: null, reason }])), [false, false, true, true, false]);
});

test("the schema given to Claude has no field for a verdict", () => {
    assert.deepEqual(Object.keys(FINDINGS_JSON_SCHEMA.properties), ["findings", "notJudged"]);
    assert.equal(FINDINGS_JSON_SCHEMA.additionalProperties, false);
});

test("a title at the limit is accepted also when it is made of emoji", () => {
    const limit = readTitleLimit();

    const message = readMessage({ title: "\u{1F600}".repeat(limit) });

    assert.equal(message, "accepted");
});
