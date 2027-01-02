import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPullRequestLockPath, buildReviewerPaths } from "../../../utils/reviewerPaths.ts";
import { aRepository } from "../../fakes/builders.ts";

const APPLICATION_DIRECTORY = "/home/ada/Library/Application Support/claude-reviewer";

test("the short command lives outside the reviewer's own folder", () => {
    assert.equal(buildReviewerPaths("/home/ada").commandFile, "/home/ada/.local/bin/claude-reviewer");
});

test("every lock lives where the README tells the owner to look", () => {
    const paths = buildReviewerPaths("/home/ada");

    const lockFiles = [paths.lockFile, paths.stateLockFile, buildPullRequestLockPath(paths, aRepository(), 12), paths.sealedMachineLockFile];

    assert.deepEqual(lockFiles, [
        `${APPLICATION_DIRECTORY}/run.lock`,
        `${APPLICATION_DIRECTORY}/state.lock`,
        `${APPLICATION_DIRECTORY}/locks/paramorph-core-12.lock`,
        `${APPLICATION_DIRECTORY}/locks/sealed-machine.lock`,
    ]);
});
