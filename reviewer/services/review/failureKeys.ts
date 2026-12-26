import type { PullRequestSnapshot } from "../../models/pullRequest.ts";
import { fullNameOf, type RepositoryIdentity } from "../../models/repositoryIdentity.ts";

const OVERLOAD_SUFFIX = ":overloaded";

/**
 * Names the count of failed attempts at one review. A new head commit or a moved target branch starts a new count.
 * @param repository The pull request's repo.
 * @param snapshot The pull request, with the target branch's commit.
 * @returns The key in the ledger.
 */
export function attemptKeyOf(repository: RepositoryIdentity, { baseCommitId, pullRequest }: PullRequestSnapshot): string {
    return `${fullNameOf(repository)}#${pullRequest.number}@${pullRequest.headCommitId}:${baseCommitId}`;
}

/**
 * Names the count of overloads at one head commit. Only a new head commit starts a new count.
 * @param repository The pull request's repo.
 * @param snapshot The pull request.
 * @returns The key in the ledger.
 */
export function overloadKeyOf(repository: RepositoryIdentity, { pullRequest }: PullRequestSnapshot): string {
    return `${fullNameOf(repository)}#${pullRequest.number}@${pullRequest.headCommitId}${OVERLOAD_SUFFIX}`;
}

/**
 * Tells the two kinds of count apart.
 * @param failureKey A key in the ledger.
 * @returns True when it counts overloads, false when it counts failed attempts.
 */
export function isOverloadKey(failureKey: string): boolean {
    return failureKey.endsWith(OVERLOAD_SUFFIX);
}
