import type { Finding, FindingSeverity, UnjudgedArea } from "../../models/finding.ts";
import type { ReviewDecision } from "../../models/reviewDecision.ts";
import { toInlineCode } from "../../utils/markdownText.ts";
import { maskSecretsInName } from "../../utils/maskSecrets.ts";

/** Why a review may pass without the usual look. */
export type ReviewExemption = "release-of-passed-work" | "standards-copy";

/** Everything the decision reads. It never reads anything Claude says about passing. */
export interface DecisionInput {
    changedLineCount: number;
    exemption: ReviewExemption | null;
    findings: Finding[];
    notJudged: UnjudgedArea[];
    pipelineState: "failed" | "passed";
    /** Changed protected paths, without those that are exact copies of the standards. */
    protectedPaths: string[];
}

/** Past this many changed lines, a person reviews the change. */
export const CHANGED_LINES_LIMIT = 3000;

/** The check's title when CI failed. A poll reads it to review again once CI passes on the same commit. */
export const PIPELINE_FAILED_HEADLINE = "Changes requested: ci / passed failed";

const EXEMPTION_REASONS: Readonly<Record<ReviewExemption, string>> = {
    "release-of-passed-work": "Every commit came from a pull request that passed this check.",
    "standards-copy": "Every changed file is an exact copy of the standards on paramorph-studio's main.",
};

function requestChanges(headline: string, reasons: string[]): ReviewDecision {
    return { checkConclusion: "failure", headline, reasons, reviewEvent: "REQUEST_CHANGES" };
}

function countOf(findings: Finding[], severity: FindingSeverity): number {
    return findings.filter((finding) => finding.severity === severity).length;
}

// Only critical findings and warnings request changes, so suggestions are not counted here.
function countSevereFindings(findings: Finding[]): string {
    const criticalCount = countOf(findings, "critical");
    const warningCount = countOf(findings, "warning");
    const counts: string[] = [];
    if (criticalCount > 0) {
        counts.push(`${criticalCount} critical`);
    }
    if (warningCount > 0) {
        counts.push(`${warningCount} ${warningCount === 1 ? "warning" : "warnings"}`);
    }
    return counts.join(", ");
}

function waitingReasons(input: DecisionInput): string[] {
    const reasons: string[] = [];
    if (input.protectedPaths.length > 0) {
        // File names come from the pull request: each is masked on its own and shown as code, so
        // GitHub reads none of them as HTML and a key header in one cannot mask the names after it.
        const names = input.protectedPaths.map((path) => toInlineCode(maskSecretsInName(path)));
        reasons.push(`It changes protected files: ${names.join(", ")}.`);
    }
    if (input.changedLineCount > CHANGED_LINES_LIMIT) {
        reasons.push(`It changes ${input.changedLineCount} lines, over the ${CHANGED_LINES_LIMIT}-line limit.`);
    }
    if (input.notJudged.length > 0) {
        reasons.push(`Claude could not judge ${input.notJudged.length} part(s) of it.`);
    }
    return reasons;
}

/**
 * Turns the facts of one review into its result, in a fixed order: a failed CI, a critical finding
 * or a warning requests changes; an exemption passes; a protected file, a large change or anything
 * not judged waits for the owner; everything else passes, also with suggestions.
 * @param input The facts.
 * @returns The review to post and the check's result. Never neutral or skipped.
 */
export function decideReview(input: DecisionInput): ReviewDecision {
    if (input.pipelineState === "failed") {
        return requestChanges(PIPELINE_FAILED_HEADLINE, ["The CI run on this commit failed."]);
    }
    const severeFindings = countSevereFindings(input.findings);
    if (severeFindings !== "") {
        return requestChanges(`Changes requested: ${severeFindings}`, ["Critical findings and warnings request changes."]);
    }
    if (input.exemption !== null) {
        return { checkConclusion: "success", headline: "Approved", reasons: [EXEMPTION_REASONS[input.exemption]], reviewEvent: "APPROVE" };
    }
    const reasons = waitingReasons(input);
    if (reasons.length > 0) {
        return { checkConclusion: "action_required", headline: "Waiting for the owner", reasons, reviewEvent: "COMMENT" };
    }
    return { checkConclusion: "success", headline: "Approved", reasons: ["No critical findings and no warnings, and nothing needs the owner."], reviewEvent: "APPROVE" };
}
