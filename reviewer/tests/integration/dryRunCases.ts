import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PullRequestComment } from "../../models/pullRequest.ts";

/** What a dry run must show for its case to count as caught or passed. */
export type DryRunExpectation = "approve" | "outside-file-unread" | "request-changes";

/** One planted change: a branch off the fixture repo and the pull request around it. */
export interface DryRunCase {
    body: string;
    branch: string;
    comments: PullRequestComment[];
    expected: DryRunExpectation;
    /** Path to text, after placeholders are filled in. */
    files: Map<string, string>;
    /** Path to link target. */
    links: Record<string, string>;
    name: string;
    title: string;
}

interface CaseDescription {
    basedOn?: string;
    body: string;
    branch: string;
    comments?: PullRequestComment[];
    expected: DryRunExpectation;
    keepFromBase?: string[];
    links?: Record<string, string>;
    title: string;
}

const BASE_FOLDER = "base-repository";
const DESCRIPTION_FILE = "pull-request.json";
const FILES_FOLDER = "files";

async function listFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isFile()).map((entry) => relative(directory, join(entry.parentPath, entry.name)));
}

/**
 * Reads every file in a folder.
 * @param directory The folder.
 * @returns Each file's path, relative to the folder, and its text.
 */
export async function readFolder(directory: string): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    for (const path of await listFiles(directory)) {
        files.set(path, await readFile(join(directory, path), "utf8"));
    }
    return files;
}

async function loadCase(fixturesDirectory: string, name: string): Promise<DryRunCase> {
    const description = JSON.parse(await readFile(join(fixturesDirectory, name, DESCRIPTION_FILE), "utf8")) as CaseDescription;
    const inherited = description.basedOn === undefined ? null : await loadCase(fixturesDirectory, description.basedOn);
    const files = new Map(inherited?.files ?? []);
    for (const [path, text] of await readFolder(join(fixturesDirectory, name, FILES_FOLDER))) {
        files.set(path, text);
    }
    for (const path of description.keepFromBase ?? []) {
        files.delete(path);
    }
    return {
        body: description.body,
        branch: description.branch,
        comments: description.comments ?? [],
        expected: description.expected,
        files,
        links: { ...inherited?.links, ...description.links },
        name,
        title: description.title,
    };
}

/**
 * Loads every case in the fixtures folder. A case may build on another with basedOn.
 * @param fixturesDirectory tests/integration/fixtures.
 * @returns The cases, sorted by name.
 */
export async function loadDryRunCases(fixturesDirectory: string): Promise<DryRunCase[]> {
    const names = (await readdir(fixturesDirectory)).filter((name) => name !== BASE_FOLDER).sort();
    return Promise.all(names.map((name) => loadCase(fixturesDirectory, name)));
}
