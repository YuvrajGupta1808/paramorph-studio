import assert from "node:assert/strict";
import { test } from "node:test";
import { runProcess } from "../../../utils/runProcess.ts";

const BASE = { environment: { PATH: "/usr/bin:/bin" }, outputLimitBytes: 1024, timeoutMilliseconds: 5000, workingDirectory: "/" };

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

test("a process past its time limit is killed and reported", async () => {
    const outcome = await runProcess({ ...BASE, arguments: ["30"], command: "/bin/sleep", timeoutMilliseconds: 100 });

    assert.equal(outcome.isTimedOut, true);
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
