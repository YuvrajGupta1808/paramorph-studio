import type { RepositoryIdentity } from "./repositoryIdentity.ts";

// Repeats GITHUB_OWNER and FORKED_TARGETS from standards/config.sh and the repos from .gitmodules.
// The installed copy runs outside the repos, so it cannot read them at run time.
const OWNER = "YuvrajGupta1808";

/** The repo that holds the source of the skills that every repo loads. */
export const SKILLS_REPOSITORY: RepositoryIdentity = {
    isFork: false,
    isParent: false,
    name: "paramorph-skills",
    owner: OWNER,
};

/** The repo whose main branch holds the synced standards. */
export const STANDARDS_REPOSITORY: RepositoryIdentity = {
    isFork: false,
    isParent: true,
    name: "paramorph-studio",
    owner: OWNER,
};

/**
 * Every repo the reviewer polls. A repo that is not listed here gets no review.
 * A repo goes on this list before it goes in .gitmodules, so that its first pull requests get
 * reviewed.
 */
export const PARAMORPH_REPOSITORIES: readonly RepositoryIdentity[] = [
    { isFork: false, isParent: false, name: "paramorph-agent-create", owner: OWNER },
    { isFork: false, isParent: false, name: "paramorph-agent-rebuild", owner: OWNER },
    { isFork: true, isParent: false, name: "paramorph-app", owner: OWNER },
    { isFork: false, isParent: false, name: "paramorph-checker", owner: OWNER },
    { isFork: false, isParent: false, name: "paramorph-core", owner: OWNER },
    { isFork: false, isParent: false, name: "paramorph-identity", owner: OWNER },
    { isFork: false, isParent: false, name: "paramorph-infra", owner: OWNER },
    { isFork: false, isParent: false, name: "paramorph-server", owner: OWNER },
    SKILLS_REPOSITORY,
    STANDARDS_REPOSITORY,
];

const NAME_PREFIX = "paramorph-";
const PARENT_ALIASES: readonly string[] = [".", "studio"];

/**
 * Finds a repo by its GitHub name or its folder in paramorph-studio.
 * @param name Such as "paramorph-core", "core" or "studio".
 * @returns The repo, or null when the reviewer does not poll a repo with that name.
 */
export function findRepository(name: string): RepositoryIdentity | null {
    const fullName = PARENT_ALIASES.includes(name) ? STANDARDS_REPOSITORY.name : name;
    const prefixed = fullName.startsWith(NAME_PREFIX) ? fullName : `${NAME_PREFIX}${fullName}`;
    return PARAMORPH_REPOSITORIES.find((repository) => repository.name === prefixed) ?? null;
}
