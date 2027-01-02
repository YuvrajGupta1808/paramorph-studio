import { failOnDiskError } from "../../../utils/diskError.ts";
import { fail, type Result } from "../../../utils/result.ts";
import { buildCleanPath, MACHINE_PROGRAMS } from "../sealed/machineLayout.ts";
import type { SealedMachine } from "../sealed/sealedMachine.ts";
import { installPackages, type NpmOutcome } from "./installPackages.ts";
import type { PackageFiles } from "./packageFiles.ts";

/** The packages of one clean copy. */
export interface CopyPackages {
    /** The tar file that downloadPackages made on the Mac. */
    archiveFile: string;
    copyName: string;
    files: PackageFiles;
}

const INSTALL_LIMIT_SECONDS = 3 * 60;

/**
 * Installs the packages of a clean copy in a machine without a network, before its code comes in.
 * @param machine The machine.
 * @param packages The tar file, the package files and the name of the copy.
 * @returns How npm ended, or "unavailable".
 */
export async function bringInPackages(machine: SealedMachine, { archiveFile, copyName, files }: CopyPackages): Promise<Result<NpmOutcome>> {
    const cacheFolder = buildCleanPath(`${copyName}.packages`);
    for (const { command, inputFile } of [
        { command: [MACHINE_PROGRAMS.makeFolder, cacheFolder], inputFile: undefined },
        { command: [MACHINE_PROGRAMS.tar, "--no-same-owner", "-xf", "-", "-C", cacheFolder], inputFile: archiveFile },
    ]) {
        const outcome = await failOnDiskError(
            () => machine.run({ command, inputFile, limitSeconds: INSTALL_LIMIT_SECONDS, user: "reviewer", workingDirectory: "/" }),
            "the file with the packages",
        );
        if (!outcome.isOk) {
            return outcome;
        }
        if (outcome.value.exitCode !== 0) {
            return fail("unavailable", "the packages could not be brought into the sealed machine");
        }
    }
    return installPackages(machine, { cacheFolder, files, folder: buildCleanPath(copyName), isOnline: false, limitSeconds: INSTALL_LIMIT_SECONDS, user: "reviewer" });
}
