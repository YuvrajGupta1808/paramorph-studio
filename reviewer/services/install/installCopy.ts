import { chmod, cp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";

/** Where the copy comes from and goes to. */
export interface InstallRequest {
    installDirectory: string;
    launcherFile: string;
    nodePath: string;
    sourceDirectory: string;
}

const ENTRY_FILE = "main.ts";
// Only what the program needs to run is copied: no tests, fixtures or editor files.
const INSTALLED_ENTRIES: readonly string[] = [ENTRY_FILE, "models", "package.json", "routes", "services", "utils"];
const LAUNCHER_MODE = 0o755;

function quoteForShell(text: string): string {
    return `'${text.replace(/'/g, "'\\''")}'`;
}

/**
 * Says whether a folder is the installed copy or inside it, so setup never copies the copy onto itself.
 * @param sourceDirectory Where setup is running from.
 * @param installDirectory Where the copy lives.
 * @returns True when they overlap.
 */
export function isInsideInstall(sourceDirectory: string, installDirectory: string): boolean {
    const path = relative(installDirectory, sourceDirectory);
    return path === "" || (!path.startsWith(`..${sep}`) && path !== "..");
}

/**
 * Copies the program out of the repo into Application Support and writes a launcher script beside it.
 * The old copy is replaced with two renames. Between them no copy is installed, so after a crash
 * there, setup has to run again.
 * @param request The source, the install folder, Node's path and the launcher's path.
 * @returns The installed entry file, which the LaunchAgent runs.
 */
export async function installCopy(request: InstallRequest): Promise<string> {
    const stagingDirectory = join(dirname(request.installDirectory), `${basename(request.installDirectory)}.new`);
    const retiredDirectory = join(dirname(request.installDirectory), `${basename(request.installDirectory)}.old`);
    await rm(stagingDirectory, { force: true, recursive: true });
    await mkdir(stagingDirectory, { recursive: true });
    for (const entry of INSTALLED_ENTRIES) {
        await cp(join(request.sourceDirectory, entry), join(stagingDirectory, entry), { dereference: false, recursive: true, verbatimSymlinks: true });
    }
    await rm(retiredDirectory, { force: true, recursive: true });
    await rename(request.installDirectory, retiredDirectory).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") {
            throw error;
        }
    });
    await rename(stagingDirectory, request.installDirectory);
    await rm(retiredDirectory, { force: true, recursive: true });
    const entryFile = join(request.installDirectory, ENTRY_FILE);
    await mkdir(dirname(request.launcherFile), { recursive: true });
    await writeFile(request.launcherFile, `#!/bin/sh\nexec ${quoteForShell(request.nodePath)} ${quoteForShell(entryFile)} "$@"\n`);
    await chmod(request.launcherFile, LAUNCHER_MODE);
    return entryFile;
}
