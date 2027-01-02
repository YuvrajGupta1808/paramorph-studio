import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { isProtectedPath } from "../../../../services/review/protectedPaths.ts";
import { createWorkspaceOpener, type JobWorkspace, type WorkspaceOptions, type WorkspaceRequest } from "../../../../services/workspace/jobWorkspace.ts";
import { type ProcessOutcome, type ProcessRunner, runProcess } from "../../../../utils/runProcess.ts";
import { buildDiskError, buildProcessOutcome } from "../../../fakes/builders.ts";
import { RecordingLogger } from "../../../fakes/fakeServices.ts";

const FILE_LIMIT_BYTES = 1024 * 1024;
const GIT = "/usr/bin/git";
const OUTSIDE_TEXT = "outside-canary-not-a-secret";
// The folder in each job folder that holds only the checkout.
const PARENT_FOLDER = "review";
const REMOVAL_LINE_PATTERN = /^error claude-reviewer-\w+: could not remove the job folder: the job folder cannot be used \(EACCES\)$/;

interface OriginRepository {
    baseCommitId: string;
    directory: string;
    headCommitId: string;
    outsideFile: string;
    root: string;
}

function runGit(directory: string, ...commandArguments: string[]): string {
    const identity = ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid", "-c", "commit.gpgsign=false"];
    return execFileSync(GIT, [...identity, ...commandArguments], { cwd: directory, encoding: "utf8" }).trim();
}

async function createOrigin(): Promise<OriginRepository> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-workspace-test-"));
    const directory = join(root, "origin");
    const outsideFile = join(root, "outside.txt");
    await writeFile(outsideFile, OUTSIDE_TEXT);
    execFileSync(GIT, ["init", "--quiet", "--initial-branch", "develop", directory]);
    await writeFile(join(directory, "CLAUDE.md"), "# Dev Bible on develop\n");
    await writeFile(join(directory, "LICENSE"), "MIT License\n");
    // Unchanged by the pull request, and one at the size limit of a file that is read and one past it.
    await writeFile(join(directory, "at-limit.txt"), "a".repeat(FILE_LIMIT_BYTES));
    await writeFile(join(directory, "past-limit.txt"), "a".repeat(FILE_LIMIT_BYTES + 1));
    await writeFile(join(directory, "volume.ts"), "export const a = 1;\n");
    await mkdir(join(directory, ".github", "workflows"), { recursive: true });
    await writeFile(join(directory, ".github", "workflows", "ci.yml"), "name: CI\non: pull_request\n");
    runGit(directory, "add", ".");
    runGit(directory, "commit", "--quiet", "-m", "base");
    const baseCommitId = runGit(directory, "rev-parse", "HEAD");
    runGit(directory, "mv", ".github/workflows/ci.yml", "ci.yml");
    await writeFile(join(directory, "volume.ts"), "export const a = 2;\nexport const b = 3;\n");
    await writeFile(join(directory, "CLAUDE.md"), "# Rewritten by the pull request\n");
    await writeFile(join(directory, "logo.png"), Buffer.from([0, 1, 2, 0, 255]));
    await symlink(outsideFile, join(directory, "notes.md"));
    runGit(directory, "add", ".");
    runGit(directory, "update-index", "--add", "--cacheinfo", `160000,${baseCommitId},vendor/library`);
    runGit(directory, "commit", "--quiet", "-m", "head");
    return { baseCommitId, directory, headCommitId: runGit(directory, "rev-parse", "HEAD"), outsideFile, root };
}

let origin: OriginRepository;
let workspace: JobWorkspace;

/** Opens a job folder for the origin repo's change, with what a test sets differently. */
function openJobFolder(options: Partial<WorkspaceOptions> = {}, request: Partial<WorkspaceRequest> = {}) {
    const openWorkspace = createWorkspaceOpener({ allowedProtocol: "file", gitPath: GIT, logger: new RecordingLogger(), rootDirectory: origin.root, runProcess, timeoutMilliseconds: 60_000, ...options });
    return openWorkspace({
        baseCommitId: origin.baseCommitId,
        fetchSource: { authorizationHeader: null, remoteUrl: origin.directory },
        headCommitId: origin.headCommitId,
        mergeBaseCommitId: origin.baseCommitId,
        ...request,
    });
}

before(async () => {
    origin = await createOrigin();
    const opened = await openJobFolder();
    assert.ok(opened.isOk, opened.isOk ? "" : opened.error.message);
    workspace = opened.value;
});

after(async () => {
    await workspace.remove();
    await rm(origin.root, { force: true, recursive: true });
});

