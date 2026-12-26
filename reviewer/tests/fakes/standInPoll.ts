// Stands in for a poll with two sessions under review. Each session is a shell with a child of its
// own, as Claude Code can have. It prints the IDs of all four processes on one line, then waits.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { killRunningProcessesOnExit, runProcess } from "../../utils/runProcess.ts";

const RETRY_DELAY_MILLISECONDS = 10;
// With the delay above, a wait of 10 seconds.
const RETRY_LIMIT = 1000;
// The sessions end on their own after this, so a failing test leaves nothing behind for long.
const SESSION_SECONDS = 20;
const SESSION_SCRIPT = `sleep ${SESSION_SECONDS} & echo "$$ $!" > "$1.new"; mv "$1.new" "$1"; wait`;

async function startSession(idFile: string): Promise<number[]> {
    void runProcess({
        arguments: ["-c", SESSION_SCRIPT, "session", idFile],
        command: "/bin/sh",
        environment: { PATH: "/usr/bin:/bin" },
        outputLimitBytes: 1024,
        timeoutMilliseconds: SESSION_SECONDS * 1000,
        workingDirectory: "/",
    });
    for (let attempt = 0; attempt < RETRY_LIMIT; attempt += 1) {
        const ids = await readFile(idFile, "utf8").catch(() => null);
        if (ids !== null) {
            return ids.trim().split(" ").map(Number);
        }
        await sleep(RETRY_DELAY_MILLISECONDS);
    }
    throw new Error("a stand-in session did not start");
}

killRunningProcessesOnExit();
const root = await mkdtemp(join(tmpdir(), "reviewer-stand-in-poll-"));
const sessions = await Promise.all([startSession(join(root, "first")), startSession(join(root, "second"))]);
await rm(root, { force: true, recursive: true });
process.stdin.on("data", () => {
    throw new Error("a bug in the poll");
});
process.stdout.write(`${JSON.stringify(sessions.flat())}\n`);
