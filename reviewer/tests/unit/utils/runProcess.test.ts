import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs, { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { runProcess } from "../../../utils/runProcess.ts";
import { aDiskError } from "../../fakes/builders.ts";

const BASE = { environment: { PATH: "/usr/bin:/bin" }, outputLimitBytes: 1024, timeoutMilliseconds: 5000, workingDirectory: "/" };

function aFolder(t: TestContext): string {
    const folder = mkdtempSync(join(tmpdir(), "run-process-"));
    t.after(() => rmSync(folder, { recursive: true }));
    return folder;
}

test("a process gets its input and only the environment given", async () => {
    const previous = process.env.GH_TOKEN;
    process.env.GH_TOKEN = "test-token-not-real";
    try {
        const outcome = await runProcess({ ...BASE, arguments: ["-c", 'cat; printf "%s" "${GH_TOKEN:-none}"'], command: "/bin/sh", input: "hello " });

        assert.equal(outcome.standardOutput, "hello none");
        assert.equal(outcome.exitCode, 0);
    } finally {
        if (previous === undefined) {
            delete process.env.GH_TOKEN;
        } else {
            process.env.GH_TOKEN = previous;
        }
    }
});

test("a process past its time limit is killed and reported", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const running = runProcess({ ...BASE, arguments: ["30"], command: "/bin/sleep" });
    t.mock.timers.tick(BASE.timeoutMilliseconds);
    const outcome = await running;

    // A process that a signal ended has no exit code.
    assert.deepEqual([outcome.isTimedOut, outcome.exitCode], [true, null]);
});

test("output past the limit is cut and reported", async () => {
    const outcome = await runProcess({ ...BASE, arguments: ["-c", "yes | head -c 5000"], command: "/bin/sh" });

    assert.equal(outcome.standardOutput.length, 1024);
    assert.equal(outcome.isOutputTruncated, true);
});

test("a command that cannot start is reported, not thrown", async () => {
    const outcome = await runProcess({ ...BASE, arguments: [], command: "/nonexistent/program" });

    assert.notEqual(outcome.spawnError, null);
});

test("a process that ends in the moment its time limit fires is reported, not thrown", async (t) => {
    // What macOS answers for a group whose processes have just ended.
    t.mock.method(process, "kill", () => {
        throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const running = runProcess({ ...BASE, arguments: ["-c", "exit 0"], command: "/bin/sh" });
    t.mock.timers.tick(BASE.timeoutMilliseconds);
    const outcome = await running;

    assert.equal(outcome.isTimedOut, true);
});

function isRunning(processId: number): boolean {
    try {
        // Signal 0 only asks whether the process exists.
        return process.kill(processId, 0);
    } catch {
        return false;
    }
}

const STOPS = [
    { exitCode: 1, howItStops: "exception" },
    { exitCode: 129, howItStops: "SIGHUP" },
    { exitCode: 130, howItStops: "SIGINT" },
    { exitCode: 143, howItStops: "SIGTERM" },
] as const;

for (const { exitCode, howItStops } of STOPS) {
    test(`no session is left when a poll with running sessions stops by ${howItStops}`, async () => {
        const standInPoll = spawn(process.execPath, [join(import.meta.dirname, "..", "..", "fakes", "standInPoll.ts")], { stdio: ["pipe", "pipe", "ignore"] });
        // A stand-in that ends without its line fails the test here, because no data would ever come.
        const earlyEnd = once(standInPoll, "exit").then(() => assert.fail("the stand-in ended early"));
        const [firstLine] = (await Promise.race([once(standInPoll.stdout, "data"), earlyEnd])) as [Buffer];
        const sessionIds = JSON.parse(firstLine.toString()) as number[];
        const wereRunning = sessionIds.map(isRunning);

        if (howItStops === "exception") {
            standInPoll.stdin.end("throw");
        } else {
            standInPoll.kill(howItStops);
        }
        const [reportedExitCode] = await once(standInPoll, "exit");
        // Real time, because the system tells nobody when a process ends that this test did not start. It can only be asked.
        for (let check = 0; check < 100 && sessionIds.some(isRunning); check += 1) {
            await sleep(20);
        }

        assert.deepEqual(wereRunning, [true, true, true, true]);
        assert.deepEqual(sessionIds.filter(isRunning), []);
        assert.equal(reportedExitCode, exitCode);
    });
}

test("a process reads a file as its input and writes its output to another", async (t) => {
    const folder = aFolder(t);
    const [inputFile, outputFile] = [join(folder, "input"), join(folder, "output")];
    writeFileSync(inputFile, "from a file");

    const outcome = await runProcess({ ...BASE, arguments: [], command: "/bin/cat", inputFile, outputFile });

    assert.equal(readFileSync(outputFile, "utf8"), "from a file");
    assert.equal(outcome.standardOutput, "");
});

test("an input file that is not there throws the disk's error, and the output file does not stay open", async (t) => {
    const folder = aFolder(t);
    const countOpenFiles = () => readdirSync("/dev/fd").length;
    const countBefore = countOpenFiles();

    await assert.rejects(runProcess({ ...BASE, arguments: [], command: "/bin/cat", inputFile: join(folder, "missing"), outputFile: join(folder, "output") }), { code: "ENOENT" });

    assert.equal(countOpenFiles(), countBefore);
});

test("a disk that fills up throws its error, and the output does not count as too long", async (t) => {
    const folder = aFolder(t);
    const writing = t.mock.method(fs, "writeSync", () => {
        throw aDiskError("ENOSPC");
    });
    syncBuiltinESMExports();
    t.after(() => {
        writing.mock.restore();
        syncBuiltinESMExports();
    });

    await assert.rejects(runProcess({ ...BASE, arguments: ["text"], command: "/bin/echo", outputFile: join(folder, "output") }), { code: "ENOSPC" });
});

test("the end of a long output is kept when it is asked for", async () => {
    const outcome = await runProcess({ ...BASE, arguments: ["-c", "yes | head -c 5000; printf end"], command: "/bin/sh", keptOutput: "last" });

    assert.equal(outcome.standardOutput.length, 1024);
    assert.match(outcome.standardOutput, /end$/);
});
