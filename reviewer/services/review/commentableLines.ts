/** The line numbers of one file that GitHub accepts a comment on. */
export interface CommentableLines {
    /** Removed lines, numbered as in the old file. */
    left: ReadonlySet<number>;
    /** Added and unchanged lines, numbered as in the new file. */
    right: ReadonlySet<number>;
}

const ADDED_LINE_MARK = "+";
// Git leaves a count out when it is 1. Only where the hunk starts matters here.
const HUNK_HEADER_PATTERN = /^@@ -(?<oldStart>\d+)(?:,\d+)? \+(?<newStart>\d+)(?:,\d+)? @@/;
const LINE_BREAK = "\n";
const REMOVED_LINE_MARK = "-";
const UNCHANGED_LINE_MARK = " ";

/**
 * Works out which lines a review comment can sit on.
 * @param patch The patch of one file as GitHub's file list gives it: hunks only, without the file's header lines.
 * @returns The lines inside the hunks. GitHub refuses a comment on any other line.
 */
export function readCommentableLines(patch: string): CommentableLines {
    const left = new Set<number>();
    const right = new Set<number>();
    let oldLineNumber = 0;
    let newLineNumber = 0;
    for (const text of patch.split(LINE_BREAK)) {
        const header = HUNK_HEADER_PATTERN.exec(text);
        if (header !== null) {
            oldLineNumber = Number(header.groups?.oldStart);
            newLineNumber = Number(header.groups?.newStart);
            continue;
        }
        // The first character alone says what a line is: "+++ x" is an added line that holds "++ x".
        switch (text[0]) {
            case ADDED_LINE_MARK:
                right.add(newLineNumber);
                newLineNumber += 1;
                break;
            case REMOVED_LINE_MARK:
                left.add(oldLineNumber);
                oldLineNumber += 1;
                break;
            case UNCHANGED_LINE_MARK:
                right.add(newLineNumber);
                oldLineNumber += 1;
                newLineNumber += 1;
                break;
            default:
                // "\ No newline at end of file" is a note from git and no line of the file.
                break;
        }
    }
    return { left, right };
}
