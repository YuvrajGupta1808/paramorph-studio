import { mkdir, readFile, readlink, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { readErrorCode } from "../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

const INDENT_SPACES = 2;
// Read and write for the owner only: the state names private pull requests.
const OWNER_ONLY_MODE = 0o600;

/**
 * Reads a JSON file.
 * @param path The file.
 * @returns The parsed value, null when the file does not exist, or a failure when it is not JSON. The failure does not name the file, because its path would show the owner's home folder: the caller names it.
 */
export async function readJsonFile(path: string): Promise<Result<unknown>> {
    let text: string;
    try {
        text = await readFile(path, "utf8");
    } catch (error) {
        if (readErrorCode(error) === "ENOENT") {
            return succeed(null);
        }
        throw error;
    }
    try {
        return succeed(JSON.parse(text));
    } catch {
        return fail("invalid-input", "the file is not valid JSON");
    }
}

// Null when there is nothing at the path.
async function readLinkedPath(path: string): Promise<string | null> {
    try {
        return await readlink(path);
    } catch (error) {
        if (readErrorCode(error) === "ENOENT") {
            return null;
        }
        throw error;
    }
}

// A link is followed, so the file it points to is changed and the link stays.
async function findLinkTarget(path: string): Promise<string> {
    try {
        return await realpath(path);
    } catch (error) {
        if (readErrorCode(error) !== "ENOENT") {
            throw error;
        }
    }
    // Nothing is there, or a link whose file does not exist yet.
    const linkedPath = await readLinkedPath(path);
    // A relative link counts from the folder where it really stands, which can be a link itself.
    return linkedPath === null ? path : findLinkTarget(resolve(await realpath(dirname(path)), linkedPath));
}

/**
 * Writes a JSON file in one step, so a crash never leaves half a file. Only the owner can read it.
 * @param path The file, or a link to it. The link stays, and the file it points to is changed.
 * @param value The value to write.
 */
export async function writeJsonFile(path: string, value: unknown): Promise<void> {
    const targetPath = await findLinkTarget(path);
    await mkdir(dirname(targetPath), { recursive: true });
    const partialPath = `${targetPath}.${process.pid}.partial`;
    await writeFile(partialPath, `${JSON.stringify(value, null, INDENT_SPACES)}\n`, { mode: OWNER_ONLY_MODE });
    await rename(partialPath, targetPath);
}
