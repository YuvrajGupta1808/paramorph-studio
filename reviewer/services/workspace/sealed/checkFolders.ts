import { join } from "node:path";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import { buildCleanPath, MACHINE_PATHS, MACHINE_PROGRAMS } from "./machineLayout.ts";
import type { SealedCommand, SealedMachine, SealedOutcome } from "./sealedMachine.ts";

/** The folder of one check inside a machine. The change can write only here. */
export interface CheckFolder {
    homeFolder: string;
    path: string;
    temporaryFolder: string;
    /** The copy of the code. */
    treeFolder: string;
}

/** A command of a check. Its user, home folder and temporary folder are given by the check. */
export type CheckCommand = Omit<SealedCommand, "user" | "workingDirectory"> & { folder?: string };

// Runs as user 1001, so that the change can edit its copy. Packages come as hard links to files of
// user 1000: that takes no time and no room, and the change cannot edit them.
// Arguments: the clean copy, the new copy.
const COPY_SCRIPT = `
set -euo pipefail
clean=$1 copy=$2
mkdir "$copy"
tar -C "$clean" --exclude=./node_modules --exclude='*/node_modules' -cf - . | tar -C "$copy" -xf -
cd "$clean"
find . -name node_modules -type d -prune -print0 | while IFS= read -r -d '' packages; do
    cp -al "$packages" "$copy/$packages"
done
`;
// Runs as user 1001, who owns what a check left. A folder without rights would keep its content otherwise.
// Arguments: the folders to empty.
const EMPTY_SCRIPT = `
for folder in "$@"; do
    chmod -R u+rwX "$folder" 2>/dev/null
    find "$folder" -mindepth 1 -delete 2>/dev/null
done
exit 0
`;
const FOLDER_LIMIT_SECONDS = 120;
const SHARED_FOLDERS: readonly string[] = [MACHINE_PATHS.messageQueueFolder, MACHINE_PATHS.sharedMemoryFolder, MACHINE_PATHS.temporaryFolder];
// Runs as user 1000, so the change has no say in the answer. Arguments: the folder of the check, the shared folders.
const VERIFY_SCRIPT = `
check=$1; shift
rmdir "$check" || exit 1
test -z "$(find "$@" -mindepth 1 2>&1)"
`;

/** Gives each check a folder of its own, and deletes what it left behind. */
export class CheckFolders {
    machine: SealedMachine;
    #openedCount = 0;

    /** @param machine The machine that the folders are in. */
    constructor(machine: SealedMachine) {
        this.machine = machine;
    }

    /**
     * Makes the folder of a check.
     * @param cleanCopyName The clean copy to start from, or null for an empty folder.
     * @returns The folder, or "unavailable".
     */
    async open(cleanCopyName: string | null): Promise<Result<CheckFolder>> {
        this.#openedCount += 1;
        const path = join(MACHINE_PATHS.checksFolder, String(this.#openedCount));
        const folder: CheckFolder = { homeFolder: join(path, "home"), path, temporaryFolder: join(path, "temporary"), treeFolder: join(path, "tree") };
        const made = await this.#runStep("reviewer", [MACHINE_PROGRAMS.makeFolder, "-m", "777", path]);
        const filled = made.isOk ? await this.#runStep("change", [MACHINE_PROGRAMS.makeFolder, folder.homeFolder, folder.temporaryFolder]) : made;
        if (!filled.isOk) {
            return filled;
        }
        const command =
            cleanCopyName === null
                ? [MACHINE_PROGRAMS.makeFolder, folder.treeFolder]
                : [MACHINE_PROGRAMS.shell, "-c", COPY_SCRIPT, "copy", buildCleanPath(cleanCopyName), folder.treeFolder];
        const copied = await this.#runStep("change", command);
        return copied.isOk ? succeed(folder) : copied;
    }

    /**
     * Runs a command of the change in the folder of a check.
     * @param folder The folder.
     * @param command The command and its limits.
     * @returns How it ended, or "unavailable" when the machine is lost.
     */
    run(folder: CheckFolder, command: CheckCommand): Promise<Result<SealedOutcome>> {
        return this.machine.run({
            ...command,
            environment: { HOME: folder.homeFolder, TMPDIR: folder.temporaryFolder, ...command.environment },
            user: "change",
            workingDirectory: command.folder ?? folder.treeFolder,
        });
    }

    /**
     * Deletes the folder of a check and everything that it left elsewhere.
     * @param folder The folder.
     * @returns Success, or "unavailable" when something is still there. The machine is not to be used then.
     */
    async close(folder: CheckFolder): Promise<Result<void>> {
        const emptied = await this.#runStep("change", [MACHINE_PROGRAMS.shell, "-c", EMPTY_SCRIPT, "empty", folder.path, ...SHARED_FOLDERS]);
        return emptied.isOk ? this.#runStep("reviewer", [MACHINE_PROGRAMS.shell, "-c", VERIFY_SCRIPT, "verify", folder.path, ...SHARED_FOLDERS]) : emptied;
    }

    async #runStep(user: "change" | "reviewer", command: readonly string[]): Promise<Result<void>> {
        const outcome = await this.machine.run({ command, limitSeconds: FOLDER_LIMIT_SECONDS, user, workingDirectory: "/" });
        if (!outcome.isOk) {
            return outcome;
        }
        return outcome.value.exitCode === 0 ? succeed(undefined) : fail("unavailable", "the folder of a check could not be made or emptied");
    }
}
