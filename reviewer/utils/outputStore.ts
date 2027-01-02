import { closeSync, openSync, writeSync } from "node:fs";
import { readErrorCode } from "./diskError.ts";
import { OWNER_ONLY_MODE } from "./ownerOnlyMode.ts";

/** Which part of an output stays when it is longer than its limit. */
export type KeptPart = "first" | "last";

/** Takes the output of a process as it comes. */
export interface OutputStore {
    /** Takes the next piece. It never blocks the process that writes it. */
    append(chunk: Buffer): void;
    /** Ends the store, after the last piece. */
    close(): void;
    /** What the disk answered when it refused a part of the output. Null while it took everything. */
    diskError: Error | null;
    /** True once a part of the output is not kept because of the limit. */
    isTruncated: boolean;
    /**
     * Reads what was kept as text.
     * @returns The text, or nothing for a store that writes to a file.
     */
    readText(): string;
}

/** Keeps the first or the last bytes of an output in memory, up to a limit. */
export class MemoryOutput implements OutputStore {
    chunks: Buffer[] = [];
    readonly diskError = null;
    isTruncated = false;
    keptPart: KeptPart;
    limitBytes: number;
    sizeBytes = 0;

    /**
     * @param limitBytes How much to keep.
     * @param keptPart Which end of a longer output to keep.
     */
    constructor(limitBytes: number, keptPart: KeptPart) {
        this.limitBytes = limitBytes;
        this.keptPart = keptPart;
    }

    append(chunk: Buffer): void {
        const isOverLimit = this.sizeBytes + chunk.length > this.limitBytes;
        this.isTruncated ||= isOverLimit;
        if (isOverLimit && this.keptPart === "first") {
            this.#keep(chunk.subarray(0, this.limitBytes - this.sizeBytes));
            return;
        }
        this.#keep(chunk);
        this.#dropFirstChunks();
    }

    close(): void {
        // Nothing to end: the text stays readable.
    }

    readText(): string {
        const kept = Buffer.concat(this.chunks);
        return kept.subarray(Math.max(0, kept.length - this.limitBytes)).toString("utf8");
    }

    // Even an empty part of a chunk would hold the whole chunk in memory.
    #keep(chunk: Buffer): void {
        if (chunk.length > 0) {
            this.chunks.push(chunk);
            this.sizeBytes += chunk.length;
        }
    }

    // A chunk goes only when the ones after it fill the limit alone, so the kept end is never too short.
    #dropFirstChunks(): void {
        while (this.sizeBytes - (this.chunks[0]?.length ?? 0) >= this.limitBytes && this.chunks.length > 1) {
            this.sizeBytes -= this.chunks.shift()?.length ?? 0;
        }
    }
}

/** Writes an output to a file, up to a limit. A tar file cannot go through text. */
export class FileOutput implements OutputStore {
    diskError: Error | null = null;
    fileDescriptor: number;
    isTruncated = false;
    limitBytes: number;
    sizeBytes = 0;

    /**
     * Creates the file. A file that is there already is an error, and so is any other problem of the disk.
     * @param path Where the output goes.
     * @param limitBytes How much to write.
     */
    constructor(path: string, limitBytes: number) {
        this.fileDescriptor = openSync(path, "wx", OWNER_ONLY_MODE);
        this.limitBytes = limitBytes;
    }

    append(chunk: Buffer): void {
        this.sizeBytes += chunk.length;
        this.isTruncated ||= this.sizeBytes > this.limitBytes;
        if (!this.isTruncated && this.diskError === null) {
            this.#write(chunk);
        }
    }

    close(): void {
        closeSync(this.fileDescriptor);
    }

    readText(): string {
        return "";
    }

    // A full disk is no fault of the process, so it is kept apart from the limit.
    #write(chunk: Buffer): void {
        try {
            for (let offset = 0; offset < chunk.length; ) {
                offset += writeSync(this.fileDescriptor, chunk, offset);
            }
        } catch (error) {
            if (!(error instanceof Error) || readErrorCode(error) === undefined) {
                throw error;
            }
            this.diskError = error;
        }
    }
}
