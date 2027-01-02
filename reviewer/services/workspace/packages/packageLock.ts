import { isRecord } from "../../../utils/isRecord.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import { findForeignRequirement } from "./packageRequirements.ts";

/** What a lock file says once every entry passed. */
export interface PackageLock {
    /** The folders of the repo's own packages, relative to its root. Each has a package.json. */
    workspaceFolders: string[];
}

const HASH_PATTERN = /^sha512-[A-Za-z0-9+/]{86}==$/;
const LOCK_FILE_VERSION = 3;
const MODULE_FOLDER = "node_modules";
// An entry's path is a folder in the repo: no part of it may be "." or "..", or start with a slash.
const PATH_PATTERN = /^(?!\.{1,2}(\/|$))[A-Za-z0-9@._+~-]+(\/(?!\.{1,2}(\/|$))[A-Za-z0-9@._+~-]+)*$/;
const REGISTRY_ADDRESS_PATTERN = /^https:\/\/registry\.npmjs\.org\/[A-Za-z0-9@._+~%/-]+\.tgz$/;
const ROOT_PATH = "";
// Enough to find the entry, and short enough for a message.
const SHOWN_PATH_LENGTH = 200;

type LockEntries = Record<string, unknown>;

function reject(path: string, problem: string): Result<never> {
    return fail("rejected", `the lock file's entry "${path.slice(0, SHOWN_PATH_LENGTH)}" ${problem}`);
}

function isWorkspacePath(path: string): boolean {
    return path !== ROOT_PATH && !path.split("/").includes(MODULE_FOLDER);
}

// A link stands for a package of the repo itself, so it must point to one that the lock file lists.
function checkLink(path: string, entry: Record<string, unknown>, entries: LockEntries): Result<void> {
    const target = entry.resolved;
    const isOwnPackage = typeof target === "string" && isWorkspacePath(target) && isRecord(entries[target]);
    return isOwnPackage ? succeed(undefined) : reject(path, "is a link to something outside the repo");
}

function checkDownload(path: string, { integrity, resolved }: Record<string, unknown>): Result<void> {
    if (resolved === undefined) {
        return reject(path, "has no address");
    }
    if (typeof resolved !== "string" || !REGISTRY_ADDRESS_PATTERN.test(resolved)) {
        return reject(path, "has an address that is not the official npm registry");
    }
    return typeof integrity === "string" && HASH_PATTERN.test(integrity) ? succeed(undefined) : reject(path, "has no SHA-512 hash");
}

function checkOwnPackage(path: string, { integrity, resolved }: Record<string, unknown>): Result<void> {
    return resolved === undefined && integrity === undefined ? succeed(undefined) : reject(path, "is a folder of the repo and has an address");
}

function checkEntry(path: string, entry: unknown, entries: LockEntries): Result<void> {
    if (path !== ROOT_PATH && !PATH_PATTERN.test(path)) {
        return reject(path, "has a path that leaves the repo");
    }
    if (!isRecord(entry)) {
        return reject(path, "is not an object");
    }
    if (findForeignRequirement(entry) !== null) {
        return reject(path, "needs a package from an address that is not the official npm registry");
    }
    // npm would take the addresses of what such a package needs from a lock file inside it, which nobody checked.
    if (entry.hasShrinkwrap !== undefined) {
        return reject(path, "brings a lock file of its own");
    }
    if (entry.link !== undefined) {
        return checkLink(path, entry, entries);
    }
    return path === ROOT_PATH || isWorkspacePath(path) ? checkOwnPackage(path, entry) : checkDownload(path, entry);
}

function readEntries(text: string): LockEntries | null {
    try {
        const lock: unknown = JSON.parse(text);
        // Older versions keep a second list in "dependencies", which nothing here checks.
        const isKnownForm = isRecord(lock) && lock.lockfileVersion === LOCK_FILE_VERSION && lock.dependencies === undefined;
        return isKnownForm && isRecord(lock.packages) ? lock.packages : null;
    } catch {
        return null;
    }
}

/**
 * Checks every entry of an npm lock file before anything is downloaded for it: each package comes
 * from the official registry with a SHA-512 hash, and nothing that an entry needs or links to lies elsewhere.
 * @param text The lock file, as untrusted text.
 * @returns The folders of the repo's own packages, or "rejected" with the first entry that fails.
 */
export function checkPackageLock(text: string): Result<PackageLock> {
    const entries = readEntries(text);
    if (entries === null) {
        return fail("rejected", "the lock file is not an npm lock file of version 3");
    }
    for (const [path, entry] of Object.entries(entries)) {
        const checked = checkEntry(path, entry, entries);
        if (!checked.isOk) {
            return checked;
        }
    }
    return succeed({ workspaceFolders: Object.keys(entries).filter(isWorkspacePath).sort() });
}
