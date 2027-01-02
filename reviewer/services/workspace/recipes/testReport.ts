import type { SealedOutcome } from "../sealed/sealedMachine.ts";

/** One test that failed. */
export interface FailedTest {
    /** The message of the failure, as the test runner reports it. Untrusted text. */
    message: string;
    /** The file and the name of the test. Untrusted text. */
    name: string;
}

/** What a suite says about its tests. */
export interface TestReport {
    failedTests: FailedTest[];
    testCount: number;
}

/** Reads the report in the output of a suite. Null when there is none. */
export type ReportReader = (outcome: SealedOutcome) => TestReport | null;

const ATTRIBUTE_PATTERN = /\s+([\w:-]+)="([^"]*)"/gy;
const CHARACTER_REFERENCES: Readonly<Record<string, string>> = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };
const CHARACTER_REFERENCE_PATTERN = /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(amp|apos|gt|lt|quot));/g;
const FAILURE_TAGS: readonly string[] = ["<error", "<failure"];
const HIGHEST_CODE_POINT = 0x10ffff;
const REPORT_END = "</testsuites>";
const REPORT_START = "<testsuites";
const SCRIPT_TEST_FAILURE_PATTERN = /^FAIL (.*)$/gm;
// The last line of standards/scripts/tests/run.sh.
const SCRIPT_TEST_PATTERN = /(?:^|\n)(\d+) passed, (\d+) failed\s*$/;
const SKIPPED_TAG = "<skipped";
const TEST_END = "</testcase>";
const TEST_TAG = "<testcase";

function decodeCharacters(text: string): string {
    return text.replace(CHARACTER_REFERENCE_PATTERN, (reference, decimal?: string, hexadecimal?: string, name?: string) => {
        if (name !== undefined) {
            return CHARACTER_REFERENCES[name] ?? reference;
        }
        const codePoint = decimal === undefined ? Number.parseInt(hexadecimal ?? "", 16) : Number(decimal);
        return codePoint <= HIGHEST_CODE_POINT ? String.fromCodePoint(codePoint) : reference;
    });
}

// Reads the attributes at the start of the text, up to the first thing that is not one.
function readAttributes(text: string): Map<string, string> {
    return new Map([...text.matchAll(ATTRIBUTE_PATTERN)].map(([, name = "", value = ""]) => [name, decodeCharacters(value)]));
}

function findFailureMessage(content: string): string | null {
    for (const tag of FAILURE_TAGS) {
        const start = content.indexOf(tag);
        if (start >= 0) {
            return readAttributes(content.slice(start + tag.length)).get("message") ?? "";
        }
    }
    return null;
}

// Node names a file without tests, and one that does not load, after the file itself.
function isNamedAfterFile(name: string, file: string): boolean {
    return file !== "" && (file === name || file.endsWith(`/${name}`));
}

/**
 * Reads the JUnit report that Node's test runner and rstest both write. Tests can print a report of
 * their own before it, so the last one in the output counts.
 * @param outcome The ended suite.
 * @returns The number of tests that ran and those that failed, or null when the output holds no whole report.
 */
export const readJunitReport: ReportReader = ({ standardOutput }) => {
    const start = standardOutput.lastIndexOf(REPORT_START);
    if (start < 0 || !standardOutput.includes(REPORT_END, start)) {
        return null;
    }
    const report: TestReport = { failedTests: [], testCount: 0 };
    // Both runners write "<" in a text as "&lt;", so each part is one test. The output is hostile,
    // and this way of reading goes through it once, whatever it holds.
    for (const part of standardOutput.slice(start).split(TEST_TAG).slice(1)) {
        const attributes = readAttributes(part);
        const content = part.slice(0, Math.max(0, part.indexOf(TEST_END)));
        const name = attributes.get("name") ?? "";
        const file = attributes.get("file") ?? attributes.get("classname") ?? "";
        if (isNamedAfterFile(name, file) || content.includes(SKIPPED_TAG)) {
            continue;
        }
        report.testCount += 1;
        const message = findFailureMessage(content);
        if (message !== null) {
            report.failedTests.push({ message, name: `${file} > ${name}` });
        }
    }
    return report;
};

/**
 * Reads the last line of studio's script tests, which write no report of another form.
 * @param outcome The ended suite.
 * @returns The numbers, with the lines of the failed tests, or null when the last line is another one.
 */
export const readScriptTestReport: ReportReader = ({ standardOutput }) => {
    const numbers = SCRIPT_TEST_PATTERN.exec(standardOutput);
    if (numbers === null) {
        return null;
    }
    const failedTests = [...standardOutput.matchAll(SCRIPT_TEST_FAILURE_PATTERN)].map(([line, name = ""]) => ({ message: line, name }));
    return { failedTests, testCount: Number(numbers[1]) + Number(numbers[2]) };
};
