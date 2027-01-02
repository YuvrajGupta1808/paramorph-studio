import type { Finding } from "../../models/finding.ts";
import type { PullRequestFile } from "../../models/pullRequest.ts";
import type { CommentPlace } from "../../models/reviewGateway.ts";
import { readCommentableLines } from "./commentableLines.ts";

/** A finding, and the line its thread stands on. */
export interface PlacedFinding {
    finding: Finding;
    place: CommentPlace;
}

function listPlaces({ patch, path }: PullRequestFile): CommentPlace[] {
    if (patch === null) {
        return [];
    }
    const { left, right } = readCommentableLines(patch);
    // Only a file without any new line, such as a deleted one, takes comments on its old lines.
    return right.size > 0 ? [...right].map((line) => ({ line, path, side: "RIGHT" })) : [...left].map((line) => ({ line, path, side: "LEFT" }));
}

// Of two places that are equally near, the upper one wins, because the sort keeps their order.
function findNearest(places: readonly CommentPlace[], line: number | null): CommentPlace | undefined {
    return line === null ? places[0] : places.toSorted((one, other) => Math.abs(one.line - line) - Math.abs(other.line - line))[0];
}

/**
 * Finds a line for each finding that GitHub accepts a comment on: its own, else the nearest one in
 * its file, else the first one of the change.
 * @param findings The findings, in any order. The result keeps it.
 * @param changedFiles GitHub's own file list. The job folder's diff shows a renamed file as all new lines, which GitHub would refuse.
 * @returns Every finding with its place, or an empty list when no line of the change can hold a comment.
 */
export function placeFindings(findings: readonly Finding[], changedFiles: readonly PullRequestFile[]): PlacedFinding[] {
    const places = changedFiles.flatMap(listPlaces);
    const [firstPlace] = places;
    if (firstPlace === undefined) {
        return [];
    }
    return findings.map((finding) => {
        const placesInFile = places.filter(({ path }) => path === finding.file);
        return { finding, place: findNearest(placesInFile, finding.line) ?? firstPlace };
    });
}
