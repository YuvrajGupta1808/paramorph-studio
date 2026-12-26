import type { PullRequest } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import { fullNameOf } from "../../models/repositoryIdentity.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import type { Logger } from "../../utils/logger.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { parseCheckMarker } from "./checkMarker.ts";
import { PIPELINE_FAILED_HEADLINE } from "./decideReview.ts";
import { CLOSED_TITLE, reviewPullRequest, type ReviewServices } from "./reviewPullRequest.ts";

/** What one poll uses. */
export interface PollServices {
    clock: Clock;
    gatewayFor: (repository: RepositoryIdentity) => ReviewGateway;
    loadState: () => Promise<Result<ReviewerState>>;
    logger: Logger;
    recordPoll: (summary: string) => Promise<Result<void>>;
    repositories: readonly RepositoryIdentity[];
    reviewServicesFor: (gateway: ReviewGateway) => ReviewServices;
}

const REVIEWED_BRANCHES: readonly string[] = ["develop", "main"];

/**
 * Says whether a poll takes a pull request: open, not a draft, into develop or main, from a
 * branch in the same repo. Forks wait until the owner runs review on them.
 * @param pullRequest The pull request.
 * @param repository The repo it was listed in.
 * @returns True when the poll reviews it.
 */
export function isPolledPullRequest(pullRequest: PullRequest, repository: RepositoryIdentity): boolean {
    const fullName = fullNameOf(repository);
    return (
        pullRequest.isOpen &&
        !pullRequest.isDraft &&
        REVIEWED_BRANCHES.includes(pullRequest.baseBranch) &&
        pullRequest.baseRepository === fullName &&
        pullRequest.headRepository === fullName
    );
}

/**
 * Says whether a head commit needs a review now: it has no finished check for the target
 * branch's current tip, its check failed on a CI run that has since been redone, or its pull
 * request was closed during the last review. A check the owner accepted stands until the head moves.
 * @param pullRequest The pull request.
 * @param gateway GitHub.
 * @returns True to review it.
 */
export async function needsReview(pullRequest: PullRequest, gateway: ReviewGateway): Promise<Result<boolean>> {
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
    const baseCommitId = await gateway.readBranchHead(pullRequest.baseBranch);
    if (!baseCommitId.isOk) {
        return baseCommitId;
    }
    return succeed(marker === null || marker.baseCommitId !== baseCommitId.value);
}

// Returns false when Claude's plan limit was reached, so the poll stops early.
async function pollRepository(repository: RepositoryIdentity, services: PollServices): Promise<boolean> {
    const gateway = services.gatewayFor(repository);
    const pullRequests = await gateway.listOpenPullRequests();
    if (!pullRequests.isOk) {
        services.logger.error(`${repository.name}: ${pullRequests.error.message}`);
        return true;
    }
    for (const pullRequest of pullRequests.value.filter((pull) => isPolledPullRequest(pull, repository))) {
        const isNeeded = await needsReview(pullRequest, gateway);
        if (!isNeeded.isOk) {
            services.logger.error(`${repository.name}#${pullRequest.number}: ${isNeeded.error.message}`);
            continue;
        }
        if (!isNeeded.value) {
            continue;
        }
        const outcome = await reviewPullRequest({ isDryRun: false, pullRequestNumber: pullRequest.number }, services.reviewServicesFor(gateway));
        services.logger.info(`${repository.name}#${pullRequest.number}: ${outcome.kind}`);
        if (outcome.kind === "failed" && outcome.error.category === "plan-limit") {
            return false;
        }
    }
    return true;
}

async function recordPoll(services: PollServices, summary: string): Promise<void> {
    const recorded = await services.recordPoll(summary);
    if (!recorded.isOk) {
        services.logger.error(`the poll was not recorded: ${recorded.error.message}`);
    }
}

/**
 * Runs one poll over every repo, unless the reviewer is paused or waiting out a plan limit.
 * @param services GitHub per repo, the state, the clock and the logger.
 * @returns A one-line summary of what the poll did, or a failure when the state cannot be read. Then it reviewed nothing.
 */
export async function pollRepositories(services: PollServices): Promise<Result<string>> {
    const state = await services.loadState();
    if (!state.isOk) {
        return state;
    }
    if (state.value.paused) {
        return succeed("not polled: the reviewer is paused");
    }
    const limitedUntil = state.value.limitedUntil;
    if (limitedUntil !== null && Date.parse(limitedUntil) > services.clock.now().getTime()) {
        return succeed(`not polled: waiting for Claude's plan limit until ${limitedUntil}`);
    }
    for (const repository of services.repositories) {
        if (!(await pollRepository(repository, services))) {
            await recordPoll(services, "stopped early: Claude's plan limit was reached");
            return succeed("stopped early: Claude's plan limit was reached");
        }
    }
    await recordPoll(services, "polled every repo");
    return succeed("polled every repo");
}
