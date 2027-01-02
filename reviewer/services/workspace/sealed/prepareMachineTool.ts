import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { failOnDiskError, readErrorCode } from "../../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import type { ContainerTool } from "./containerTool.ts";
import { IMAGE_PLATFORM, IMAGE_REFERENCE } from "./machineArguments.ts";
import type { MachineProgram } from "./openSealedMachine.ts";

/** One program for the machine that is downloaded once and checked against a fixed hash. */
export interface PinnedProgram {
    address: string;
    /** The name of the kept file on the Mac. */
    fileName: string;
    /** The SHA-256 hash, in hexadecimal digits. */
    hash: string;
    /** The name of the command in the machine. */
    name: string;
}

/** What getting ready uses. */
export interface PreparationServices {
    fetchFunction: typeof fetch;
    program: PinnedProgram;
    /** Where the downloaded programs stay. */
    programsDirectory: string;
    tool: ContainerTool;
}

/** studio's script tests need jq, and the image has none. The hash is the one in sha256sum.txt of the project's release. */
export const JQ_PROGRAM: PinnedProgram = {
    address: "https://github.com/jqlang/jq/releases/download/jq-1.8.2/jq-linux-arm64",
    fileName: "jq-1.8.2-linux-arm64",
    hash: "8b85c817833814ddca00a144c33705546355afccf0cf39b188f3cdb48b852309",
    name: "jq",
};

const DOWNLOAD_LIMIT_BYTES = 16 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MILLISECONDS = 120_000;
const DOWNLOAD_TRY_LIMIT = 3;
const IMAGE_PULL_LIMIT_SECONDS = 30 * 60;
const SERVICE_START_SECONDS = 60;

function hasExpectedHash(bytes: Uint8Array, hash: string): boolean {
    return createHash("sha256").update(bytes).digest("hex") === hash;
}

async function readKeptProgram(path: string): Promise<Uint8Array | null> {
    try {
        return await readFile(path);
    } catch (error) {
        if (readErrorCode(error) === "ENOENT") {
            return null;
        }
        throw error;
    }
}

async function tryFetch(fetchFunction: typeof fetch, address: string): Promise<Uint8Array | null> {
    try {
        const response = await fetchFunction(address, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MILLISECONDS) });
        const size = Number(response.headers.get("content-length") ?? Number.NaN);
        // A size that is missing or too large is refused before anything is read.
        return response.ok && size <= DOWNLOAD_LIMIT_BYTES ? new Uint8Array(await response.arrayBuffer()) : null;
    } catch {
        // A timeout or a broken connection. The caller tries again and reports the last failure.
        return null;
    }
}

async function downloadProgram(fetchFunction: typeof fetch, { address, hash, name }: PinnedProgram): Promise<Result<Uint8Array>> {
    for (let tryNumber = 1; tryNumber <= DOWNLOAD_TRY_LIMIT; tryNumber += 1) {
        const bytes = await tryFetch(fetchFunction, address);
        if (bytes !== null) {
            return hasExpectedHash(bytes, hash) ? succeed(bytes) : fail("rejected", `the download of ${name} does not have the expected hash`);
        }
    }
    return fail("unavailable", `${name} could not be downloaded`);
}

async function keepProgram({ fetchFunction, program, programsDirectory }: PreparationServices): Promise<Result<MachineProgram>> {
    const path = join(programsDirectory, program.fileName);
    const kept = await readKeptProgram(path);
    if (kept !== null && hasExpectedHash(kept, program.hash)) {
        return succeed({ name: program.name, sourceFile: path });
    }
    const downloaded = await downloadProgram(fetchFunction, program);
    if (!downloaded.isOk) {
        return downloaded;
    }
    // Another run never sees half a file, because it appears under its name only when it is whole.
    const draftFile = `${path}.${randomUUID()}`;
    await mkdir(programsDirectory, { recursive: true });
    try {
        await writeFile(draftFile, downloaded.value);
        await rename(draftFile, path);
    } finally {
        await rm(draftFile, { force: true });
    }
    return succeed({ name: program.name, sourceFile: path });
}

/**
 * Starts the service of the container tool when it does not run, for example after a restart of the Mac.
 * @param tool The container tool.
 * @returns Success once it runs, or "unavailable".
 */
export async function startContainerService(tool: ContainerTool): Promise<Result<void>> {
    const started = await tool.manage({
        action: "start its service",
        // Without the first option the tool asks a question, and nobody is there to answer it.
        arguments: ["system", "start", "--disable-kernel-install", "--timeout", String(SERVICE_START_SECONDS)],
        timeoutSeconds: 2 * SERVICE_START_SECONDS,
    });
    return started.isOk ? succeed(undefined) : started;
}

/**
 * Gets everything that a machine needs and that no review may fetch: the image, pinned by its
 * digest, and a program such as jq, checked against its hash. What is there already is not fetched again.
 * @param services The container tool, fetch, the program and the folder for it.
 * @returns The programs to place in a machine, "rejected" for a wrong hash, or "unavailable".
 */
export async function prepareMachineTool(services: PreparationServices): Promise<Result<MachineProgram[]>> {
    const { tool } = services;
    const started = await startContainerService(tool);
    if (!started.isOk) {
        return started;
    }
    const pulled = await tool.manage({
        action: "pull the image of the sealed machine",
        arguments: ["image", "pull", "--progress", "none", "--platform", IMAGE_PLATFORM, IMAGE_REFERENCE],
        timeoutSeconds: IMAGE_PULL_LIMIT_SECONDS,
    });
    if (!pulled.isOk) {
        return pulled;
    }
    const program = await failOnDiskError(() => keepProgram(services), "the folder for the programs of the sealed machine");
    return program.isOk ? succeed([program.value]) : program;
}
