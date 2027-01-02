/** One GitHub repo the reviewer works on. */
export interface RepositoryIdentity {
    /** True for the fork of Chili3D, which keeps its own .editorconfig, .gitignore and LICENSE. */
    isFork: boolean;
    /** True for paramorph-studio, which keeps its own workflow files. */
    isParent: boolean;
    name: string;
    owner: string;
}

/**
 * Gives a repo's owner/name form.
 * @param repository The repo.
 * @returns "owner/name".
 */
export function formatFullName(repository: RepositoryIdentity): string {
    return `${repository.owner}/${repository.name}`;
}

/**
 * Names a pull request the way the log does.
 * @param repository The repo.
 * @param pullRequestNumber The number of the pull request.
 * @returns The name, for example paramorph-core#12.
 */
export function formatPullRequestName(repository: RepositoryIdentity, pullRequestNumber: number): string {
    return `${repository.name}#${pullRequestNumber}`;
}
