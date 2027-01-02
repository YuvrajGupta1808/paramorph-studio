import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { failOnDiskError, readErrorCode } from "../../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import type { ContainerTool } from "./containerTool.ts";
import { IMAGE_PLATFORM, IMAGE_REFERENCE } from "./machineArguments.ts";
import type { MachineProgram } from "./openSealedMachine.ts";

/** What getting ready uses. */
export interface PreparationServices {
    fetchFunction: typeof fetch;
    /** Where the downloaded programs stay. */
    programsDirectory: string;
    tool: ContainerTool;
}

const DOWNLOAD_LIMIT_BYTES = 16 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MILLISECONDS = 120_000;
const DOWNLOAD_TRY_LIMIT = 3;
const IMAGE_PULL_LIMIT_SECONDS = 30 * 60;
// studio's script tests need it, and the image has none. The hash is the one that the project publishes for this file.
const JQ = {
    address: "https://github.com/jqlang/jq/releases/download/jq-1.8.2/jq-linux-arm64",
    fileName: "jq-1.8.2-linux-arm64",
    hash: "8b85c817833814ddca00a144c33705546355afccf0cf39b188f3cdb48b852309",
} as const;
const JQ_NAME = "jq";
const SERVICE_START_SECONDS = 60;

function hasExpectedHash(bytes: Uint8Array): boolean {
    return createHash("sha256").update(bytes).digest("hex") === JQ.hash;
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

async function tryFetch(fetchFunction: typeof fetch): Promise<Uint8Array | null> {
    try {
        const response = await fetchFunction(JQ.address, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MILLISECONDS) });
        const size = Number(response.headers.get("content-length") ?? Number.NaN);
        // A size that is missing or too large is refused before anything is read.
        return response.ok && size <= DOWNLOAD_LIMIT_BYTES ? new Uint8Array(await response.arrayBuffer()) : null;
    } catch {
        // A timeout or a broken connection. The caller tries again and reports the last failure.
        return null;
    }
}

async function downloadProgram(fetchFunction: typeof fetch): Promise<Result<Uint8Array>> {
    for (let tryNumber = 1; tryNumber <= DOWNLOAD_TRY_LIMIT; tryNumber += 1) {
        const bytes = await tryFetch(fetchFunction);
        if (bytes !== null) {
            return hasExpectedHash(bytes) ? succeed(bytes) : fail("rejected", "the download of jq does not have the expected hash");
        }
    }
    return fail("unavailable", "jq could not be downloaded");
}

async function keepProgram({ fetchFunction, programsDirectory }: PreparationServices): Promise<Result<MachineProgram>> {
    const path = join(programsDirectory, JQ.fileName);
    const kept = await readKeptProgram(path);
    if (kept !== null && hasExpectedHash(kept)) {
        return succeed({ name: JQ_NAME, sourceFile: path });
    }
    const downloaded = await downloadProgram(fetchFunction);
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
    return succeed({ name: JQ_NAME, sourceFile: path });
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
 * digest, and jq, checked against its hash. What is there already is not fetched again.
 * @param services The container tool, fetch and the folder for jq.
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
