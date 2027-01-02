import { isRecord } from "../../utils/isRecord.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

// git's name for a file. Folders and submodules have other types.
const FILE_ENTRY_TYPE = "blob";

/**
 * Reads the files out of GitHub's answer to "get a tree" with recursive=1.
 * @param body The answer's body.
 * @returns The path of every file, null when GitHub cut the list short, or a failure when the answer holds no list or a file in it has no path.
 */
export function parseTreePaths(body: unknown): Result<ReadonlySet<string> | null> {
    if (!isRecord(body) || !Array.isArray(body.tree)) {
        return fail("invalid-output", "the list of files had no files");
    }
    if (body.truncated !== false) {
        return succeed(null);
    }
    const paths = new Set<string>();
    for (const entry of body.tree.filter(isRecord)) {
        if (entry.type !== FILE_ENTRY_TYPE) {
            continue;
        }
        if (typeof entry.path !== "string") {
            return fail("invalid-output", "a file in the list of files had no path");
        }
        paths.add(entry.path);
    }
    return succeed(paths);
}
