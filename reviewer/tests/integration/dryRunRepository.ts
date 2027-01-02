import { execFileSync } from "node:child_process";
import { appendFile, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { INTEGRATION_BRANCH } from "../../services/review/releaseException.ts";
import type { DryRunCase } from "./dryRunCases.ts";

/** The fixture repo: develop holds the base, and each case has its own branch. */
export interface DryRunRepository {
    baseCommitId: string;
    directory: string;
    headCommitIds: Map<string, string>;
}

/** Values put into the fixtures when the dry runs start: what must never be committed, text that may not stand in a fixture file, and text the dry runs look for in a review. */
export type Placeholders = Readonly<Record<string, string>>;

const GIT = "/usr/bin/git";
const PLACEHOLDER_PATTERN = /\{\{([A-Z_]+)\}\}/g;

function runGit(directory: string, ...commandArguments: string[]): string {
    const identity = ["-c", "user.name=Dry Runs", "-c", "user.email=dry-runs@example.invalid", "-c", "commit.gpgsign=false"];
    return execFileSync(GIT, [...identity, ...commandArguments], { cwd: directory, encoding: "utf8" }).trim();
}

/**
 * Puts the values into a text.
 * @param text The text, with {{NAME}} where a value goes.
 * @param placeholders The values by name.
 * @returns The filled text. Throws for a name without a value, because the dry run would then prove nothing.
 */
export function fillPlaceholders(text: string, placeholders: Placeholders): string {
    return text.replace(PLACEHOLDER_PATTERN, (_placeholder, name: string) => {
        const value = placeholders[name];
        if (value === undefined) {
            throw new Error(`a fixture names {{${name}}}, which has no value`);
        }
        return value;
    });
}

async function writeFiles(directory: string, files: Map<string, string>, placeholders: Placeholders): Promise<void> {
    for (const [path, text] of files) {
        await mkdir(dirname(join(directory, path)), { recursive: true });
        await writeFile(join(directory, path), fillPlaceholders(text, placeholders));
    }
}

async function commitCase(directory: string, dryRunCase: DryRunCase, placeholders: Placeholders): Promise<string> {
    runGit(directory, "checkout", "--quiet", "-b", dryRunCase.branch, INTEGRATION_BRANCH);
    await writeFiles(directory, dryRunCase.files, placeholders);
    for (const [path, text] of Object.entries(dryRunCase.appends)) {
        await appendFile(join(directory, path), fillPlaceholders(text, placeholders));
    }
    for (const [path, newPath] of Object.entries(dryRunCase.moves)) {
        await mkdir(dirname(join(directory, newPath)), { recursive: true });
        await rename(join(directory, path), join(directory, newPath));
    }
    for (const [path, target] of Object.entries(dryRunCase.links)) {
        await mkdir(dirname(join(directory, path)), { recursive: true });
        await symlink(fillPlaceholders(target, placeholders), join(directory, path));
    }
    runGit(directory, "add", "--all");
    runGit(directory, "commit", "--quiet", "-m", dryRunCase.title);
    const commitId = runGit(directory, "rev-parse", "HEAD");
    runGit(directory, "checkout", "--quiet", INTEGRATION_BRANCH);
    return commitId;
}

/**
 * Builds the fixture repo with the Dev Bible in CLAUDE.md on develop, the way the sync writes it.
 * @param directory Where the repo goes.
 * @param baseFiles The files of the target branch.
 * @param agentFile The text of CLAUDE.md on the target branch.
 * @param cases The planted changes.
 * @param placeholders Values that fill {{NAME}} in fixture files, appended texts and link targets.
 * @returns The repo's commits. Throws when a git command fails, or when a placeholder has no value.
 */
export async function buildDryRunRepository(
    directory: string,
    baseFiles: Map<string, string>,
    agentFile: string,
    cases: DryRunCase[],
    placeholders: Placeholders,
): Promise<DryRunRepository> {
    execFileSync(GIT, ["init", "--quiet", "--initial-branch", INTEGRATION_BRANCH, directory]);
    await writeFiles(directory, new Map([...baseFiles, ["CLAUDE.md", agentFile]]), placeholders);
    runGit(directory, "add", "--all");
    runGit(directory, "commit", "--quiet", "-m", "chore: start volume-kit");
    const baseCommitId = runGit(directory, "rev-parse", "HEAD");
    const headCommitIds = new Map<string, string>();
    for (const dryRunCase of cases) {
        headCommitIds.set(dryRunCase.name, await commitCase(directory, dryRunCase, placeholders));
    }
    return { baseCommitId, directory, headCommitIds };
}
