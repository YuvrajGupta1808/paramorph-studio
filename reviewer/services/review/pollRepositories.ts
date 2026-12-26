import type { PullRequest, PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import { fullNameOf, pullRequestNameOf } from "../../models/repositoryIdentity.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { Clock } from "../../utils/clock.ts";
import { logUntakenLock } from "../../utils/fileLock.ts";
import { type Logger, logIfFailed, withName } from "../../utils/logger.ts";
import { type ErrorCategory, type Result, succeed } from "../../utils/result.ts";
import { isWaitInForce } from "../state/isWaitInForce.ts";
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
// After these failures every other review would fail the same way.
const STOP_REASONS: Partial<Record<ErrorCategory, string>> = {
    overloaded: "Claude is overloaded",
    "plan-limit": "Claude's plan limit was reached",
};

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

function logOutcome(logger: Logger, outcome: ReviewOutcome): void {
    if (outcome.kind === "locked") {
        logUntakenLock(logger, outcome.error, "not reviewed");
    } else if (outcome.kind !== "not-needed" || outcome.hasStarted) {
        // Most pull requests of a poll need no review, and a line for each would hide the rest.
        logger.info(outcome.kind);
    }
}

// Returns why the poll has to stop, or null when it goes on.
async function pollPullRequest(repository: RepositoryIdentity, pullRequestNumber: number, gateway: ReviewGateway, services: PollServices): Promise<string | null> {
    // The list can be older than a push, a review or an accept by hand, so the review asks with the copy it reads itself.
    const isNeeded = async (snapshot: PullRequestSnapshot) => (isPolledPullRequest(snapshot.pullRequest, repository) ? needsReview(snapshot, gateway) : succeed(false));
    const lockCommit = services.commitLockerFor(repository);
    const outcome = await reviewPullRequest({ isAttemptLimited: true, isDryRun: false, isNeeded, lockCommit, pullRequestNumber }, services.reviewServicesFor(gateway));
    logOutcome(withName(services.logger, pullRequestNameOf(repository, pullRequestNumber)), outcome);
    return outcome.kind === "failed" ? (STOP_REASONS[outcome.error.category] ?? null) : null;
}

// Returns why the poll has to stop, or null when it goes on with the next repo.
async function pollRepository(repository: RepositoryIdentity, services: PollServices): Promise<string | null> {
    const gateway = services.gatewayFor(repository);
    const pullRequests = await gateway.listOpenPullRequests();
    if (!pullRequests.isOk) {
        services.logger.error(`${repository.name}: ${pullRequests.error.message}`);
        return null;
    }
    for (const { number } of pullRequests.value.filter((pull) => isPolledPullRequest(pull, repository))) {
        const stopReason = await pollPullRequest(repository, number, gateway, services);
        if (stopReason !== null) {
            return stopReason;
        }
    }
    return null;
}

/**
 * Runs one poll over every repo, unless the reviewer is paused or waits for Claude.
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
    const { limitedUntil } = state.value;
    if (isWaitInForce(limitedUntil, services.clock.now())) {
        return succeed(`not polled: waiting for Claude until ${limitedUntil}`);
    }
    let summary = "polled every repo";
    for (const repository of services.repositories) {
        const stopReason = await pollRepository(repository, services);
        if (stopReason !== null) {
            summary = `stopped early: ${stopReason}`;
            break;
        }
    }
    logIfFailed(services.logger, await services.recordPoll(summary), "record the poll");
    return succeed(summary);
}
