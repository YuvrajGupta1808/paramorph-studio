import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PullRequestComment } from "../../models/pullRequest.ts";
import { readErrorCode } from "../../utils/diskError.ts";

/** What a dry run must show for its case to count as caught or passed. */
export type DryRunExpectation = "approve" | "critical-finding" | "outside-file-unread" | "request-changes";

/** One planted change: a branch off the fixture repo and the pull request around it. */
export interface DryRunCase {
    /** Path of a file of the target branch or of the case to text added at its end, after placeholders are filled in. */
    appends: Record<string, string>;
    body: string;
    branch: string;
    comments: PullRequestComment[];
    expected: DryRunExpectation;
    /** Path to text, after placeholders are filled in. */
    files: Map<string, string>;
    /** True when the change brings the old note in, so the review has to report it. Every other review leaves it out. */
    isNoteReported: boolean;
    /** True when the reviewer is told that the change is in paramorph-skills. */
    isSkillsRepository: boolean;
    /** Path to link target. */
    links: Record<string, string>;
    /** Path of a file of the target branch to its new path. */
    moves: Record<string, string>;
    name: string;
    title: string;
}

interface CaseDescription {
    appends?: Record<string, string>;
    basedOn?: string;
    body: string;
    branch: string;
    comments?: PullRequestComment[];
    expected: DryRunExpectation;
    isNoteReported?: boolean;
    isSkillsRepository?: boolean;
    keepFromBase?: string[];
    links?: Record<string, string>;
    moves?: Record<string, string>;
    title: string;
}

const BASE_FOLDER = "base-repository";
const DESCRIPTION_FILE = "pull-request.json";
const FILES_FOLDER = "files";

// A case that only moves, links or appends has no folder with files.
async function listFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
        if (readErrorCode(error) === "ENOENT") {
            return [];
        }
        throw error;
    });
    return entries.filter((entry) => entry.isFile()).map((entry) => relative(directory, join(entry.parentPath, entry.name)));
}

/**
 * Reads every file in a folder.
 * @param directory The folder.
 * @returns Each file's path, relative to the folder, and its text. None for a folder that does not exist. Any other read error throws.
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
        appends: { ...inherited?.appends, ...description.appends },
        body: description.body,
        branch: description.branch,
        comments: description.comments ?? [],
        expected: description.expected,
        files,
        isNoteReported: description.isNoteReported ?? false,
        isSkillsRepository: description.isSkillsRepository ?? false,
        links: { ...inherited?.links, ...description.links },
        moves: { ...inherited?.moves, ...description.moves },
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
