import { access, constants, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";

// The right to run a folder is the right to open it, so a folder with the program's name passes the first check.
async function isExecutable(path: string): Promise<boolean> {
    try {
        await access(path, constants.X_OK);
        return (await stat(path)).isFile();
    } catch {
        return false;
    }
}

/**
 * Finds a program on a PATH, the way a shell would, without running a shell.
 * @param name The program's name, such as "claude".
 * @param searchPath The PATH to search.
 * @returns Its absolute path, or null when no folder on the PATH has it.
 */
export async function findExecutable(name: string, searchPath: string): Promise<string | null> {
    for (const directory of searchPath.split(delimiter).filter(isAbsolute)) {
        const candidate = join(directory, name);
        if (await isExecutable(candidate)) {
            return candidate;
        }
    }
    return null;
}
