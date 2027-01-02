import { isRecord } from "../../../utils/isRecord.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";

const ALIAS_PREFIX = "npm:";
// npm takes these endings for a file, also without a slash.
const ARCHIVE_ENDING_PATTERN = /\.(?:tgz|tar|tar\.gz)$/i;
// The name of a package, with the range that an override may add to it.
const NAME_PATTERN = /^((?:@[\w.~-]+\/)?[\w~-][\w.~-]*)(?:@(.*))?$/;
const OVERRIDE_FIELD = "overrides";
// Every address, path and git shortcut needs a ":", a "/" or a first ".", so what fits here is a
// version, a range or a tag, which npm looks up in the registry.
const REGISTRY_RANGE_PATTERN = /^(?!\.)[\w.*^~<>=|+ -]*$/;
// The fields of a package.json or of a lock file's entry that name other packages.
const REQUIREMENT_FIELDS: readonly string[] = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
// An override's own key for the package that it stands under.
const SAME_PACKAGE_KEY = ".";
// Enough to find the package, and short enough for a message.
const SHOWN_NAME_LENGTH = 200;

function isRegistryRange(range: string): boolean {
    return REGISTRY_RANGE_PATTERN.test(range) && !ARCHIVE_ENDING_PATTERN.test(range);
}

function isPackageName(text: string, canHaveRange: boolean): boolean {
    const match = NAME_PATTERN.exec(text);
    const range = match?.[2];
    return match !== null && (range === undefined || (canHaveRange && isRegistryRange(range)));
}

// "npm:other@^1.0.0" installs another package of the registry under this name.
function isRequirement(value: unknown): boolean {
    if (typeof value !== "string") {
        return false;
    }
    return value.startsWith(ALIAS_PREFIX) ? isPackageName(value.slice(ALIAS_PREFIX.length), true) : isRegistryRange(value);
}

// "$name" stands for the range that the same package.json gives in its dependencies, which is checked there.
function isOverrideValue(value: unknown): boolean {
    return typeof value === "string" && value.startsWith("$") ? isPackageName(value.slice(1), false) : isRequirement(value);
}

function isOverrideEntry([key, value]: [string, unknown]): boolean {
    return (key === SAME_PACKAGE_KEY || isPackageName(key, true)) && (isRecord(value) || isOverrideValue(value));
}

// Overrides can stand inside each other. A list instead of a function that calls itself keeps a
// file of a million levels from ending the reviewer.
function findOverrideProblem(overrides: unknown): string | null {
    const waiting: unknown[] = [overrides];
    for (let group = waiting.pop(); group !== undefined; group = waiting.pop()) {
        if (!isRecord(group)) {
            return OVERRIDE_FIELD;
        }
        const wrongKey = Object.entries(group).find((entry) => !isOverrideEntry(entry))?.[0];
        if (wrongKey !== undefined) {
            return wrongKey;
        }
        // One by one, because a call cannot take a very wide group as its arguments.
        Object.values(group).filter(isRecord).forEach((inner) => waiting.push(inner));
    }
    return null;
}

function findRequirementProblem(requirements: unknown, field: string): string | null {
    if (!isRecord(requirements)) {
        return field;
    }
    return Object.entries(requirements).find(([name, range]) => !isPackageName(name, false) || !isRequirement(range))?.[0] ?? null;
}

/**
 * Finds a package that npm would fetch from somewhere other than the official registry: from git,
 * a web address, a file or a folder. npm looks such an address up even when the lock file is clean.
 * @param owner A parsed package.json, or one entry of a lock file.
 * @returns The name of the first such package, or of the field when its form is unknown. Null when every one is a plain version, range or tag.
 */
export function findForeignRequirement(owner: Record<string, unknown>): string | null {
    for (const field of REQUIREMENT_FIELDS) {
        const problem = owner[field] === undefined ? null : findRequirementProblem(owner[field], field);
        if (problem !== null) {
            return problem;
        }
    }
    return owner[OVERRIDE_FIELD] === undefined ? null : findOverrideProblem(owner[OVERRIDE_FIELD]);
}

/**
 * Checks a package.json before npm reads it on a machine with a network.
 * @param text The file, as untrusted text.
 * @param path Its path, for the message.
 * @returns Success, or "rejected" when it is no JSON object or needs a package from outside the registry.
 */
export function checkManifest(text: string, path: string): Result<void> {
    let manifest: unknown;
    try {
        manifest = JSON.parse(text);
    } catch {
        return fail("rejected", `${path} is not valid JSON`);
    }
    if (!isRecord(manifest)) {
        return fail("rejected", `${path} is not an object`);
    }
    const problem = findForeignRequirement(manifest);
    return problem === null ? succeed(undefined) : fail("rejected", `${path} needs "${problem.slice(0, SHOWN_NAME_LENGTH)}" from an address that is not the official npm registry`);
}
