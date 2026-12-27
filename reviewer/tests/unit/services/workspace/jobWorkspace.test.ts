import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { isProtectedPath } from "../../../../services/review/protectedPaths.ts";
import { createWorkspaceOpener, type JobWorkspace } from "../../../../services/workspace/jobWorkspace.ts";
import { runProcess } from "../../../../utils/runProcess.ts";
import { aDiskError } from "../../../fakes/builders.ts";

const GIT = "/usr/bin/git";
const OUTSIDE_TEXT = "outside-canary-not-a-secret";

interface OriginRepository {
    baseCommitId: string;
    directory: string;
    headCommitId: string;
    outsideFile: string;
    root: string;
}

function git(directory: string, ...commandArguments: string[]): string {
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
    await writeFile(join(directory, "volume.ts"), "export const a = 1;\n");
    await mkdir(join(directory, ".github", "workflows"), { recursive: true });
    await writeFile(join(directory, ".github", "workflows", "ci.yml"), "name: CI\non: pull_request\n");
    git(directory, "add", ".");
    git(directory, "commit", "--quiet", "-m", "base");
    const baseCommitId = git(directory, "rev-parse", "HEAD");
    git(directory, "mv", ".github/workflows/ci.yml", "ci.yml");
    await writeFile(join(directory, "volume.ts"), "export const a = 2;\nexport const b = 3;\n");
    await writeFile(join(directory, "CLAUDE.md"), "# Rewritten by the pull request\n");
    await writeFile(join(directory, "logo.png"), Buffer.from([0, 1, 2, 0, 255]));
    await symlink(outsideFile, join(directory, "notes.md"));
    git(directory, "add", ".");
    git(directory, "update-index", "--add", "--cacheinfo", `160000,${baseCommitId},vendor/library`);
    git(directory, "commit", "--quiet", "-m", "head");
    return { baseCommitId, directory, headCommitId: git(directory, "rev-parse", "HEAD"), outsideFile, root };
}

let origin: OriginRepository;
let workspace: JobWorkspace;

before(async () => {
    origin = await createOrigin();
    const opened = await createWorkspaceOpener({ allowedProtocol: "file", gitPath: GIT, rootDirectory: origin.root, runProcess, timeoutMilliseconds: 60_000 })({
        baseCommitId: origin.baseCommitId,
        fetchSource: { authorizationHeader: null, remoteUrl: origin.directory },
        headCommitId: origin.headCommitId,
        mergeBaseCommitId: origin.baseCommitId,
    });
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
    const rootDirectory = join(origin.root, "missing");

    const openedFolder = await createWorkspaceOpener({ allowedProtocol: "file", gitPath: GIT, rootDirectory, runProcess, timeoutMilliseconds: 60_000 })({
        baseCommitId: origin.baseCommitId,
        fetchSource: { authorizationHeader: null, remoteUrl: origin.directory },
        headCommitId: origin.headCommitId,
        mergeBaseCommitId: origin.baseCommitId,
    });

    assert.deepEqual(openedFolder, { error: { category: "unavailable", message: "the job folder cannot be used (ENOENT)" }, isOk: false });
});

for (const [reason, overrides] of [
    ["the disk refuses it half-way", { runProcess: () => Promise.reject(aDiskError("ENOSPC")) }],
    ["the commits cannot be fetched", { allowedProtocol: "https" }],
] as const) {
    test(`a job folder does not stay when ${reason}`, async (t) => {
        const rootDirectory = await mkdtemp(join(tmpdir(), "reviewer-half-made-test-"));
        t.after(() => rm(rootDirectory, { force: true, recursive: true }));

        const openedFolder = await createWorkspaceOpener({ allowedProtocol: "file", gitPath: GIT, rootDirectory, runProcess, timeoutMilliseconds: 60_000, ...overrides })({
            baseCommitId: origin.baseCommitId,
            fetchSource: { authorizationHeader: null, remoteUrl: origin.directory },
            headCommitId: origin.headCommitId,
            mergeBaseCommitId: origin.baseCommitId,
        });

        assert.equal(openedFolder.isOk, false);
        assert.deepEqual(await readdir(rootDirectory), []);
    });
}

test("a fetch over a transport other than the one allowed is refused", async () => {
    const opened = await createWorkspaceOpener({ allowedProtocol: "https", gitPath: GIT, rootDirectory: origin.root, runProcess, timeoutMilliseconds: 60_000 })({
        baseCommitId: origin.baseCommitId,
        fetchSource: { authorizationHeader: null, remoteUrl: origin.directory },
        headCommitId: origin.headCommitId,
        mergeBaseCommitId: origin.baseCommitId,
    });

    assert.equal(opened.isOk, false);
});

test("a change past the diff limit reaches the review marked as cut", async () => {
    const root = await mkdtemp(join(tmpdir(), "reviewer-workspace-cut-test-"));
    const directory = join(root, "origin");
    execFileSync(GIT, ["init", "--quiet", "--initial-branch", "develop", directory]);
    await writeFile(join(directory, "README.md"), "# fixture\n");
    git(directory, "add", ".");
    git(directory, "commit", "--quiet", "-m", "base");
    const baseCommitId = git(directory, "rev-parse", "HEAD");
    // One line of 700 KB: a change GitHub counts as one line but which is past the 600 KB limit.
    await writeFile(join(directory, "data.txt"), `${"x".repeat(700 * 1024)}\n`);
    git(directory, "add", ".");
    git(directory, "commit", "--quiet", "-m", "head");
    const headCommitId = git(directory, "rev-parse", "HEAD");

    const opened = await createWorkspaceOpener({ allowedProtocol: "file", gitPath: GIT, rootDirectory: root, runProcess, timeoutMilliseconds: 60_000 })({
        baseCommitId,
        fetchSource: { authorizationHeader: null, remoteUrl: directory },
        headCommitId,
        mergeBaseCommitId: baseCommitId,
    });

    assert.ok(opened.isOk);
    assert.equal(opened.value.changeSet.isDiffTruncated, true);
    assert.equal(opened.value.changeSet.changedLineCount, 1);
    await opened.value.remove();
    await rm(root, { force: true, recursive: true });
});

test("a small change reaches the review whole", () => {
    assert.equal(workspace.changeSet.isDiffTruncated, false);
});
