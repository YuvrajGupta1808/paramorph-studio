// The files that decide whether a review passes, waits for the owner or is skipped, the owner's
// approval by hand, and the script that merges only what is approved: nothing else checks the
// approval. By name, so that the reviewer reviews its other code itself. In lower case, like the
// path they are compared with.
const APPROVAL_RULE_FILES: readonly string[] = [
    "reviewer/services/review/acceptpullrequest.ts",
    "reviewer/services/review/assesschange.ts",
    "reviewer/services/review/decidereview.ts",
    "reviewer/services/review/protectedpaths.ts",
    "reviewer/services/review/releaseexception.ts",
    "reviewer/services/review/standardscopy.ts",
    "standards/scripts/merge-approved.sh",
];
const LICENSE_PATTERN = /^(licen[cs]e|copying)([.-].*)?$/;
// What the sync copies from here into paramorph-studio passes without a review, so a file that would
// replace a protected one is protected too.
const SYNC_FOLDER_PATTERN = /^standards\/sync-to-(all-repos|non-forks)\//;
// At any depth: the sync folders under standards/ hold the workflows of every other repo, and
// their copies there pass without a review.
const WORKFLOW_PATTERN = /(^|\/)\.github\/(actions|workflows)(\/|$)/;
// The shared workflows fetch these two from the main branch of paramorph-studio, so one change
// reaches other repos: every repo runs the first, and every repo except the app fork the second.
// Only these paths count. A pull request runs other scripts, such as
// standards/scripts/tests/run.sh, from its own checkout.
// TODO(move-scripts-into-standards): remove the two old paths in scripts/ once main has the new ones.
const WORKFLOW_SCRIPT_FILES: readonly string[] = [
    "scripts/check-pr-policy.sh",
    "scripts/next-version.sh",
    "standards/scripts/check-pr-policy.sh",
    "standards/scripts/next-version.sh",
];

/**
 * Says whether a change to this path waits for the owner: the reviewer's approval rules, the script
 * that merges what the reviewer approved, the GitHub Actions workflows with two scripts that they
 * run, the license files, and a file in a shared sync folder that would replace one of these.
 * @param path A path relative to the repo root, as git reports it.
 * @returns True for a protected path. The match ignores case, so a look-alike name is caught too.
 */
export function isProtectedPath(path: string): boolean {
    const lowerPath = path.toLowerCase();
    const fileName = lowerPath.split("/").at(-1) ?? "";
    const syncedPath = lowerPath.replace(SYNC_FOLDER_PATTERN, "");
    const isNamedFile = APPROVAL_RULE_FILES.includes(syncedPath) || WORKFLOW_SCRIPT_FILES.includes(syncedPath);
    return isNamedFile || LICENSE_PATTERN.test(fileName) || WORKFLOW_PATTERN.test(lowerPath);
}
