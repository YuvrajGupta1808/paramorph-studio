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
 * @param commandArguments The command's arguments without its flags. The repo is a name such as "core" or "paramorph-core".
 * @returns The target, or a failure that says what was wrong, also when an argument is left over.
 */
export function parsePullRequestTarget(commandArguments: readonly string[]): Result<PullRequestTarget> {
    const [repositoryName, numberText, unknownArgument] = commandArguments;
    const repository = repositoryName === undefined ? null : findRepository(repositoryName);
    if (repository === null) {
        return fail("invalid-input", `unknown repo '${repositoryName ?? ""}'`);
    }
    if (numberText === undefined || !NUMBER_PATTERN.test(numberText)) {
        return fail("invalid-input", `'${numberText ?? ""}' is not a pull request number`);
    }
    // It can be a mistyped flag. Without this, "review core 12 --dryrun" would post a real review.
    if (unknownArgument !== undefined) {
        return fail("invalid-input", `unknown argument '${unknownArgument}'`);
    }
    return succeed({ pullRequestNumber: Number(numberText), repository });
}
