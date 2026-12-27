import { toPrintableLine } from "./printableText.ts";

const HTML_ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const HTML_PATTERN = /[&<>]/g;
// What draws links from brackets, images, emphasis, strikethrough and tables inside a line, and the ":" of "://" and
// the "." of "www.", which make GitHub link an address: there, a backslash before "_" would lead to a wrong page.
// Prose keeps its other punctuation readable.
const MARKDOWN_INLINE_PATTERN = /[!*[\\\]_|~]|:(?=\/\/)|(?<=www)\./gi;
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
 * Escapes untrusted prose, so that GitHub draws no HTML, link from brackets, image, emphasis or table from it. A
 * web address stays whole and is no link. An e-mail address, a mention and a reference such as #12 or issues/12
 * still become links, an emoji code such as :octocat: a picture, and text between two "$" a formula.
 * @param text One line of text without backticks, such as a finding's title. The caller puts words of
 *     its own in front, because a mark at the start of a line could still open a heading or a list.
 * @returns The text with HTML's characters as entities, and a backslash before each Markdown mark and where a web address would become a link.
 */
export function escapeMarkdown(text: string): string {
    return escapeHtml(text).replace(MARKDOWN_INLINE_PATTERN, (character) => `\\${character}`);
}

/**
 * Escapes the characters that start HTML, for untrusted text in Markdown.
 * @param text The text, such as a branch name.
 * @returns The text with &, < and > as entities.
 */
export function escapeHtml(text: string): string {
    return text.replace(HTML_PATTERN, (character) => HTML_ENTITIES[character] ?? character);
}
