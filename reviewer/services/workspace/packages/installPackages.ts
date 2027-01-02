import { dirname } from "node:path";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import { MACHINE_PROGRAMS } from "../sealed/machineLayout.ts";
import type { SealedMachine, SealedOutcome } from "../sealed/sealedMachine.ts";
import type { PackageFiles } from "./packageFiles.ts";

/** One run of npm inside a machine. */
export interface NpmRequest {
    /** Where npm keeps or finds what it downloads. */
    cacheFolder: string;
    files: PackageFiles;
    /** A new folder that gets only the package files, and then the packages. */
    folder: string;
    /** False in a machine without a network: npm then takes everything from the cache and checks each hash again. */
    isOnline: boolean;
    limitSeconds: number;
    user: "change" | "reviewer";
}

/** How a run of npm ended. */
export type NpmOutcome =
    | { kind: "installed" }
    /** The time, the memory or the room was not enough. */
    | { kind: "over-limit" }
    /** The package files themselves are wrong, whatever the network does. */
    | { kind: "rejected"; message: string }
    | { kind: "unfinished" };

// What npm reports when the lock file does not fit the package files, packages or overrides do not
// fit each other or the platform, a hash is wrong, a package or its version does not exist, or one
// has an address that the options below forbid.
const CHANGE_ERROR_CODES: readonly string[] = [
    "E404",
    "EALLOWDIRECTORY",
    "EALLOWFILE",
    "EALLOWGIT",
    "EALLOWREMOTE",
    "EBADPLATFORM",
    "EINTEGRITY",
    "EOVERRIDE",
    "ERESOLVE",
    "ETARGET",
    "EUSAGE",
];
const ERROR_CODE_PATTERN = /^npm (?:error|ERR!) code ([A-Z0-9_]+)$/m;
const FULL_DISK_CODE = "ENOSPC";
const NPM_PROGRAM = "/usr/bin/npm";
const REGISTRY_ADDRESS = "https://registry.npmjs.org/";
// The package files are checked before they get here. These options hold also for what the registry
// itself says that a package needs, which no check has seen.
const REGISTRY_ONLY_OPTIONS: readonly string[] = ["--allow-directory=none", "--allow-file=none", "--allow-git=none", "--allow-remote=none"];
// Gets the files as one JSON object, so that no path or text becomes part of a command.
const WRITE_FILES_SCRIPT = `
import json, os, sys
folder = sys.argv[1]
os.makedirs(folder)
for path, text in json.load(sys.stdin).items():
    target = os.path.join(folder, path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "x", encoding="utf8") as file:
        file.write(text)
`;
const WRITE_LIMIT_SECONDS = 60;

async function writePackageFiles(machine: SealedMachine, { files, folder, user }: NpmRequest): Promise<Result<void>> {
    const written = await machine.run({
        command: [MACHINE_PROGRAMS.python, "-I", "-c", WRITE_FILES_SCRIPT, folder],
        input: JSON.stringify(Object.fromEntries(files.files)),
        limitSeconds: WRITE_LIMIT_SECONDS,
        user,
        workingDirectory: "/",
    });
    if (!written.isOk) {
        return written;
    }
    return written.value.exitCode === 0 ? succeed(undefined) : fail("unavailable", "the package files could not be written in the sealed machine");
}

function judgeNpm({ exitCode, isMemoryExceeded, isTimedOut, standardError }: SealedOutcome): NpmOutcome {
    if (exitCode === 0) {
        return { kind: "installed" };
    }
    const errorCode = ERROR_CODE_PATTERN.exec(standardError)?.[1] ?? "";
    if (isMemoryExceeded || isTimedOut || errorCode === FULL_DISK_CODE) {
        return { kind: "over-limit" };
    }
    return CHANGE_ERROR_CODES.includes(errorCode) ? { kind: "rejected", message: `npm ci failed with ${errorCode}` } : { kind: "unfinished" };
}

/**
 * Installs the packages of a commit in a new folder, before any code of the commit is there. No
 * script of a package runs, and the repo's own npm settings are never read.
 * @param machine The machine.
 * @param request The package files, the folders, the user and the limit.
 * @returns How npm ended, or "unavailable" when the machine is lost.
 */
export async function installPackages(machine: SealedMachine, request: NpmRequest): Promise<Result<NpmOutcome>> {
    const written = await writePackageFiles(machine, request);
    if (!written.isOk) {
        return written;
    }
    const outcome = await machine.run({
        command: [
            ...[NPM_PROGRAM, "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier"],
            ...REGISTRY_ONLY_OPTIONS,
            ...["--registry", REGISTRY_ADDRESS, "--cache", request.cacheFolder],
            ...(request.isOnline ? [] : ["--offline"]),
        ],
        // Node keeps a cache in its temporary folder, and the shared one has to stay empty for the checks.
        environment: { HOME: dirname(request.folder), NPM_CONFIG_USERCONFIG: "/dev/null", TMPDIR: dirname(request.folder) },
        limitSeconds: request.limitSeconds,
        user: request.user,
        workingDirectory: request.folder,
    });
    return outcome.isOk ? succeed(judgeNpm(outcome.value)) : outcome;
}
