/** One GitHub repo the reviewer works on. */
export interface RepositoryIdentity {
    /** True for the fork of Chili3D, which keeps its own .editorconfig and .gitignore. */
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
export function fullNameOf(repository: RepositoryIdentity): string {
    return `${repository.owner}/${repository.name}`;
}
