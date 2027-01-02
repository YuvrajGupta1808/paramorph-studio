import { join } from "node:path";
import { failOnDiskError } from "../../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import { CheckFolders, type CheckFolder } from "../sealed/checkFolders.ts";
import type { MachineSpecification } from "../sealed/machineArguments.ts";
import { MACHINE_PROGRAMS } from "../sealed/machineLayout.ts";
import { type MachineServices, openSealedMachine } from "../sealed/openSealedMachine.ts";
import { installPackages } from "./installPackages.ts";
import type { PackageFiles } from "./packageFiles.ts";

/** How a download ended. */
export type PackageDownload =
    /** A tar file on the Mac, which the Mac never unpacks. */
    | { archiveFile: string; kind: "downloaded" }
    | { kind: "over-limit" }
    | { kind: "rejected"; message: string };

const ARCHIVE_LIMIT_BYTES = 1024 * 1024 * 1024;
const ARCHIVE_LIMIT_SECONDS = 120;
const CACHE_FOLDER_NAME = "cache";
const DOWNLOAD_LIMIT_SECONDS = 5 * 60;
const DOWNLOAD_TRY_LIMIT = 3;
const FAILED_MESSAGE = "the packages could not be downloaded";
// Opening the machine, making and emptying folders and writing the package files take seconds.
const SMALL_STEPS_SECONDS = 5 * 60;
// It has a network, so it holds only the package files. It ends before the sealed machine opens.
// It stands last because its time is the sum of the limits above.
const DOWNLOAD_MACHINE: Omit<MachineSpecification, "name"> = {
    diskGigabytes: 2,
    isOnline: true,
    lifetimeSeconds: DOWNLOAD_TRY_LIMIT * DOWNLOAD_LIMIT_SECONDS + ARCHIVE_LIMIT_SECONDS + SMALL_STEPS_SECONDS,
    memoryMegabytes: 1536,
    processorCount: 2,
};

async function packCache(folders: CheckFolders, folder: CheckFolder, archiveFile: string): Promise<Result<PackageDownload>> {
    const command = {
        command: [MACHINE_PROGRAMS.tar, "-cf", "-", "-C", join(folder.path, CACHE_FOLDER_NAME), "."],
        folder: folder.path,
        limitSeconds: ARCHIVE_LIMIT_SECONDS,
        outputFile: archiveFile,
        outputLimitBytes: ARCHIVE_LIMIT_BYTES,
    };
    const packed = await failOnDiskError(() => folders.run(folder, command), "the file for the packages");
    if (!packed.isOk) {
        return packed;
    }
    if (packed.value.isOutputTruncated || packed.value.isTimedOut) {
        return succeed({ kind: "over-limit" });
    }
    return packed.value.exitCode === 0 ? succeed({ archiveFile, kind: "downloaded" }) : fail("unavailable", FAILED_MESSAGE);
}

// Returns null for a failure that another try may not have, such as a broken connection.
async function tryDownload(folders: CheckFolders, files: PackageFiles, archiveFile: string): Promise<Result<PackageDownload | null>> {
    const folder = await folders.open(null);
    if (!folder.isOk) {
        return folder;
    }
    const { path } = folder.value;
    const installed = await installPackages(folders.machine, {
        cacheFolder: join(path, CACHE_FOLDER_NAME),
        files,
        folder: join(path, "packages"),
        isOnline: true,
        limitSeconds: DOWNLOAD_LIMIT_SECONDS,
        user: "change",
    });
    if (!installed.isOk) {
        return installed;
    }
    switch (installed.value.kind) {
        case "installed":
            return packCache(folders, folder.value, archiveFile);
        case "over-limit":
        case "rejected":
            return succeed(installed.value);
        case "unfinished": {
            const closed = await folders.close(folder.value);
            return closed.isOk ? succeed(null) : closed;
        }
    }
}

async function downloadWithRetries(folders: CheckFolders, files: PackageFiles, archiveFile: string): Promise<Result<PackageDownload>> {
    for (let tryNumber = 1; tryNumber <= DOWNLOAD_TRY_LIMIT; tryNumber += 1) {
        const download = await tryDownload(folders, files, archiveFile);
        if (!download.isOk) {
            return download;
        }
        if (download.value !== null) {
            return succeed(download.value);
        }
    }
    return fail("unavailable", FAILED_MESSAGE);
}

/**
 * Downloads the packages of a commit in a machine of their own, which has a network and no code.
 * Call it only while holding the lock for the machine.
 * @param files The package files of the commit, which passed their checks.
 * @param archiveFile A new file on the Mac for the packages.
 * @param services What opens a machine.
 * @returns The tar file, a limit or a fault of the package files themselves, or "unavailable" for any other failure.
 */
export async function downloadPackages(files: PackageFiles, archiveFile: string, services: MachineServices): Promise<Result<PackageDownload>> {
    const opened = await openSealedMachine(DOWNLOAD_MACHINE, [], services);
    if (!opened.isOk) {
        return opened;
    }
    try {
        return await downloadWithRetries(new CheckFolders(opened.value.machine), files, archiveFile);
    } finally {
        await opened.value.close();
    }
}
