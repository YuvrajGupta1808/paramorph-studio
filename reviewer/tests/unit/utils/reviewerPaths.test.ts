import assert from "node:assert/strict";
import { test } from "node:test";
import { commitLockFileFor, pullRequestLockFileFor, reviewerPathsFor } from "../../../utils/reviewerPaths.ts";
import { aRepository, HEAD_COMMIT } from "../../fakes/builders.ts";

const APPLICATION_DIRECTORY = "/home/ada/Library/Application Support/claude-reviewer";

test("every lock lives where the README tells the owner to look", () => {
    const paths = reviewerPathsFor("/home/ada");
    const repository = aRepository();

    const lockFiles = [paths.lockFile, paths.stateLockFile, pullRequestLockFileFor(paths, repository, 12), commitLockFileFor(paths, repository, HEAD_COMMIT)];

    assert.deepEqual(lockFiles, [
        `${APPLICATION_DIRECTORY}/run.lock`,
        `${APPLICATION_DIRECTORY}/state.lock`,
        `${APPLICATION_DIRECTORY}/locks/paramorph-core-12.lock`,
        `${APPLICATION_DIRECTORY}/locks/paramorph-core-${HEAD_COMMIT}.lock`,
    ]);
});
