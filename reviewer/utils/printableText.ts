// Control and format characters (Unicode category C) can move the cursor, erase lines or hide text.
const CONTROL_PATTERN = /\p{C}/gu;
const REPLACEMENT = "?";

/**
 * Makes untrusted text safe to print as one terminal line.
 * @param text Text from a pull request, such as a file name or a title.
 * @returns The text with every control and format character shown as "?".
 */
export function toPrintableLine(text: string): string {
    return text.replace(CONTROL_PATTERN, REPLACEMENT);
}
