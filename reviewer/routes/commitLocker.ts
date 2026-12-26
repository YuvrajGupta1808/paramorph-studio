import type { RepositoryIdentity } from "../models/repositoryIdentity.ts";
import type { CommitLocker } from "../services/review/reviewPullRequest.ts";
import { fail } from "../utils/result.ts";
import { commitLockFileFor } from "../utils/reviewerPaths.ts";
import type { CommandContext } from "./commandContext.ts";

/**
 * Builds what takes the lock of a head commit in one repo.
 * @param context The command context, for the lock files.
 * @param repository The repo.
 * @returns The locker. Its failure names the repo and the commit.
 */
export function commitLockerFor(context: CommandContext, repository: RepositoryIdentity): CommitLocker {
    return async (commitId) => {
        const lock = await context.takeFileLock(commitLockFileFor(context.paths, repository, commitId));
        return lock.isOk ? lock : fail(lock.error.category, `cannot lock head commit ${commitId} of ${repository.name}: ${lock.error.message}`);
    };
}
