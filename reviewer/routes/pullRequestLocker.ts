import { pullRequestNameOf, type RepositoryIdentity } from "../models/repositoryIdentity.ts";
import type { PullRequestLocker } from "../services/review/reviewPullRequest.ts";
import { fail } from "../utils/result.ts";
import { pullRequestLockFileFor } from "../utils/reviewerPaths.ts";
import type { CommandContext } from "./commandContext.ts";

/**
 * Builds what takes the lock of a pull request in one repo.
 * @param context The command context, for the lock files.
 * @param repository The repo.
 * @returns The locker. Its failure names the pull request.
 */
export function pullRequestLockerFor(context: CommandContext, repository: RepositoryIdentity): PullRequestLocker {
    return async (pullRequestNumber) => {
        const lock = await context.takeFileLock(pullRequestLockFileFor(context.paths, repository, pullRequestNumber));
        return lock.isOk ? lock : fail(lock.error.category, `cannot lock ${pullRequestNameOf(repository, pullRequestNumber)}: ${lock.error.message}`);
    };
}
