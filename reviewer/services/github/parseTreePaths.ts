import { fail, type Result, succeed } from "../../utils/result.ts";

/**
 * Reads the files out of GitHub's answer to "get a tree" with recursive=1.
 * @param body The answer's body.
 * @returns The path of every file, null when GitHub cut the list short, or a failure when the answer holds no list.
 */
export function parseTreePaths(body: unknown): Result<ReadonlySet<string> | null> {
    const { tree, truncated } = (body ?? {}) as { tree?: unknown; truncated?: unknown };
    if (!Array.isArray(tree)) {
        return fail("invalid-output", "the list of files had no files");
    }
    if (truncated !== false) {
        return succeed(null);
    }
    const files = (tree as ({ path?: unknown; type?: unknown } | null)[]).filter((entry) => entry?.type === "blob");
    return succeed(new Set(files.map((file) => String(file?.path))));
}
