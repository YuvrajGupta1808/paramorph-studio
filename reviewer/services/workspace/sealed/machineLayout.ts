import { join } from "node:path";

/** Where things are inside a sealed machine. None of these paths is on the Mac. */
export const MACHINE_PATHS = {
    /** Holds one folder for each check. Belongs to user 1000. */
    checksFolder: "/work/checks",
    /** Holds the git folder, the packages and a clean copy of each commit. Belongs to user 1000. */
    cleanFolder: "/work/clean",
    collector: "/work/tools/collector.py",
    launcher: "/work/tools/launcher.py",
    messageQueueFolder: "/dev/mqueue",
    sealProbe: "/work/tools/sealProbe.py",
    sharedMemoryFolder: "/dev/shm",
    temporaryFolder: "/tmp",
    /** Holds the reviewer's programs. Belongs to root. */
    toolsFolder: "/work/tools",
    workFolder: "/work",
} as const;

/** The programs of the image, by their whole path, so that no folder on a search path decides which one runs. */
export const MACHINE_PROGRAMS = {
    chmod: "/usr/bin/chmod",
    install: "/usr/bin/install",
    makeFolder: "/usr/bin/mkdir",
    node: "/usr/bin/node",
    python: "/usr/bin/python3",
    shell: "/usr/bin/bash",
    sleep: "/usr/bin/sleep",
    tar: "/usr/bin/tar",
    test: "/usr/bin/test",
    timeout: "/usr/bin/timeout",
    unshare: "/usr/bin/unshare",
} as const;

/** The search path of every command: the reviewer's programs, then the image's. */
export const MACHINE_SEARCH_PATH = `${MACHINE_PATHS.toolsFolder}:/usr/bin:/bin`;

/** The number of the user who runs the code of a change. */
export const CHANGE_USER_ID = 1001;

/** The users inside a machine, as the container tool takes them. */
export const MACHINE_USERS = {
    /** Runs the code of a change. */
    change: `${CHANGE_USER_ID}:${CHANGE_USER_ID}`,
    /** Owns the clean copies. Its tar, git and npm read content from outside, but never run it. */
    reviewer: "1000:1000",
    /** Has no rights beyond its own files. Runs only before anything from outside is in the machine. */
    root: "0:0",
} as const;

/** A user inside a machine. */
export type MachineUser = keyof typeof MACHINE_USERS;

/**
 * Names the folder of one clean copy.
 * @param name The copy's name, which the reviewer chooses.
 * @returns Its path inside the machine.
 */
export function buildCleanPath(name: string): string {
    return join(MACHINE_PATHS.cleanFolder, name);
}