test("the parent folder holds only the job folder, and the job folder has no git folder", async () => {
    assert.deepEqual(await readdir(workspace.parentDirectory), ["job"]);
    assert.ok(!(await readdir(join(workspace.parentDirectory, "job"))).includes(".git"));
});

test("a link in the change is checked out as a plain file that does not reach outside", async () => {
    const notes = join(workspace.parentDirectory, "job", "notes.md");

    const stats = await lstat(notes);

    assert.equal(stats.isSymbolicLink(), false);
    assert.equal(await readFile(notes, "utf8"), origin.outsideFile);
});

test("a submodule is never fetched", async () => {
    assert.deepEqual(await readdir(join(workspace.parentDirectory, "job", "vendor", "library")).catch(() => []), []);
});

test("the change lists every file with its status, and marks binary files", () => {
    const files = Object.fromEntries(workspace.changeSet.changedFiles.map((file) => [file.path, `${file.status}${file.isBinary ? " binary" : ""}`]));

    assert.deepEqual(files, { ".github/workflows/ci.yml": "D", "CLAUDE.md": "M", "ci.yml": "A", "logo.png": "A binary", "notes.md": "A", "vendor/library": "A", "volume.ts": "M" });
    assert.deepEqual(workspace.changeSet.changedFiles.filter((file) => file.isSubmodule).map((file) => file.path), ["vendor/library"]);
    assert.match(workspace.changeSet.diff, /\+export const b = 3;/);
});

test("a protected file that is moved away still counts under its old path", () => {
    const protectedPaths = workspace.changeSet.changedFiles.map((file) => file.path).filter(isProtectedPath);

    assert.deepEqual(protectedPaths, [".github/workflows/ci.yml"]);
});

test("the Dev Bible and license come from the target branch, not the pull request", () => {
    assert.equal(workspace.changeSet.devBible, "# Dev Bible on develop\n");
    assert.deepEqual(workspace.changeSet.license, { path: "LICENSE", text: "MIT License\n" });
});

test("a file is read at a named commit, and a link or missing file reads as nothing", async () => {
    const head = await workspace.readFile(origin.headCommitId, "volume.ts");
    const link = await workspace.readFile(origin.headCommitId, "notes.md");
    const missing = await workspace.readFile(origin.baseCommitId, "logo.png");

    assert.deepEqual([head.isOk && head.value, link.isOk && link.value, missing.isOk && missing.value], ["export const a = 2;\nexport const b = 3;\n", null, null]);
});

test("a job folder that the disk refuses is a failure and not an exception", async () => {
    const openedFolder = await openJobFolder({ rootDirectory: join(origin.root, "missing") });

    assert.deepEqual(openedFolder, { error: { category: "unavailable", message: "the job folder cannot be used (ENOENT)" }, isOk: false });
});

for (const [ending, processOutcome, error] of [
    ["fails", { exitCode: 128 }, { category: "unavailable", message: "git checkout failed with exit code 128" }],
    ["takes too long", { exitCode: null, isTimedOut: true }, { category: "timeout", message: "git checkout timed out" }],
] as const) {
    test(`a checkout that ${ending} is named in the failure, without the job folder's path`, async () => {
        const endCheckout: ProcessRunner = async (request) => (request.arguments.includes("checkout") ? buildProcessOutcome(processOutcome) : runProcess(request));

        const openedFolder = await openJobFolder({ runProcess: endCheckout });

        assert.deepEqual(openedFolder, { error, isOk: false });
    });
}

/** @returns An empty folder for job folders. It is removed at the test's end, also with a job folder that keepJobFolder kept. */
async function createRootDirectory(t: TestContext): Promise<string> {
    const rootDirectory = await mkdtemp(join(tmpdir(), "reviewer-root-test-"));
    t.after(async () => {
        for (const name of await readdir(rootDirectory)) {
            await chmod(join(rootDirectory, name, PARENT_FOLDER), 0o700);
        }
        await rm(rootDirectory, { force: true, recursive: true });
    });
    return rootDirectory;
}

/** Makes the disk refuse to delete a job folder: nothing in a folder without write rights can be deleted. */
const keepJobFolder = (parentDirectory: string) => chmod(parentDirectory, 0o500);

/** @returns A git whose job folder the disk does not delete, and whose first command ends as the test says. */
const createKeepingGit = (endCommand: () => ProcessOutcome): ProcessRunner => async ({ workingDirectory }) => {
    await keepJobFolder(join(workingDirectory, PARENT_FOLDER));
    return endCommand();
};

