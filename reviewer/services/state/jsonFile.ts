import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { errorCodeOf } from "../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

// Read and write for the owner only: the state names private pull requests.
const OWNER_ONLY_MODE = 0o600;

/**
 * Reads a JSON file.
 * @param path The file.
 * @returns The parsed value, null when the file does not exist, or a failure when it is not JSON.
 */
export async function readJsonFile(path: string): Promise<Result<unknown>> {
    let text: string;
    try {
        text = await readFile(path, "utf8");
    } catch (error) {
        if (errorCodeOf(error) === "ENOENT") {
            return succeed(null);
        }
        throw error;
    }
    try {
        return succeed(JSON.parse(text));
    } catch {
        // The whole path would show the owner's home folder. One folder tells the settings files apart.
        return fail("invalid-input", `${join(basename(dirname(path)), basename(path))} is not valid JSON`);
    }
}

/**
 * Writes a JSON file in one step, so a crash never leaves half a file. Only the owner can read it.
 * @param path The file.
 * @param value The value to write.
 */
export async function writeJsonFile(path: string, value: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const partialPath = `${path}.${process.pid}.partial`;
    await writeFile(partialPath, `${JSON.stringify(value, null, 2)}\n`, { mode: OWNER_ONLY_MODE });
    await rename(partialPath, path);
}
