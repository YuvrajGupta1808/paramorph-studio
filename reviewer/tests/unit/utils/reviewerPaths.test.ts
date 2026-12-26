import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewerPathsFor } from "../../../utils/reviewerPaths.ts";

const APPLICATION_DIRECTORY = "/home/ada/Library/Application Support/claude-reviewer";

test("every lock lives where the README tells the owner to look", () => {
    const paths = reviewerPathsFor("/home/ada");

    const lockFiles = [paths.lockFile, paths.stateLockFile];

    assert.deepEqual(lockFiles, [`${APPLICATION_DIRECTORY}/run.lock`, `${APPLICATION_DIRECTORY}/state.lock`]);
});
