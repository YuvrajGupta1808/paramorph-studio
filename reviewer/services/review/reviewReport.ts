import type { Finding, FindingSeverity, ReviewFindings, UnjudgedArea } from "../../models/finding.ts";
import type { ReviewDecision, ReviewEvent } from "../../models/reviewDecision.ts";
import type { CommentPlace, ReviewComment } from "../../models/reviewGateway.ts";
import type { ReviewModel } from "../../models/reviewModel.ts";
import { toInlineCode } from "../../utils/markdownText.ts";
import { maskSecretsInName } from "../../utils/maskSecrets.ts";
import { writeClosingLine } from "./closingLine.ts";
import { quoteProse, SEVERITY_SIGNS, writeFinding } from "./findingText.ts";
import type { PlacedFinding } from "./placeFindings.ts";
import { formatReviewHeading } from "./reviewHeading.ts";

/** The texts of one review. */
export interface ReviewReport {
    /** The main comment. It lists the findings only when no line of the change can hold their threads. */
    body: string;
    /** One comment for each finding that has a place, the worst first. */
    comments: ReviewComment[];
    /** The main comment with every finding listed in it. */
    fullText: string;
}

/** What the report describes. */
export interface ReportInput {
    decision: ReviewDecision;
    /** The model that read the change, or null when Claude read nothing. */
    model: ReviewModel | null;
    /** The findings with the places of their threads. Empty when no line of the change can hold one. */
    placedFindings: PlacedFinding[];
    /** Null when Claude read nothing, because an exemption applied. */
    reported: ReviewFindings | null;
}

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
// GitHub caps a review body at 65,535 characters. The margin leaves room for the cut note and the closing line.
const TEXT_LIMIT = 65_000;
const UNJUDGED_LABEL = "Could not be checked:";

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

function writeFindingSections(findings: readonly Finding[]): string[] {
    return SEVERITY_LABELS.flatMap(([severity, label]) => {
        const texts = findings.filter((finding) => finding.severity === severity).map(describeFinding);
        return texts.length === 0 ? [] : [`### ${label}`, ...texts];
    });
}

// Without this sentence, a thread away from its finding's line would blame the wrong text.
function describeMove({ file, line }: Finding, place: CommentPlace): string | null {
    if (file === null) {
        return "About the whole change.";
    }
    if (file !== place.path) {
        return `About ${showPlace(file, line)}.`;
    }
    if (line === null) {
        return "About this file.";
    }
    return line === place.line ? null : `About line ${line} of this file.`;
}

function writeComment({ finding, place }: PlacedFinding): ReviewComment {
    const move = describeMove(finding, place);
    const text = writeFinding(finding);
    return { ...place, body: move === null ? text : `${move}\n\n${text}` };
}

function writeComments(placedFindings: readonly PlacedFinding[]): ReviewComment[] {
    return SEVERITY_LABELS.flatMap(([severity]) => placedFindings.filter(({ finding }) => finding.severity === severity).map(writeComment));
}

function writeUnjudgedSections(notJudged: UnjudgedArea[]): string[] {
    return notJudged.length === 0 ? [] : [[UNJUDGED_LABEL, ...notJudged.map(describeUnjudged)].join("\n")];
}

function writeCounts(findings: readonly Finding[]): string {
    return SEVERITY_LABELS.map(([severity, label]) => `${label}: ${findings.filter((finding) => finding.severity === severity).length}`).join(", ");
}

function writeReasons({ reasons }: ReviewDecision): string {
    return reasons.map((reason) => `- ${reason}`).join("\n");
}

// The counts already say why changes are requested, and that an approval has suggestions only.
function writeOutcomeSections(decision: ReviewDecision, findings: readonly Finding[]): string[] {
    if (decision.reviewEvent === "COMMENT") {
        return [writeReasons(decision)];
    }
    return findings.length === 0 ? [NO_FINDINGS_LINE] : [];
}

function writeSections(decision: ReviewDecision, reported: ReviewFindings | null, listedFindings: readonly Finding[]): string[] {
    if (reported === null) {
        return [writeReasons(decision)];
    }
    const { findings, notJudged } = reported;
    return [writeCounts(findings), ...writeOutcomeSections(decision, findings), ...writeFindingSections(listedFindings), ...writeUnjudgedSections(notJudged)];
}

function limitLength(text: string): string {
    return text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT)}${CUT_NOTE}`;
}

// Every value from the pull request was masked on its own before, never the text as a whole.
function writeMainComment({ decision, model, reported }: ReportInput, listedFindings: readonly Finding[]): string {
    const text = limitLength([formatReviewHeading(HEADLINES[decision.reviewEvent]), ...writeSections(decision, reported, listedFindings)].join("\n\n"));
    // After the cut, because a later review reads the setting from this line.
    return model === null ? text : `${text}\n\n${writeClosingLine(model)}`;
}

/**
 * Writes the main comment, with the verdict, the counts and what could not be checked, and a thread
 * for each finding. Anything that looks like a secret is masked, value by value, before it leaves the
 * machine. A path that a thread stands on is not: it is GitHub's own.
 * @param input The decision, what Claude reported, on which model, and where the threads go.
 * @returns The main comment, the threads, and the full text for the terminal and for a review whose threads GitHub refuses.
 */
export function buildReviewReport(input: ReportInput): ReviewReport {
    const { placedFindings, reported } = input;
    const fullText = writeMainComment(input, reported?.findings ?? []);
    return {
        body: placedFindings.length === 0 ? fullText : writeMainComment(input, []),
        comments: writeComments(placedFindings),
        fullText,
    };
}
