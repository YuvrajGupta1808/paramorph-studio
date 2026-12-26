// The files that decide whether a review passes, waits for the owner or is skipped. By name, so
// that the reviewer reviews its other code itself. In lower case, like the path they are compared with.
const APPROVAL_RULE_FILES: readonly string[] = [
    "reviewer/services/review/assesschange.ts",
    "reviewer/services/review/decidereview.ts",
    "reviewer/services/review/protectedpaths.ts",
    "reviewer/services/review/releaseexception.ts",
    "reviewer/services/review/standardscopy.ts",
];
const LICENSE_PATTERN = /^(licen[cs]e|copying)([.-].*)?$/;
// At any depth: the sync folders under standards/ hold the workflows of every other repo, and
// their copies there pass without a review.
const WORKFLOW_PATTERN = /(^|\/)\.github\/(actions|workflows)(\/|$)/;

/**
 * Says whether a change to this path waits for the owner: the reviewer's approval rules, the
 * GitHub Actions workflows and the license files.
 * @param path A path relative to the repo root, as git reports it.
 * @returns True for a protected path. The match ignores case, so a look-alike name is caught too.
 */
export function isProtectedPath(path: string): boolean {
    const lowerPath = path.toLowerCase();
    const fileName = lowerPath.split("/").at(-1) ?? "";
    return APPROVAL_RULE_FILES.includes(lowerPath) || LICENSE_PATTERN.test(fileName) || WORKFLOW_PATTERN.test(lowerPath);
}
