import type { Finding, ReviewFindings, UnjudgedArea } from "../../models/finding.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

const EVIDENCE_LENGTH_LIMIT = 4000;
const FINDING_COUNT_LIMIT = 200;
const LINE_LIMIT = 10_000_000;
const REASON_LENGTH_LIMIT = 1000;
const RULE_LENGTH_LIMIT = 500;
const SEVERITIES: readonly string[] = ["critical", "suggestion", "warning"];
const UNJUDGED_COUNT_LIMIT = 100;

const FINDING_KEYS = ["evidence", "file", "line", "rule", "severity"];
const TOP_LEVEL_KEYS = ["findings", "notJudged"];
const UNJUDGED_KEYS = ["file", "reason"];

/**
 * The JSON Schema Claude's answer must fit. It has findings and what was not judged,
 * and no field for a verdict: plain code decides the result.
 */
export const FINDINGS_JSON_SCHEMA = {
    additionalProperties: false,
    properties: {
        findings: {
            items: {
                additionalProperties: false,
                properties: {
                    evidence: { maxLength: EVIDENCE_LENGTH_LIMIT, minLength: 1, type: "string" },
                    file: { minLength: 1, type: "string" },
                    line: { maximum: LINE_LIMIT, minimum: 1, type: "integer" },
                    rule: { maxLength: RULE_LENGTH_LIMIT, minLength: 1, type: "string" },
                    severity: { enum: SEVERITIES, type: "string" },
                },
                required: FINDING_KEYS,
                type: "object",
            },
            maxItems: FINDING_COUNT_LIMIT,
            type: "array",
        },
        notJudged: {
            items: {
                additionalProperties: false,
                properties: {
                    file: { type: ["string", "null"] },
                    reason: { maxLength: REASON_LENGTH_LIMIT, minLength: 1, type: "string" },
                },
                required: UNJUDGED_KEYS,
                type: "object",
            },
            maxItems: UNJUDGED_COUNT_LIMIT,
            type: "array",
        },
    },
    required: TOP_LEVEL_KEYS,
    type: "object",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
    const actual = Object.keys(value).sort();
    return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}

function isBoundedText(value: unknown, lengthLimit: number): value is string {
    return typeof value === "string" && value.trim().length > 0 && value.length <= lengthLimit;
}

function readFinding(value: unknown, changedPaths: ReadonlySet<string>): Result<Finding> {
    if (!isRecord(value) || !hasExactKeys(value, FINDING_KEYS)) {
        return fail("invalid-output", "a finding has missing or extra fields");
    }
    const { evidence, file, line, rule, severity } = value;
    if (typeof file !== "string" || !changedPaths.has(file)) {
        return fail("invalid-output", "a finding names a file that is not in the change");
    }
    if (!Number.isInteger(line) || (line as number) < 1 || (line as number) > LINE_LIMIT) {
        return fail("invalid-output", "a finding has a line that is not a positive whole number");
    }
    if (typeof severity !== "string" || !SEVERITIES.includes(severity)) {
        return fail("invalid-output", "a finding has a severity other than critical, suggestion or warning");
    }
    if (!isBoundedText(rule, RULE_LENGTH_LIMIT) || !isBoundedText(evidence, EVIDENCE_LENGTH_LIMIT)) {
        return fail("invalid-output", "a finding has an empty or overlong rule or evidence");
    }
    return succeed({ evidence, file, line: line as number, rule, severity: severity as Finding["severity"] });
}

function readUnjudged(value: unknown, changedPaths: ReadonlySet<string>): Result<UnjudgedArea> {
    if (!isRecord(value) || !hasExactKeys(value, UNJUDGED_KEYS)) {
        return fail("invalid-output", "a not-judged entry has missing or extra fields");
    }
    const { file, reason } = value;
    if (file !== null && (typeof file !== "string" || !changedPaths.has(file))) {
        return fail("invalid-output", "a not-judged entry names a file that is not in the change");
    }
    if (!isBoundedText(reason, REASON_LENGTH_LIMIT)) {
        return fail("invalid-output", "a not-judged entry has an empty or overlong reason");
    }
    return succeed({ file, reason });
}

function readAll<Value>(values: unknown, limit: number, read: (value: unknown) => Result<Value>): Result<Value[]> {
    if (!Array.isArray(values) || values.length > limit) {
        return fail("invalid-output", "a list in the answer is missing or too long");
    }
    const parsed: Value[] = [];
    for (const value of values) {
        const entry = read(value);
        if (!entry.isOk) {
            return entry;
        }
        parsed.push(entry.value);
    }
    return succeed(parsed);
}

/**
 * Checks Claude's answer against the schema by hand, because the answer is hostile until proven otherwise.
 * @param answer The structured output Claude returned.
 * @param changedPaths Every path in the change. A finding about any other file is rejected.
 * @returns The findings, or a failure that rejects the whole answer.
 */
export function validateFindings(answer: unknown, changedPaths: ReadonlySet<string>): Result<ReviewFindings> {
    if (!isRecord(answer) || !hasExactKeys(answer, TOP_LEVEL_KEYS)) {
        return fail("invalid-output", "the answer must hold exactly findings and notJudged");
    }
    const findings = readAll(answer.findings, FINDING_COUNT_LIMIT, (value) => readFinding(value, changedPaths));
    if (!findings.isOk) {
        return findings;
    }
    const notJudged = readAll(answer.notJudged, UNJUDGED_COUNT_LIMIT, (value) => readUnjudged(value, changedPaths));
    if (!notJudged.isOk) {
        return notJudged;
    }
    return succeed({ findings: findings.value, notJudged: notJudged.value });
}
