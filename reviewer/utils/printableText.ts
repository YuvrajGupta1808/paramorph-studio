// Control and format characters (Unicode category C) can move the cursor, erase lines or hide text.
const CONTROL_PATTERN = /\p{C}/gu;
const LINE_BREAK = "\n";
const REPLACEMENT = "?";

/**
 * Makes untrusted text safe to print as one terminal line.
 * @param text Text from a pull request, such as a file name or a title.
 * @returns The text with every control and format character shown as "?".
 */
export function toPrintableLine(text: string): string {
    return text.replace(CONTROL_PATTERN, REPLACEMENT);
}

/**
 * Makes untrusted text of several lines safe to print, keeping its line breaks.
 * @param text Text that holds pull request text, such as a review report.
 * @returns Each line cleaned with toPrintableLine.
 */
export function toPrintableText(text: string): string {
    return text.split(LINE_BREAK).map(toPrintableLine).join(LINE_BREAK);
}
