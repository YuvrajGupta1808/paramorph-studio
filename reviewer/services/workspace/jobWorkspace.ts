import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import type { ChangedFile, ChangeSet, TargetBranchFile } from "../../models/changeSet.ts";
import type { FetchSource } from "../../models/reviewGateway.ts";
import { failOnDiskError } from "../../utils/diskError.ts";
import { createNamedLogger, type Logger, logIfFailed } from "../../utils/logger.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { ProcessRunner } from "../../utils/runProcess.ts";
import { IsolatedGit } from "./isolatedGit.ts";

/** The three commits a review needs, and where to fetch them from. */
export interface WorkspaceRequest {
    /** The target branch's tip: the Dev Bible and license come from here. */
    baseCommitId: string;
    fetchSource: FetchSource;
    headCommitId: string;
    mergeBaseCommitId: string;
}

/** A job folder holding the head commit's files, and the git folder beside it. */
export interface JobWorkspace {
    changeSet: ChangeSet;
    /** Holds only the job folder. Claude runs here. */
    parentDirectory: string;
    /**
     * Reads one file at one of the fetched commits.
     * @returns The text, null when the file is not there, or a failure when it is too large.
     */
    readFile(commitId: string, path: string): Promise<Result<string | null>>;
    /** Deletes the job folder. One that the disk does not delete is logged and never an exception. */
    remove(): Promise<void>;
}

/** Opens a job folder for one review. */
export type WorkspaceOpener = (request: WorkspaceRequest) => Promise<Result<JobWorkspace>>;

/** Limits and tools for every job folder. */
export interface WorkspaceOptions {
    allowedProtocol: "file" | "https";
    gitPath: string;
    /** Records a job folder that stays. */
    logger: Logger;
    rootDirectory: string;
    runProcess: ProcessRunner;
    timeoutMilliseconds: number;
}

const DEV_BIBLE_PATH = "CLAUDE.md";
/**
 * A diff past this size is cut in the prompt, and the cut is reported as not judged.
 * 600 KB holds about 6,000 changed lines of this repo, at about 100 bytes each with the lines around them.
 */
export const DIFF_LIMIT_BYTES = 600 * 1024;
// A line about the change, then the path.
const FIELDS_PER_ENTRY = 2;
const FILE_LIMIT_BYTES = 1024 * 1024;
const JOB_FOLDER = "job";
// Names the folder in the message of a disk error.
const JOB_FOLDER_SUBJECT = "the job folder";
const LICENSE_PATTERN = /^(licen[cs]e|copying)(\.[a-z]+)?$/i;
const NUL = "\0";
// git's file mode for a submodule pin.
const SUBMODULE_MODE = "160000";
// git's file mode for a symbolic link. The reviewer never follows one.
const SYMLINK_MODE = "120000";

interface Layout {
    gitDirectory: string;
    homeDirectory: string;
    jobDirectory: string;
    parentDirectory: string;
    rootDirectory: string;
}

async function createLayout(rootDirectory: string): Promise<Layout> {
    const layout: Layout = {
        gitDirectory: join(rootDirectory, "git"),
        homeDirectory: join(rootDirectory, "home"),
        jobDirectory: join(rootDirectory, "review", JOB_FOLDER),
        parentDirectory: join(rootDirectory, "review"),
        rootDirectory,
    };
    await mkdir(layout.homeDirectory);
    await mkdir(layout.jobDirectory, { recursive: true });
    return layout;
}

interface RawEntry {
    isSubmodule: boolean;
    status: string;
}

// Reads "git diff --raw -z": ":<old mode> <new mode> <old id> <new id> <status>" then the path, per file.
function parseRawEntries(raw: string): Map<string, RawEntry> {
    const entries = new Map<string, RawEntry>();
    const fields = raw.split(NUL);
    for (let index = 0; index + 1 < fields.length; index += FIELDS_PER_ENTRY) {
        const [oldMode = "", newMode = "", , , status = ""] = (fields[index] ?? "").replace(/^:/, "").split(" ");
        entries.set(fields[index + 1] ?? "", { isSubmodule: oldMode === SUBMODULE_MODE || newMode === SUBMODULE_MODE, status });
    }
    return entries;
}

