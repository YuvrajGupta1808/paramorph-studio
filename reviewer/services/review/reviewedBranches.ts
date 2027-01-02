import { INTEGRATION_BRANCH, RELEASE_BRANCH } from "./releaseException.ts";

const REVIEWED_BRANCHES: readonly string[] = [INTEGRATION_BRANCH, RELEASE_BRANCH];

/**
 * Says whether the reviewer posts on pull requests into a branch. CI does not run for other
 * targets, and an approval of the smaller difference there could be carried over to develop.
 * @param baseBranch The pull request's target branch.
 * @returns True for develop and main.
 */
export function isReviewedBranch(baseBranch: string): boolean {
    return REVIEWED_BRANCHES.includes(baseBranch);
}