for (const [reason, options] of [
    ["the disk refuses it half-way", { runProcess: () => Promise.reject(buildDiskError("ENOSPC")) }],
    ["the commits cannot be fetched", { allowedProtocol: "https" }],
] as const) {
    test(`a job folder does not stay when ${reason}`, async (t) => {
        const rootDirectory = await createRootDirectory(t);

        await openJobFolder({ ...options, rootDirectory });

        assert.deepEqual(await readdir(rootDirectory), []);
    });
}

test("a job folder that the disk does not delete after a review is logged", async (t) => {
    const logger = new RecordingLogger();
    const openedFolder = await openJobFolder({ logger, rootDirectory: await createRootDirectory(t) });
    assert.ok(openedFolder.isOk);
    await keepJobFolder(openedFolder.value.parentDirectory);

    await openedFolder.value.remove();

    assert.match(logger.lines.join("\n"), REMOVAL_LINE_PATTERN);
});

test("a job folder that the disk does not delete leaves the failure that came first", async (t) => {
    const keepingGit = createKeepingGit(() => buildProcessOutcome({ isTimedOut: true }));

    const openedFolder = await openJobFolder({ rootDirectory: await createRootDirectory(t), runProcess: keepingGit });

    assert.deepEqual(openedFolder, { error: { category: "timeout", message: "git init timed out" }, isOk: false });
});

test("a job folder that the disk does not delete leaves the exception that came first", async (t) => {
    const keepingGit = createKeepingGit(() => {
        throw new Error("a bug");
    });

    await assert.rejects(openJobFolder({ rootDirectory: await createRootDirectory(t), runProcess: keepingGit }), /^Error: a bug$/);
});

test("a fetch over a transport other than the one allowed is refused", async () => {
    const opened = await openJobFolder({ allowedProtocol: "https" });

    assert.equal(opened.isOk, false);
});

test("a change past the diff limit reaches the review marked as cut", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-workspace-cut-test-"));
    const directory = join(root, "origin");
    execFileSync(GIT, ["init", "--quiet", "--initial-branch", "develop", directory]);
    await writeFile(join(directory, "README.md"), "# fixture\n");
    runGit(directory, "add", ".");
    runGit(directory, "commit", "--quiet", "-m", "base");
    const baseCommitId = runGit(directory, "rev-parse", "HEAD");
    // One line of 700 KB: a change GitHub counts as one line but which is past the 600 KB limit.
    await writeFile(join(directory, "data.txt"), `${"x".repeat(700 * 1024)}\n`);
    runGit(directory, "add", ".");
    runGit(directory, "commit", "--quiet", "-m", "head");
    const headCommitId = runGit(directory, "rev-parse", "HEAD");

    const opened = await openJobFolder({ rootDirectory: root }, { baseCommitId, fetchSource: { authorizationHeader: null, remoteUrl: directory }, headCommitId, mergeBaseCommitId: baseCommitId });

    assert.ok(opened.isOk);
    assert.equal(opened.value.changeSet.isDiffTruncated, true);
    assert.equal(opened.value.changeSet.changedLineCount, 1);
    await opened.value.remove();
    await rm(root, { force: true, recursive: true });
});

test("a small change reaches the review whole", () => {
    assert.equal(workspace.changeSet.isDiffTruncated, false);
});

test("a file at the size limit is read", async () => {
    const text = await workspace.readFile(origin.headCommitId, "at-limit.txt");

    assert.equal(text.isOk && text.value?.length, FILE_LIMIT_BYTES);
});

test("a file one byte past the size limit is refused", async () => {
    const text = await workspace.readFile(origin.headCommitId, "past-limit.txt");

    assert.deepEqual(text, { error: { category: "invalid-input", message: "past-limit.txt is larger than the reviewer reads" }, isOk: false });
});

for (const [failedStep, isFailing, message] of [
    ["git diff", (commandArguments: readonly string[]) => commandArguments.includes("diff"), "git diff failed in the job folder"],
    ["reading the Dev Bible", (commandArguments: readonly string[]) => commandArguments.includes("ls-tree"), "could not read the Dev Bible or license from the target branch"],
] as const) {
    test(`a job folder is not opened when ${failedStep} fails`, async () => {
        const failingGit: ProcessRunner = async (request) => (isFailing(request.arguments) ? buildProcessOutcome({ exitCode: 128 }) : runProcess(request));

        const openedFolder = await openJobFolder({ runProcess: failingGit });

        assert.deepEqual(openedFolder, { error: { category: "unavailable", message }, isOk: false });
    });
}
