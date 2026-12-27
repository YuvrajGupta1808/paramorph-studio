import type { Finding, FindingSeverity, UnjudgedArea } from "../../models/finding.ts";
import type { ReviewDecision, ReviewEvent } from "../../models/reviewDecision.ts";
import type { CheckOutput } from "../../models/reviewerCheck.ts";
import { toInlineCode } from "../../utils/markdownText.ts";
import { maskSecrets, maskSecretsInName } from "../../utils/maskSecrets.ts";
import { quoteProse, SEVERITY_SIGNS, writeFinding } from "./findingText.ts";
import type { PlacedFindings } from "./placeFindings.ts";
import { formatReviewHeading } from "./reviewHeading.ts";

/** The text posted for one decision: the review body and the check's output carry the same report. */
export interface ReviewReport {
    body: string;
    checkOutput: CheckOutput;
}

/** What Claude reported, with a place for each finding. */
export interface ReportedFindings extends PlacedFindings {
    notJudged: UnjudgedArea[];
}

/** What the report describes. */
export interface ReportInput {
    decision: ReviewDecision;
    /** Null when Claude read nothing: CI failed, or an exemption applied. */
    findings: ReportedFindings | null;
}

const CLOSING_LINE = "Reviewed locally by Claude.";
const CUT_NOTE = "\n\n(The report was cut at GitHub's size limit.)";
const HEADLINES: Readonly<Record<ReviewEvent, string>> = {
    APPROVE: "approved",
    COMMENT: "waiting for the owner",
    REQUEST_CHANGES: "changes requested",
};
const NO_FINDINGS_LINE = "No findings.";
// Worst first, so a report that is cut at the size limit loses suggestions before warnings.
const SEVERITY_LABELS: readonly (readonly [FindingSeverity, string])[] = [
    ["critical", `${SEVERITY_SIGNS.critical} Critical`],
    ["warning", `${SEVERITY_SIGNS.warning} Warnings`],
    ["suggestion", `${SEVERITY_SIGNS.suggestion} Suggestions`],
];
// GitHub caps a check summary and a review body at 65,535 characters. The margin leaves room for the cut note.
const TEXT_LIMIT = 65_000;
const UNJUDGED_LABEL = "Could not be checked:";
const UNPLACED_LABEL = "Findings without a line in the diff:";

// Each name is masked on its own, so a key header in one cannot mask the rest of the report.
function showName(text: string): string {
    return toInlineCode(maskSecretsInName(text));
}

// Text without a file says so, or it would seem to belong to the file named above it.
function showPlace(file: string | null, line: number | null): string {
    if (file === null) {
        return "The change";
    }
    return showName(line === null ? file : `${file}:${line}`);
}

function describeFinding(finding: Finding): string {
    return `${showPlace(finding.file, finding.line)}\n\n${writeFinding(finding)}`;
}

// The line starts with words of its own, so that a reason cannot open a heading or a list.
function describeUnjudged(area: UnjudgedArea): string {
    return `- ${showPlace(area.file, null)}: ${quoteProse(area.reason)}`;
}

function writeFindingSections({ inline, mainComment }: PlacedFindings): string[] {
    const sections: string[] = [];
    for (const [severity, label] of SEVERITY_LABELS) {
        const inlineTexts = inline.filter(({ finding }) => finding.severity === severity).map(({ finding }) => describeFinding(finding));
        const mainCommentTexts = mainComment.filter((finding) => finding.severity === severity).map(describeFinding);
        if (inlineTexts.length + mainCommentTexts.length > 0) {
            sections.push(`### ${label}`, ...inlineTexts, ...(mainCommentTexts.length > 0 ? [UNPLACED_LABEL, ...mainCommentTexts] : []));
        }
    }
    return sections;
}

function writeUnjudgedSections(notJudged: UnjudgedArea[]): string[] {
    return notJudged.length === 0 ? [] : [[UNJUDGED_LABEL, ...notJudged.map(describeUnjudged)].join("\n")];
}

function writeCounts({ inline, mainComment }: PlacedFindings): string {
    const severities = [...inline.map(({ finding }) => finding), ...mainComment].map((finding) => finding.severity);
    return SEVERITY_LABELS.map(([severity, label]) => `${label}: ${severities.filter((candidate) => candidate === severity).length}`).join(", ");
}

function writeReasons({ reasons }: ReviewDecision): string {
    return reasons.map((reason) => `- ${reason}`).join("\n");
}

// The counts already say why changes are requested, and that an approval has suggestions only.
function writeOutcomeSections(decision: ReviewDecision, { inline, mainComment }: PlacedFindings): string[] {
    if (decision.reviewEvent === "COMMENT") {
        return [writeReasons(decision)];
    }
    return inline.length + mainComment.length === 0 ? [NO_FINDINGS_LINE] : [];
}

function writeSections({ decision, findings }: ReportInput): string[] {
    if (findings === null) {
        return [writeReasons(decision)];
    }
    return [writeCounts(findings), ...writeOutcomeSections(decision, findings), ...writeFindingSections(findings), ...writeUnjudgedSections(findings.notJudged), CLOSING_LINE];
}

function limitLength(text: string): string {
    return text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT)}${CUT_NOTE}`;
}

/**
 * Writes the review text: the verdict, the counts, the findings and what could not be checked.
 * Findings go in the body, never in inline threads, and anything that looks like a secret is
 * masked, value by value, before it leaves the machine.
 * @param input The decision, and what Claude reported.
 * @returns The review body and the check output.
 */
export function buildReviewReport(input: ReportInput): ReviewReport {
    const { decision } = input;
    // Every value from the pull request was masked on its own above, never the report as a whole.
    const body = limitLength([formatReviewHeading(HEADLINES[decision.reviewEvent]), ...writeSections(input)].join("\n\n"));
    return { body, checkOutput: { summary: body, title: maskSecrets(decision.headline) } };
}
