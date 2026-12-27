import type { PullRequest, PullRequestSnapshot } from "../../models/pullRequest.ts";
import { fullNameOf, type RepositoryIdentity } from "../../models/repositoryIdentity.ts";

const OVERLOAD_SUFFIX = ":overloaded";

function headKeyOf(repository: RepositoryIdentity, { headCommitId, number }: PullRequest): string {
    return `${fullNameOf(repository)}#${number}@${headCommitId}`;
}

/**
 * Names the count of failed attempts at one review. A new head commit or a moved target branch starts a new count.
 * @param repository The pull request's repo.
 * @param snapshot The pull request, with the target branch's commit.
 * @returns The key in the ledger.
 */
export function attemptKeyOf(repository: RepositoryIdentity, { baseCommitId, pullRequest }: PullRequestSnapshot): string {
    return `${headKeyOf(repository, pullRequest)}:${baseCommitId}`;
}

/**
 * Names the count of overloads at one head commit of a pull request. A new head commit starts a new count, a moved target
 * branch does not.
 * @param repository The pull request's repo.
 * @param snapshot The pull request.
 * @returns The key in the ledger.
 */
export function overloadKeyOf(repository: RepositoryIdentity, { pullRequest }: PullRequestSnapshot): string {
    return `${headKeyOf(repository, pullRequest)}${OVERLOAD_SUFFIX}`;
}

/**
 * Tells the two kinds of count apart.
 * @param failureKey A key in the ledger.
 * @returns True when it counts overloads, false when it counts failed attempts.
 */
export function isOverloadKey(failureKey: string): boolean {
    return failureKey.endsWith(OVERLOAD_SUFFIX);
}
