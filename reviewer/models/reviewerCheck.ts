/**
 * The results the reviewer may give its check. GitHub counts "neutral" and "skipped"
 * as passed, so they are left out on purpose.
 */
export type CheckConclusion = "action_required" | "failure" | "success";

/** The title and text shown on a check. */
export interface CheckOutput {
    summary: string;
    title: string;
}

/** The reviewer's check on one commit, as GitHub reports it. */
export interface ReviewerCheck {
    conclusion: string | null;
    externalId: string;
    id: number;
    isCompleted: boolean;
    title: string;
}

/** What a new check records about the review it belongs to. */
export interface CheckMarker {
    baseCommitId: string;
    isAccepted: boolean;
}
