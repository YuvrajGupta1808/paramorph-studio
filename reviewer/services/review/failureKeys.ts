import type { PullRequest } from "../../models/pullRequest.ts";
import { formatFullName, type RepositoryIdentity } from "../../models/repositoryIdentity.ts";

const OVERLOAD_SUFFIX = ":overloaded";

/**
 * Names the count of failed attempts at one head commit of a pull request. A new head commit starts a new count, a moved
 * target branch does not.
 * @param repository The pull request's repo.
 * @param pullRequest The pull request.
 * @returns The key in the ledger.
 */
export function buildAttemptKey(repository: RepositoryIdentity, { headCommitId, number }: PullRequest): string {
    return `${formatFullName(repository)}#${number}@${headCommitId}`;
}

/**
 * Names the count of overloads at one head commit of a pull request.
 * @param repository The pull request's repo.
 * @param pullRequest The pull request.
 * @returns The key in the ledger.
 */
export function buildOverloadKey(repository: RepositoryIdentity, pullRequest: PullRequest): string {
    return `${buildAttemptKey(repository, pullRequest)}${OVERLOAD_SUFFIX}`;
}

/**
 * Tells the two kinds of count apart.
 * @param failureKey A key in the ledger.
 * @returns True when it counts overloads, false when it counts failed attempts.
 */
export function isOverloadKey(failureKey: string): boolean {
    return failureKey.endsWith(OVERLOAD_SUFFIX);
}
