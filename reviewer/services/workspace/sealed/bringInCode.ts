import { join } from "node:path";
import { isCommitId } from "../../../utils/commitId.ts";
import { failOnDiskError } from "../../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import type { ProcessRunner } from "../../../utils/runProcess.ts";
import { SAFE_PATH } from "../../../utils/safePath.ts";
import { MILLISECONDS_PER_SECOND } from "../../../utils/timeUnits.ts";
import { buildCleanPath, MACHINE_PROGRAMS } from "./machineLayout.ts";
import type { SealedMachine } from "./sealedMachine.ts";

/** One commit that gets a clean copy in the machine. */
export interface CleanCopy {
    commitId: string;
    /** The copy's name, which the reviewer chooses, for example "head". */
    name: string;
}

/** The git folder of a review and where its tar file may go. */
export interface CodeSource {
    /** A bare git folder on the Mac. Nothing in it is checked out. */
    gitDirectory: string;
    runProcess: ProcessRunner;
    /** A folder on the Mac for the tar file, which goes with the review. */
    temporaryDirectory: string;
}

// Makes the copy a checkout like the one in CI, because studio's scripts look for the root of their
// repo. It reads the commits from the shared git folder. "shallow" says where their history ends.
// Arguments: the shared git folder, the new copy, the commit, git's options.
const CHECK_OUT_SCRIPT = `
set -euo pipefail
shared=$1 copy=$2 commit=$3
shift 3
git "$@" init --quiet --template= "$copy"
mkdir -p "$copy/.git/objects/info"
echo "$shared/objects" > "$copy/.git/objects/info/alternates"
if [ -f "$shared/shallow" ]; then cp "$shared/shallow" "$copy/.git/shallow"; fi
git "$@" -C "$copy" checkout --quiet --force --detach "$commit"
`;
const CODE_LIMIT_BYTES = 1024 * 1024 * 1024;
const CODE_LIMIT_SECONDS = 120;
const GIT_FOLDER_NAME = "git";
// The change can hold no git settings here, because only its commits come in. These keep a filter
// or a hook of the image from running all the same.
const LOCKED_SETTINGS: readonly string[] = ["core.fsmonitor=false", "core.hooksPath=/dev/null", "submodule.recurse=false"];
const TAR_FILE_NAME = "code.tar";

async function packGitFolder({ gitDirectory, runProcess, temporaryDirectory }: CodeSource): Promise<Result<string>> {
    const tarFile = join(temporaryDirectory, TAR_FILE_NAME);
    const packed = await runProcess({
        // Without these options the Mac's tar adds the owner's name and a second file for each attribute.
        arguments: ["--no-xattrs", "--uid", "0", "--gid", "0", "--uname", "", "--gname", "", "-cf", "-", "-C", gitDirectory, "."],
        command: "/usr/bin/tar",
        environment: { COPYFILE_DISABLE: "1", PATH: SAFE_PATH },
        outputFile: tarFile,
        outputLimitBytes: CODE_LIMIT_BYTES,
        timeoutMilliseconds: CODE_LIMIT_SECONDS * MILLISECONDS_PER_SECOND,
        workingDirectory: temporaryDirectory,
    });
    return packed.exitCode === 0 && !packed.isOutputTruncated ? succeed(tarFile) : fail("unavailable", "the code could not be packed for the sealed machine");
}

async function runAsReviewer(machine: SealedMachine, command: readonly string[], options: { environment?: Record<string, string>; inputFile?: string } = {}): Promise<Result<void>> {
    const outcome = await machine.run({ ...options, command, limitSeconds: CODE_LIMIT_SECONDS, user: "reviewer", workingDirectory: "/" });
    if (!outcome.isOk) {
        return outcome;
    }
    return outcome.value.exitCode === 0 ? succeed(undefined) : fail("unavailable", "the code could not be brought into the sealed machine");
}

/**
 * Brings the git folder of a review into a machine. git checks nothing out yet.
 * @param machine The machine.
 * @param source The git folder on the Mac.
 * @returns Success, or "unavailable".
 */
export function bringInGitFolder(machine: SealedMachine, source: CodeSource): Promise<Result<void>> {
    return failOnDiskError(async () => {
        const tarFile = await packGitFolder(source);
        if (!tarFile.isOk) {
            return tarFile;
        }
        const gitFolder = buildCleanPath(GIT_FOLDER_NAME);
        const made = await runAsReviewer(machine, [MACHINE_PROGRAMS.makeFolder, gitFolder]);
        return made.isOk ? runAsReviewer(machine, [MACHINE_PROGRAMS.tar, "--no-same-owner", "-xf", "-", "-C", gitFolder], { inputFile: tarFile.value }) : made;
    }, "the file for the code");
}

/**
 * Makes the clean copy of a commit, as files that the change can read and not edit.
 * @param machine The machine, with the git folder in it.
 * @param copy The commit and the name of its copy. A folder with its packages may be there already.
 * @returns Success, or "unavailable".
 */
export async function checkOutCleanCopy(machine: SealedMachine, { commitId, name }: CleanCopy): Promise<Result<void>> {
    if (!isCommitId(commitId)) {
        return fail("invalid-input", "a clean copy needs a whole commit ID");
    }
    const settings = LOCKED_SETTINGS.flatMap((setting) => ["-c", setting]);
    return runAsReviewer(machine, [MACHINE_PROGRAMS.shell, "-c", CHECK_OUT_SCRIPT, "check-out", buildCleanPath(GIT_FOLDER_NAME), buildCleanPath(name), commitId, ...settings], {
        environment: { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", HOME: "/nonexistent" },
    });
}
