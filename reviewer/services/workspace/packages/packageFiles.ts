import { fail, type Result, succeed } from "../../../utils/result.ts";
import { checkPackageLock } from "./packageLock.ts";
import { checkManifest } from "./packageRequirements.ts";

/** The files that say which packages a commit needs, and nothing else of the commit. */
export interface PackageFiles {
    /** Path, relative to the root of the repo, to text. */
    files: Map<string, string>;
}

/** Reads one file of a commit. Null when it is not there. */
export type CommitFileReader = (path: string) => Promise<Result<string | null>>;

const LOCK_FILE = "package-lock.json";
const MANIFEST_FILE = "package.json";

/**
 * Reads the package files of a commit and checks them: npm gets only files that name nothing outside the registry.
 * @param readFile Reads a file of the commit from git, as text.
 * @returns The files, null for a repo without a lock file, "rejected" when a file fails its check or is missing, or the failure of a read.
 */
export async function readPackageFiles(readFile: CommitFileReader): Promise<Result<PackageFiles | null>> {
    const lockText = await readFile(LOCK_FILE);
    if (!lockText.isOk) {
        return lockText;
    }
    if (lockText.value === null) {
        return succeed(null);
    }
    const lock = checkPackageLock(lockText.value);
    if (!lock.isOk) {
        return lock;
    }
    const files = new Map([[LOCK_FILE, lockText.value]]);
    for (const path of [MANIFEST_FILE, ...lock.value.workspaceFolders.map((folder) => `${folder}/${MANIFEST_FILE}`)]) {
        const text = await readFile(path);
        if (!text.isOk) {
            return text;
        }
        if (text.value === null) {
            return fail("rejected", `the lock file needs ${path}, which is not there`);
        }
        const checked = checkManifest(text.value, path);
        if (!checked.isOk) {
            return checked;
        }
        files.set(path, text.value);
    }
    return succeed({ files });
}

/**
 * Says whether two commits need the same packages, so that one download is enough.
 * @param first The package files of one commit.
 * @param second Those of the other.
 * @returns True when every file is the same.
 */
export function isSamePackageFiles(first: PackageFiles, second: PackageFiles): boolean {
    return first.files.size === second.files.size && [...first.files].every(([path, text]) => second.files.get(path) === text);
}
