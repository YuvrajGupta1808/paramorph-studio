import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runProcess } from "../../../utils/runProcess.ts";

const BASE = { environment: { PATH: "/usr/bin:/bin" }, outputLimitBytes: 1024, timeoutMilliseconds: 5000, workingDirectory: "/" };

test("a process gets its input", async () => {
    const outcome = await runProcess({ ...BASE, arguments: [], command: "/bin/cat", input: "hello" });

    assert.deepEqual([outcome.standardOutput, outcome.exitCode], ["hello", 0]);
});

test("a process gets only the environment given", async () => {
    const previous = process.env.GH_TOKEN;
    process.env.GH_TOKEN = "test-token-not-real";
    try {
        const outcome = await runProcess({ ...BASE, arguments: ["-c", 'printf "%s" "${GH_TOKEN:-none}"'], command: "/bin/sh" });

        assert.equal(outcome.standardOutput, "none");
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
        // The system tells nobody when a process ends that this test did not start, so it is asked after each turn of the
        // event loop. A session that never ends fails the test at the time limit of the test run.
        while (sessionIds.some(isRunning)) {
            await setImmediate();
        }

        assert.deepEqual(wereRunning, [true, true, true, true]);
        assert.deepEqual(sessionIds.filter(isRunning), []);
        assert.equal(reportedExitCode, exitCode);
    });
}
