import type { PullRequest, PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import { fullNameOf } from "../../models/repositoryIdentity.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { type Logger, logIfFailed } from "../../utils/logger.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { needsReview } from "./needsReview.ts";
import { type CommitLocker, type ReviewOutcome, reviewPullRequest, type ReviewServices } from "./reviewPullRequest.ts";

/** What one poll uses. */
export interface PollServices {
    clock: Clock;
    commitLockerFor: (repository: RepositoryIdentity) => CommitLocker;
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

function logOutcome(logger: Logger, name: string, outcome: ReviewOutcome): void {
    if (outcome.kind === "locked") {
        // A lock that another run holds is no error, but one whose file cannot be used is.
        const level = outcome.error.category === "held" ? "info" : "error";
        logger[level](`${name}: not reviewed: ${outcome.error.message}`);
    } else if (outcome.kind !== "not-needed" || outcome.hasStarted) {
        // Most pull requests of a poll need no review, and a line for each would hide the rest.
        logger.info(`${name}: ${outcome.kind}`);
    }
}

// Returns false when Claude's plan limit was reached.
async function pollPullRequest(repository: RepositoryIdentity, pullRequestNumber: number, gateway: ReviewGateway, services: PollServices): Promise<boolean> {
    // The list can be older than a push, a review or an accept by hand, so the review asks with the copy it reads itself.
    const isNeeded = async (snapshot: PullRequestSnapshot) => (isPolledPullRequest(snapshot.pullRequest, repository) ? needsReview(snapshot, gateway) : succeed(false));
    const lockCommit = services.commitLockerFor(repository);
    const outcome = await reviewPullRequest({ isDryRun: false, isNeeded, lockCommit, pullRequestNumber }, services.reviewServicesFor(gateway));
    logOutcome(services.logger, `${repository.name}#${pullRequestNumber}`, outcome);
    return outcome.kind !== "failed" || outcome.error.category !== "plan-limit";
}

// Returns false when Claude's plan limit was reached, so the poll stops early.
async function pollRepository(repository: RepositoryIdentity, services: PollServices): Promise<boolean> {
    const gateway = services.gatewayFor(repository);
    const pullRequests = await gateway.listOpenPullRequests();
    if (!pullRequests.isOk) {
        services.logger.error(`${repository.name}: ${pullRequests.error.message}`);
        return true;
    }
    for (const { number } of pullRequests.value.filter((pull) => isPolledPullRequest(pull, repository))) {
        if (!(await pollPullRequest(repository, number, gateway, services))) {
            return false;
        }
    }
    return true;
}

/**
 * Runs one poll over every repo, unless the reviewer is paused or waiting out a plan limit.
 * @param services GitHub per repo, the state, the lock of each head commit, the clock and the logger.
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
    let summary = "polled every repo";
    for (const repository of services.repositories) {
        if (!(await pollRepository(repository, services))) {
            summary = "stopped early: Claude's plan limit was reached";
            break;
        }
    }
    logIfFailed(services.logger, await services.recordPoll(summary), "record the poll");
    return succeed(summary);
}
