import type { PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { parseCheckMarker } from "./checkMarker.ts";
import { PIPELINE_FAILED_HEADLINE } from "./decideReview.ts";

/** The check's title when the pull request was closed during its review. It tells a later run to review again if it is reopened. */
export const CLOSED_TITLE = "The pull request was closed during its review";

/**
 * Says whether a head commit needs a review now: it has no finished check for the target
 * branch's current tip, its check failed on a CI run that has since been redone, or its pull
 * request was closed during the last review. A check the owner accepted needs none, even when the target branch moved.
 * @param snapshot The pull request and its target branch's tip.
 * @param gateway GitHub.
 * @returns True to review it, or a failure when the check or the CI result cannot be read.
 */
export async function needsReview({ baseCommitId, pullRequest }: PullRequestSnapshot, gateway: ReviewGateway): Promise<Result<boolean>> {
    const latest = await gateway.readLatestReviewerCheck(pullRequest.headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    if (latest.value === null || !latest.value.isCompleted || latest.value.title === CLOSED_TITLE) {
        return succeed(true);
    }
    const marker = parseCheckMarker(latest.value.externalId);
    if (marker?.isAccepted === true && latest.value.conclusion === "success") {
        return succeed(false);
    }
    // CI can run again on the same commit, after a re-run or an edited title, so a failure is not final.
    if (latest.value.title === PIPELINE_FAILED_HEADLINE) {
        const pipelineState = await gateway.readPipelineState(pullRequest.headCommitId);
        if (!pipelineState.isOk) {
            return pipelineState;
        }
        if (pipelineState.value !== "failed") {
            return succeed(true);
        }
    }
    return succeed(marker === null || marker.baseCommitId !== baseCommitId);
}
