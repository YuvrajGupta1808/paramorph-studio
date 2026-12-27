import { type Finding, FINDING_CATEGORIES, type FindingCategory, type FindingSeverity, type ReviewFindings, type UnjudgedArea } from "../../models/finding.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

const FINDING_COUNT_LIMIT = 200;
const FINDING_KEYS = ["category", "file", "fix", "issue", "line", "rule", "severity", "title"];
const FIX_LENGTH_LIMIT = 1000;
const ISSUE_LENGTH_LIMIT = 1500;
const LINE_LIMIT = 10_000_000;
const REASON_LENGTH_LIMIT = 1000;
const RULE_LENGTH_LIMIT = 500;
const SEVERITIES: readonly FindingSeverity[] = ["critical", "suggestion", "warning"];
const TITLE_LENGTH_LIMIT = 200;
const TOP_LEVEL_KEYS = ["findings", "notJudged"];
const UNJUDGED_COUNT_LIMIT = 100;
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
                    category: { enum: FINDING_CATEGORIES, type: "string" },
                    file: { minLength: 1, type: ["string", "null"] },
                    fix: { maxLength: FIX_LENGTH_LIMIT, minLength: 1, type: "string" },
                    issue: { maxLength: ISSUE_LENGTH_LIMIT, minLength: 1, type: "string" },
                    line: { maximum: LINE_LIMIT, minimum: 1, type: ["integer", "null"] },
                    rule: { maxLength: RULE_LENGTH_LIMIT, minLength: 1, type: ["string", "null"] },
                    severity: { enum: SEVERITIES, type: "string" },
                    title: { maxLength: TITLE_LENGTH_LIMIT, minLength: 1, type: "string" },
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

function isCategory(value: unknown): value is FindingCategory {
    return FINDING_CATEGORIES.some((category) => category === value);
}

function isChangedFileOrNull(value: unknown, changedPaths: ReadonlySet<string>): value is string | null {
    return value === null || (typeof value === "string" && changedPaths.has(value));
}

function isLineNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= LINE_LIMIT;
}

function isSeverity(value: unknown): value is FindingSeverity {
    return SEVERITIES.some((severity) => severity === value);
}

function readPlace(file: unknown, line: unknown, changedPaths: ReadonlySet<string>): Result<Pick<Finding, "file" | "line">> {
    if (!isChangedFileOrNull(file, changedPaths)) {
        return fail("invalid-output", "a finding names a file that is not in the change");
    }
    if (line !== null && !isLineNumber(line)) {
        return fail("invalid-output", `a finding has a line that is not a whole number from 1 to ${LINE_LIMIT}`);
    }
    if (file === null && line !== null) {
        return fail("invalid-output", "a finding has a line without a file");
    }
    return succeed({ file, line });
}

function readFinding(value: unknown, changedPaths: ReadonlySet<string>): Result<Finding> {
    if (!isRecord(value) || !hasExactKeys(value, FINDING_KEYS)) {
        return fail("invalid-output", "a finding has missing or extra fields");
    }
    const { category, fix, issue, rule, severity, title } = value;
    const place = readPlace(value.file, value.line, changedPaths);
    if (!place.isOk) {
        return place;
    }
    if (!isSeverity(severity)) {
        return fail("invalid-output", "a finding has a severity other than critical, suggestion or warning");
    }
    if (!isCategory(category)) {
        return fail("invalid-output", "a finding has an unknown category");
    }
    if (!isBoundedText(title, TITLE_LENGTH_LIMIT) || !isBoundedText(issue, ISSUE_LENGTH_LIMIT) || !isBoundedText(fix, FIX_LENGTH_LIMIT)) {
        return fail("invalid-output", "a finding has an empty or overlong title, issue or fix");
    }
    if (rule !== null && !isBoundedText(rule, RULE_LENGTH_LIMIT)) {
        return fail("invalid-output", "a finding has an empty or overlong rule");
    }
    return succeed({ ...place.value, category, fix, issue, rule, severity, title });
}

function readUnjudged(value: unknown, changedPaths: ReadonlySet<string>): Result<UnjudgedArea> {
    if (!isRecord(value) || !hasExactKeys(value, UNJUDGED_KEYS)) {
        return fail("invalid-output", "a not-judged entry has missing or extra fields");
    }
    const { file, reason } = value;
    if (!isChangedFileOrNull(file, changedPaths)) {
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
