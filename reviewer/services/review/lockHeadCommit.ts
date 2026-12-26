import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReleaseLock } from "../../utils/fileLock.ts";
import { fail, type Result } from "../../utils/result.ts";

/** Takes the lock of a head commit: two pull requests with the same one share its check. */
export type CommitLocker = (commitId: string) => Promise<Result<ReleaseLock>>;

/**
 * Takes the lock of a head commit for a review or an accept.
 * @param lockCommit Takes the lock.
 * @param repository The repo, for the message.
 * @param commitId The head commit.
 * @returns A function that releases the lock, or a failure whose message names the repo and the commit.
 */
export async function lockHeadCommit(lockCommit: CommitLocker, repository: RepositoryIdentity, commitId: string): Promise<Result<ReleaseLock>> {
    const lock = await lockCommit(commitId);
    return lock.isOk ? lock : fail(lock.error.category, `head commit ${commitId} of ${repository.name} is locked: ${lock.error.message}`);
}
