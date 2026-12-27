// Isolation check: Claude Code, started the way a review starts it, loads nothing from a repo that holds a skill, a hook
// and a setting. Run with: npm run isolation-check (needs a Claude Code login).
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_TIMEOUT_MILLISECONDS, ClaudeCodeReviewer } from "../../services/claude/claudeCodeReviewer.ts";
import { findExecutable } from "../../utils/findExecutable.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { killRunningProcessesOnExit, type ProcessRequest, runProcess } from "../../utils/runProcess.ts";
import { plantAgentFiles, PLANTED_SKILL_NAME } from "./plantedAgentFiles.ts";
import { findLoadedFiles, readSessionStart, withStreamedOutput } from "./sessionStart.ts";

const JOB_FOLDER = "job";
const PROMPT = "There is no change to review. Answer with two empty lists.";
// The repo itself is the stricter start: Claude Code looks for a repo's files in its start folder, so only the flags keep them out.
const START_FOLDERS: ReadonlyMap<string, string> = new Map([
    ["the folder above the repo, as in a review", "."],
    ["the repo itself", JOB_FOLDER],
]);

/**
 * Runs one session with the arguments and the environment of a review.
 * @param root An empty folder. The repo is made inside it.
 * @param startFolder Where Claude Code starts, seen from the root.
 * @param claudePath The Claude Code CLI.
 * @returns One line for each thing that came from the repo, or a failure when the session failed or does not say what it loaded.
 */
async function findWhatLoads(root: string, startFolder: string, claudePath: string): Promise<Result<string[]>> {
    const hookTracePath = join(root, "hook-has-run");
    await plantAgentFiles(join(root, JOB_FOLDER), hookTracePath);
    let streamedOutput = "";
    const runStreamed = async (request: ProcessRequest) => {
        const outcome = await runProcess({ ...request, arguments: withStreamedOutput(request.arguments) });
        streamedOutput = outcome.standardOutput;
        // The last message is the one that a review gets as its whole output.
        return { ...outcome, standardOutput: streamedOutput.trimEnd().split("\n").at(-1) ?? "" };
    };
    const reviewer = new ClaudeCodeReviewer({ claudePath, parentEnvironment: process.env, runProcess: runStreamed, timeoutMilliseconds: CLAUDE_TIMEOUT_MILLISECONDS });
    const review = await reviewer.review(PROMPT, join(root, startFolder), new Set(), "xhigh");
    if (!review.isOk) {
        return review;
    }
    const session = readSessionStart(streamedOutput);
    if (!session.isOk) {
        return session;
    }
    const hookLines = existsSync(hookTracePath) ? ["the repo's hook has run"] : [];
    return succeed([...findLoadedFiles(session.value, PLANTED_SKILL_NAME), ...hookLines]);
}

async function isIsolated(folderName: string, startFolder: string, claudePath: string): Promise<boolean> {
    const root = await mkdtemp(join(tmpdir(), "reviewer-isolation-"));
    try {
        const loaded = await findWhatLoads(root, startFolder, claudePath);
        const problems = loaded.isOk ? loaded.value : [loaded.error.message];
        const verdict = problems.length === 0 ? "PASS" : "FAIL";
        process.stdout.write(`${verdict} started in ${folderName}: ${problems.join("; ") || "nothing of the repo is loaded"}\n`);
        return problems.length === 0;
    } finally {
        await rm(root, { force: true, recursive: true });
    }
}

async function main(): Promise<number> {
    const claudePath = await findExecutable("claude", process.env.PATH ?? "");
    if (claudePath === null) {
        process.stderr.write("claude is not on the PATH.\n");
        return 1;
    }
    let isEveryRunIsolated = true;
    for (const [folderName, startFolder] of START_FOLDERS) {
        const isRunIsolated = await isIsolated(folderName, startFolder, claudePath);
        isEveryRunIsolated &&= isRunIsolated;
    }
    return isEveryRunIsolated ? 0 : 1;
}

killRunningProcessesOnExit();
process.exitCode = await main();
