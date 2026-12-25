import type { ChangedFile } from "../../models/changeSet.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

/** Reads one file; null when it is not there. */
export type FileReader = (path: string) => Promise<Result<string | null>>;

/** What finding the exact copies needs. */
export interface StandardsCopyRequest {
    changedFiles: ChangedFile[];
    readHeadFile: FileReader;
    readMergeBaseFile: FileReader;
    /** Reads from paramorph-studio's main branch. */
    readStandardsFile: FileReader;
    repository: RepositoryIdentity;
}

// These mirror scripts/sync-standards.sh: what it copies, where from, and what it skips.
const AGENT_FILE = "CLAUDE.md";
const ALL_REPOS_FOLDER = "standards/sync-to-all-repos/";
const BLOCK_END = "<!-- paramorph-standards:end -->";
const BLOCK_START = "<!-- paramorph-standards:start -->";
const DELETED_STATUS = "D";
const DEV_BIBLE_PATH = "standards/dev-bible.md";
const NON_FORKS_FOLDER = "standards/sync-to-non-forks/";
const PARENT_SKIPPED_PREFIX = ".github/workflows/";

interface SplitAgentFile {
    block: string;
    notes: string;
}

// Splits CLAUDE.md into the managed block, which the sync writes, and the repo's own notes around it.
function splitAgentFile(text: string): SplitAgentFile | null {
    const lines = text.split("\n");
    const start = lines.indexOf(BLOCK_START);
    const end = lines.indexOf(BLOCK_END);
    if (start < 0 || end <= start) {
        return null;
    }
    return {
        block: `${lines.slice(start + 1, end).join("\n")}\n`,
        notes: [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n"),
    };
}

async function isAgentFileCopy(request: StandardsCopyRequest): Promise<Result<boolean>> {
    const [head, mergeBase, devBible] = await Promise.all([
        request.readHeadFile(AGENT_FILE),
        request.readMergeBaseFile(AGENT_FILE),
        request.readStandardsFile(DEV_BIBLE_PATH),
    ]);
    if (!head.isOk || !mergeBase.isOk || !devBible.isOk) {
        return fail("unavailable", "could not read CLAUDE.md or the Dev Bible to compare them");
    }
    const headParts = head.value === null ? null : splitAgentFile(head.value);
    const baseParts = mergeBase.value === null ? null : splitAgentFile(mergeBase.value);
    if (headParts === null || baseParts === null || devBible.value === null) {
        return succeed(false);
    }
    return succeed(headParts.block === devBible.value && headParts.notes === baseParts.notes);
}

function sourcePathsFor(path: string, repository: RepositoryIdentity): string[] {
    if (repository.isParent && path.startsWith(PARENT_SKIPPED_PREFIX)) {
        return [];
    }
    const sources = [`${ALL_REPOS_FOLDER}${path}`];
    if (!repository.isFork) {
        sources.push(`${NON_FORKS_FOLDER}${path}`);
    }
    return sources;
}

async function isSyncedFileCopy(request: StandardsCopyRequest, path: string): Promise<Result<boolean>> {
    const head = await request.readHeadFile(path);
    if (!head.isOk) {
        return head;
    }
    for (const sourcePath of sourcePathsFor(path, request.repository)) {
        const source = await request.readStandardsFile(sourcePath);
        if (!source.isOk) {
            return source;
        }
        if (source.value !== null) {
            return succeed(source.value === head.value);
        }
    }
    return succeed(false);
}

async function isCopy(request: StandardsCopyRequest, file: ChangedFile): Promise<Result<boolean>> {
    if (file.status === DELETED_STATUS || file.isBinary) {
        return succeed(false);
    }
    return file.path === AGENT_FILE ? isAgentFileCopy(request) : isSyncedFileCopy(request, file.path);
}

/**
 * Finds the changed files that are byte-for-byte what the sync would write from paramorph-studio's main.
 * @param request The changed files and how to read them at the head, the merge base and in the standards.
 * @returns The paths of the exact copies, or a failure when a file could not be read.
 */
export async function findStandardsCopies(request: StandardsCopyRequest): Promise<Result<Set<string>>> {
    const copies = new Set<string>();
    for (const file of request.changedFiles) {
        const copy = await isCopy(request, file);
        if (!copy.isOk) {
            return copy;
        }
        if (copy.value) {
            copies.add(file.path);
        }
    }
    return succeed(copies);
}
