import { findRepository } from "../models/paramorphRepositories.ts";
import type { RepositoryIdentity } from "../models/repositoryIdentity.ts";
import { fail, type Result, succeed } from "../utils/result.ts";

/** The repo and pull request number a command names. */
export interface PullRequestTarget {
    pullRequestNumber: number;
    repository: RepositoryIdentity;
}

const NUMBER_PATTERN = /^[1-9][0-9]{0,8}$/;

/**
 * Reads "<repo> <number>" from a command line.
 * @param repositoryName Such as "core" or "paramorph-core".
 * @param numberText The pull request's number.
 * @returns The target, or a failure that says what was wrong.
 */
export function parsePullRequestTarget(repositoryName: string | undefined, numberText: string | undefined): Result<PullRequestTarget> {
    const repository = repositoryName === undefined ? null : findRepository(repositoryName);
    if (repository === null) {
        return fail("invalid-input", `unknown repo '${repositoryName ?? ""}'`);
    }
    if (numberText === undefined || !NUMBER_PATTERN.test(numberText)) {
        return fail("invalid-input", `'${numberText ?? ""}' is not a pull request number`);
    }
    return succeed({ pullRequestNumber: Number(numberText), repository });
}
