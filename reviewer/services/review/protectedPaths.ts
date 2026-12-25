// Folders at the root of a repo that only the owner may change without a look.
const PROTECTED_ROOT_FOLDERS: readonly string[] = [".github/", "reviewer/", "scripts/", "standards/"];
// Names protected at any depth: Claude Code reads nested CLAUDE.md files and .claude folders too.
const AGENT_FILE = "claude.md";
const AGENT_FOLDER = ".claude";
const LICENSE_PATTERN = /^(licen[cs]e|copying)([.-].*)?$/i;

/**
 * Says whether a change to this path waits for the owner: the rules, the pipeline, the agents'
 * settings, the license and the reviewer itself.
 * @param path A path relative to the repo root, as git reports it.
 * @returns True for a protected path. The match ignores case, so a look-alike name is caught too.
 */
export function isProtectedPath(path: string): boolean {
    const lowerPath = path.toLowerCase();
    if (PROTECTED_ROOT_FOLDERS.some((folder) => lowerPath.startsWith(folder))) {
        return true;
    }
    const segments = lowerPath.split("/");
    const fileName = segments.at(-1) ?? "";
    return fileName === AGENT_FILE || segments.includes(AGENT_FOLDER) || LICENSE_PATTERN.test(fileName);
}
