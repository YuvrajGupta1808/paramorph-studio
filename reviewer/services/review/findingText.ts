import type { Finding, FindingSeverity } from "../../models/finding.ts";
import { escapeMarkdown } from "../../utils/markdownText.ts";
import { maskSecrets } from "../../utils/maskSecrets.ts";
import { toPrintableLine } from "../../utils/printableText.ts";

/** The sign of each severity, before a finding and before a count of them. */
export const SEVERITY_SIGNS: Readonly<Record<FindingSeverity, string>> = { critical: "🔴", suggestion: "💡", warning: "🟡" };

const SEVERITY_LABELS: Readonly<Record<FindingSeverity, string>> = {
    critical: `${SEVERITY_SIGNS.critical} Critical`,
    suggestion: `${SEVERITY_SIGNS.suggestion} Suggestion`,
    warning: `${SEVERITY_SIGNS.warning} Warning`,
};

/**
 * Makes one piece of Claude's prose safe to post, because it quotes the pull request.
 * @param text The text of one field.
 * @returns The text on one line, with secrets masked, and with HTML, links from brackets, web addresses,
 *     images, emphasis and tables as plain text. A mark at the start, such as "#" or "-", still opens a heading or
 *     a list, so the caller puts words of its own in front. GitHub still draws a few things: see escapeMarkdown.
 */
export function quoteProse(text: string): string {
    // Masking comes first, before any other step can split a secret in two.
    const line = maskSecrets(text).replace(/\s+/g, " ").trim();
    return escapeMarkdown(toPrintableLine(line).replaceAll("`", "'"));
}

/**
 * Writes one finding as people see it. Severity and category come from fixed lists, the rest is Claude's prose.
 * @param finding The finding.
 * @returns The severity, category and title, then the issue, the rule if one is broken, and the fix, without the place.
 */
export function writeFinding(finding: Finding): string {
    const paragraphs = [
        `${SEVERITY_LABELS[finding.severity]} (${finding.category}) - ${quoteProse(finding.title)}`,
        `Issue: ${quoteProse(finding.issue)}`,
        ...(finding.rule === null ? [] : [`Rule: ${quoteProse(finding.rule)}`]),
        `Fix: ${quoteProse(finding.fix)}`,
    ];
    return paragraphs.join("\n\n");
}
