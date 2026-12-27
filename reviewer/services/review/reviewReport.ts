import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { Finding, FindingSeverity, UnjudgedArea } from "../../models/finding.ts";
import type { ReviewDecision } from "../../models/reviewDecision.ts";
import type { CheckOutput } from "../../models/reviewerCheck.ts";
import { escapeHtml, toInlineCode } from "../../utils/markdownText.ts";
import { maskSecrets, maskSecretsInName } from "../../utils/maskSecrets.ts";
import { MILLISECONDS_PER_SECOND } from "../../utils/timeUnits.ts";
import { quoteProse, writeFinding } from "./findingText.ts";
import type { PlacedFindings } from "./placeFindings.ts";
import { formatReviewHeading } from "./reviewHeading.ts";

/** The text posted for one decision: the review body and the check's output carry the same report. */
export interface ReviewReport {
    body: string;
    checkOutput: CheckOutput;
}

/** What the report describes. */
export interface ReportInput {
    baseBranch: string;
    baseCommitId: string;
    decision: ReviewDecision;
    headCommitId: string;
    notJudged: UnjudgedArea[];
    placedFindings: PlacedFindings;
    usage: ClaudeUsage | null;
}

const CUT_NOTE = "\n\n(The report was cut at GitHub's size limit.)";
// Worst first, so a report that is cut at the size limit loses suggestions before warnings.
const SEVERITY_HEADINGS: readonly (readonly [FindingSeverity, string])[] = [
    ["critical", "Critical"],
    ["warning", "Warnings"],
    ["suggestion", "Suggestions"],
];
const SHORT_COMMIT_LENGTH = 7;
// GitHub caps a check summary and a review body at 65,535 characters. The margin leaves room for the cut note.
const TEXT_LIMIT = 65_000;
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
    for (const [severity, heading] of SEVERITY_HEADINGS) {
        const inlineTexts = inline.filter(({ finding }) => finding.severity === severity).map(({ finding }) => describeFinding(finding));
        const mainCommentTexts = mainComment.filter((finding) => finding.severity === severity).map(describeFinding);
        if (inlineTexts.length + mainCommentTexts.length > 0) {
            sections.push(`### ${heading}`, ...inlineTexts, ...(mainCommentTexts.length > 0 ? [UNPLACED_LABEL, ...mainCommentTexts] : []));
        }
    }
    return sections;
}

function writeUnjudgedSections(notJudged: UnjudgedArea[]): string[] {
    if (notJudged.length === 0) {
        return [];
    }
    return [`### Not judged\n\n${notJudged.map(describeUnjudged).join("\n")}`];
}

function footer(input: ReportInput): string {
    const commits = `Head ${input.headCommitId.slice(0, SHORT_COMMIT_LENGTH)}, target ${escapeHtml(maskSecretsInName(input.baseBranch))} at ${input.baseCommitId.slice(0, SHORT_COMMIT_LENGTH)}.`;
    const usage =
        input.usage === null
            ? ""
            : ` Review took ${Math.round(input.usage.durationMilliseconds / MILLISECONDS_PER_SECOND)} s and ${input.usage.inputTokens + input.usage.outputTokens} tokens.`;
    return `<sub>${commits}${usage} Findings come from Claude Code; the result comes from fixed rules.</sub>`;
}

function limitLength(text: string): string {
    return text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT)}${CUT_NOTE}`;
}

/**
 * Writes the review text. Findings go in the body, never in inline threads, and anything
 * that looks like a secret is masked, value by value, before it leaves the machine.
 * @param input The decision, the findings and the commits they apply to.
 * @returns The review body and the check output.
 */
export function buildReviewReport(input: ReportInput): ReviewReport {
    const reasons = input.decision.reasons.map((reason) => `- ${reason}`).join("\n");
    const sections = [
        formatReviewHeading(input.decision.headline),
        reasons,
        ...writeFindingSections(input.placedFindings),
        ...writeUnjudgedSections(input.notJudged),
        footer(input),
    ];
    // Every value from the pull request was masked on its own above, never the report as a whole.
    const body = limitLength(sections.join("\n\n"));
    return { body, checkOutput: { summary: body, title: maskSecrets(input.decision.headline) } };
}
