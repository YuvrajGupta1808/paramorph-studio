import { toPrintableLine } from "./printableText.ts";

const HTML_ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const HTML_PATTERN = /[&<>]/g;
// CommonMark lets a backslash make any ASCII punctuation literal; HTML's own three use entities instead.
const MARKDOWN_PUNCTUATION_PATTERN = /[!"#$%'()*+,\-./:;=?@[\\\]^_`{|}~]/g;

/**
 * Shows untrusted text, such as a file name, as code that GitHub reads as neither HTML nor
 * Markdown. It is an HTML code element with every special character escaped, not a code span,
 * because GitHub stops reading a code span fenced by more than 80 backticks.
 * @param text The text. Line breaks and other control characters become "?" first, because a
 *     line break could start a block of HTML.
 * @returns The code element.
 */
export function toInlineCode(text: string): string {
    const line = toPrintableLine(text);
    // Punctuation first: escaping it after the entities would break each entity's ";".
    const escaped = escapeHtml(line.replace(MARKDOWN_PUNCTUATION_PATTERN, (character) => `\\${character}`));
    return `<code>${escaped}</code>`;
}

/**
 * Escapes the characters that start HTML, for untrusted prose in Markdown.
 * @param text The text, such as a finding's evidence.
 * @returns The text with &, < and > as entities.
 */
export function escapeHtml(text: string): string {
    return text.replace(HTML_PATTERN, (character) => HTML_ENTITIES[character] ?? character);
}
