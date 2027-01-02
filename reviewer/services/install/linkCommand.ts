import { lstat, mkdir, readlink, symlink } from "node:fs/promises";
import { dirname } from "node:path";
import { failOnDiskError, readErrorCode } from "../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

/** Reads where a link points: null when nothing is there, undefined when something else than a link is. */
async function readLinkTarget(path: string): Promise<string | null | undefined> {
    try {
        return (await lstat(path)).isSymbolicLink() ? await readlink(path) : undefined;
    } catch (error) {
        if (readErrorCode(error) === "ENOENT") {
            return null;
        }
        throw error;
    }
}

/**
 * Links the short command to the launcher, so the owner can run it from any folder without a path.
 * Anything else that already has the command's name stays as it is.
 * @param commandFile Where the command goes, in a folder that is usually on the PATH.
 * @param launcherFile The launcher that setup wrote.
 * @returns Success, also when the link was already there, or a failure when the name is taken or the disk refuses.
 */
export function linkCommand(commandFile: string, launcherFile: string): Promise<Result<void>> {
    return failOnDiskError(async () => {
        const target = await readLinkTarget(commandFile);
        if (target === launcherFile) {
            return succeed(undefined);
        }
        if (target !== null) {
            return fail("rejected", "another program already has that name there");
        }
        await mkdir(dirname(commandFile), { recursive: true });
        await symlink(launcherFile, commandFile);
        return succeed(undefined);
    }, "its folder");
}
