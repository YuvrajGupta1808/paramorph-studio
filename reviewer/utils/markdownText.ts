import { toPrintableLine } from "./printableText.ts";

const BACKTICK = "`";
const BACKTICK_RUN_PATTERN = /`+/g;
const HTML_ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const HTML_PATTERN = /[&<>]/g;
const SPACE = " ";

/**
 * Shows untrusted text, such as a file name, as one Markdown code span, so GitHub reads none
 * of it as HTML or Markdown.
 * @param text The text. Line breaks and other control characters become "?" first, because a
 *     line break could end the span and start a block of HTML.
 * @returns The code span, fenced by more backticks than any run inside the text.
 */
export function toInlineCode(text: string): string {
    const line = toPrintableLine(text);
    const longestRun = Math.max(0, ...[...line.matchAll(BACKTICK_RUN_PATTERN)].map((run) => run[0].length));
    const fence = BACKTICK.repeat(longestRun + 1);
    // CommonMark strips one space at each end, so a backtick at the edge does not join the fence.
    const padding = line.startsWith(BACKTICK) || line.endsWith(BACKTICK) ? SPACE : "";
    return `${fence}${padding}${line}${padding}${fence}`;
}

/**
 * Escapes the characters that start HTML, for untrusted prose in Markdown.
 * @param text The text, such as a finding's evidence.
 * @returns The text with &, < and > as entities.
 */
export function escapeHtml(text: string): string {
    return text.replace(HTML_PATTERN, (character) => HTML_ENTITIES[character] ?? character);
}