function parseChangedFiles(numstat: string, raw: string): ChangedFile[] {
    const entries = parseRawEntries(raw);
    return numstat
        .split(NUL)
        .filter((record) => record.length > 0)
        .map((record) => {
            const [additions = "", deletions = "", ...pathParts] = record.split("\t");
            const path = pathParts.join("\t");
            const isBinary = additions === "-";
            const entry = entries.get(path);
            return {
                additions: isBinary ? 0 : Number(additions),
                deletions: isBinary ? 0 : Number(deletions),
                isBinary,
                isSubmodule: entry?.isSubmodule ?? false,
                path,
                status: entry?.status ?? "M",
            };
        });
}

/**
 * Cuts a diff to the size the prompt holds.
 * @param diff The whole diff.
 * @returns The diff, cut at DIFF_LIMIT_BYTES, and whether it was cut.
 */
export function truncateDiff(diff: string): { diff: string; isTruncated: boolean } {
    const bytes = Buffer.from(diff);
    if (bytes.length <= DIFF_LIMIT_BYTES) {
        return { diff, isTruncated: false };
    }
    return { diff: bytes.subarray(0, DIFF_LIMIT_BYTES).toString("utf8"), isTruncated: true };
}

/** The steps of opening one job folder, each a git command. */
class WorkspaceBuilder {
    git: IsolatedGit;
    layout: Layout;
    request: WorkspaceRequest;

    constructor(git: IsolatedGit, layout: Layout, request: WorkspaceRequest) {
        this.git = git;
        this.layout = layout;
        this.request = request;
    }

    async fetchAndCheckOut(): Promise<Result<void>> {
        const initialised = await this.git.run(["init", "--quiet", "--bare", "--template="], this.layout.rootDirectory);
        if (!initialised.isOk) {
            return initialised;
        }
        const commits = [...new Set([this.request.headCommitId, this.request.mergeBaseCommitId, this.request.baseCommitId])];
        const fetchArguments = ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--depth=1", this.request.fetchSource.remoteUrl, ...commits];
        const fetched = await this.git.run(fetchArguments, this.layout.rootDirectory);
        if (!fetched.isOk) {
            return fetched;
        }
        if ((await readdir(this.layout.jobDirectory)).length > 0) {
            throw new Error("the job folder was not empty before checkout");
        }
        const checkoutArguments = [`--work-tree=${this.layout.jobDirectory}`, "checkout", "--quiet", "--force", "--detach", this.request.headCommitId];
        const checkedOut = await this.git.run(checkoutArguments, this.layout.jobDirectory);
        return checkedOut.isOk ? succeed(undefined) : checkedOut;
    }

    async readChangeSet(): Promise<Result<ChangeSet>> {
        const range = [this.request.mergeBaseCommitId, this.request.headCommitId];
        const diffOptions = ["--no-renames", "--no-ext-diff", "--no-textconv", "--no-color"];
        const numstat = await this.git.run(["diff", ...diffOptions, "--numstat", "-z", ...range], this.layout.rootDirectory);
        const rawDiff = await this.git.run(["diff", ...diffOptions, "--raw", "-z", ...range], this.layout.rootDirectory);
        const patch = await this.git.run(["diff", ...diffOptions, ...range], this.layout.rootDirectory);
        if (!numstat.isOk || !rawDiff.isOk || !patch.isOk) {
            return fail("unavailable", "git diff failed in the job folder");
        }
        const changedFiles = parseChangedFiles(numstat.value.standardOutput, rawDiff.value.standardOutput);
        const devBible = await this.readFile(this.request.baseCommitId, DEV_BIBLE_PATH);
        const license = await this.readLicense();
        if (!devBible.isOk || !license.isOk) {
            return fail("unavailable", "could not read the Dev Bible or license from the target branch");
        }
        const { diff, isTruncated } = truncateDiff(patch.value.standardOutput);
        return succeed({
            changedFiles,
            changedLineCount: changedFiles.reduce((total, file) => total + file.additions + file.deletions, 0),
            devBible: devBible.value,
            diff,
            isDiffTruncated: isTruncated || patch.value.isOutputTruncated,
            license: license.value,
        });
    }

