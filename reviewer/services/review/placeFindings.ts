import type { Finding } from "../../models/finding.ts";
import type { PullRequestFile } from "../../models/pullRequest.ts";
import { readCommentableLines } from "./commentableLines.ts";

/** The side of the diff a comment sits on, as GitHub names it: LEFT is the old file, RIGHT the new one. */
export type DiffSide = "LEFT" | "RIGHT";

/** A finding that a comment on its own line can hold. */
export interface InlineFinding {
    finding: Finding;
    side: DiffSide;
}

/** Every finding of a review, each in exactly one of the two lists. */
export interface PlacedFindings {
    /** On a line that the diff shows. */
    inline: InlineFinding[];
    /** Without such a line. */
    mainComment: Finding[];
}

const DELETED_STATUS = "removed";

// Returns null when GitHub would refuse a comment on the finding's line.
function chooseSide(finding: Finding, files: ReadonlyMap<string, PullRequestFile>): DiffSide | null {
    if (finding.file === null || finding.line === null) {
        return null;
    }
    const file = files.get(finding.file);
    if (file === undefined || file.patch === null) {
        return null;
    }
    const lines = readCommentableLines(file.patch);
    if (file.status === DELETED_STATUS) {
        return lines.left.has(finding.line) ? "LEFT" : null;
    }
    return lines.right.has(finding.line) ? "RIGHT" : null;
}

/**
 * Decides for each finding whether a comment can sit on its line. A finding is never moved to a
 * line near its own, because it would then blame the wrong text.
 * @param findings The findings, in any order. Each list keeps it.
 * @param changedFiles GitHub's own file list. The job folder's diff shows a renamed file as all new lines, which GitHub would refuse.
 * @returns The findings GitHub accepts on their line, and the rest for the main comment.
 */
export function placeFindings(findings: readonly Finding[], changedFiles: readonly PullRequestFile[]): PlacedFindings {
    const files = new Map(changedFiles.map((file) => [file.path, file]));
    const placed: PlacedFindings = { inline: [], mainComment: [] };
    for (const finding of findings) {
        const side = chooseSide(finding, files);
        if (side === null) {
            placed.mainComment.push(finding);
            continue;
        }
        placed.inline.push({ finding, side });
    }
    return placed;
}