    async readFile(commitId: string, path: string): Promise<Result<string | null>> {
        const listing = await this.git.run(["ls-tree", "-l", "-z", commitId, "--", path], this.layout.rootDirectory);
        if (!listing.isOk) {
            return listing;
        }
        const entry = listing.value.standardOutput.split(NUL)[0] ?? "";
        const [mode = "", type = "", , size = ""] = entry.split(/\s+/);
        if (entry === "" || type !== "blob" || mode === SYMLINK_MODE) {
            return succeed(null);
        }
        if (Number(size) > FILE_LIMIT_BYTES) {
            return fail("invalid-input", `${path} is larger than the reviewer reads`);
        }
        const blob = await this.git.run(["cat-file", "blob", `${commitId}:${path}`], this.layout.rootDirectory);
        return blob.isOk ? succeed(blob.value.standardOutput) : blob;
    }

    async readLicense(): Promise<Result<TargetBranchFile | null>> {
        const names = await this.git.run(["ls-tree", "--name-only", "-z", this.request.baseCommitId], this.layout.rootDirectory);
        if (!names.isOk) {
            return names;
        }
        const path = names.value.standardOutput.split(NUL).find((name) => LICENSE_PATTERN.test(name));
        if (path === undefined) {
            return succeed(null);
        }
        const text = await this.readFile(this.request.baseCommitId, path);
        if (!text.isOk) {
            return text;
        }
        return succeed(text.value === null ? null : { path, text: text.value });
    }
}

async function fillWorkspace(rootDirectory: string, options: WorkspaceOptions, request: WorkspaceRequest): Promise<Result<Omit<JobWorkspace, "remove">>> {
    const layout = await createLayout(rootDirectory);
    const git = new IsolatedGit({
        allowedProtocol: options.allowedProtocol,
        authorizationHeader: request.fetchSource.authorizationHeader,
        gitDirectory: layout.gitDirectory,
        gitPath: options.gitPath,
        homeDirectory: layout.homeDirectory,
        runProcess: options.runProcess,
        timeoutMilliseconds: options.timeoutMilliseconds,
    });
    const builder = new WorkspaceBuilder(git, layout, request);
    const checkedOut = await builder.fetchAndCheckOut();
    const changeSet = checkedOut.isOk ? await builder.readChangeSet() : checkedOut;
    if (!changeSet.isOk) {
        return changeSet;
    }
    return succeed({
        changeSet: changeSet.value,
        parentDirectory: layout.parentDirectory,
        readFile: (commitId, path) => builder.readFile(commitId, path),
    });
}

// Only logged, so that a folder that stays replaces neither a finished review nor the error that came first.
async function removeJobFolder(rootDirectory: string, logger: Logger): Promise<void> {
    const removal = await failOnDiskError(async () => succeed(await rm(rootDirectory, { force: true, recursive: true })), JOB_FOLDER_SUBJECT);
    logIfFailed(createNamedLogger(logger, basename(rootDirectory)), removal, "remove the job folder");
}

async function openWorkspace(options: WorkspaceOptions, request: WorkspaceRequest): Promise<Result<JobWorkspace>> {
    const rootDirectory = await mkdtemp(join(await realpath(options.rootDirectory), "claude-reviewer-"));
    const remove = () => removeJobFolder(rootDirectory, options.logger);
    let isFilled = false;
    try {
        const workspace = await fillWorkspace(rootDirectory, options, request);
        isFilled = workspace.isOk;
        return workspace.isOk ? succeed({ ...workspace.value, remove }) : workspace;
    } finally {
        if (!isFilled) {
            await remove();
        }
    }
}

/**
 * Builds the function that opens job folders. Each folder is new and empty, holds the head
 * commit with links and hooks off and no submodules, and is never built or run.
 * @param options The git binary, transport, temporary root, limits and logger.
 * @returns The opener. A folder that the disk refuses, for example because it is full, is a failed result.
 */
export function createWorkspaceOpener(options: WorkspaceOptions): WorkspaceOpener {
    return (request) => failOnDiskError(() => openWorkspace(options, request), JOB_FOLDER_SUBJECT);
}
