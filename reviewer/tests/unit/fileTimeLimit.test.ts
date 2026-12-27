import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runProcess } from "../../utils/runProcess.ts";
import { startFileTimeLimit } from "../fileTimeLimit.ts";

const REVIEWER_DIRECTORY = join(import.meta.dirname, "..", "..");

async function readTestScript(): Promise<string> {
    return JSON.parse(await readFile(join(REVIEWER_DIRECTORY, "package.json"), "utf8")).scripts.test;
}

test("npm test does not force its files to exit, which loses results", async () => {
    assert.doesNotMatch(await readTestScript(), /--test-force-exit/);
});

test("npm test loads the time limit of a file", async () => {
    assert.match(await readTestScript(), /--import \.\/tests\/fileTimeLimit\.ts /);
});

test("a test file that something holds open is ended after 120 seconds, and not before", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let endCount = 0;
    startFileTimeLimit(() => {
        endCount += 1;
    });

    t.mock.timers.tick(119_999);
    const earlyEndCount = endCount;
    t.mock.timers.tick(1);

    assert.deepEqual([earlyEndCount, endCount], [0, 1]);
});

/**
 * Runs a file that passes its test and stays open, in real processes whose timers run out sooner.
 * @param changes What differs from a run as `npm test` starts it.
 * @returns How the first process ended.
 */
function runOpenTestFile(changes: { environment?: Record<string, string>; flags?: string[] } = {}) {
    const { environment = {}, flags = ["--test"] } = changes;
    return runProcess({
        arguments: ["--import", "./tests/fakes/fastTimers.ts", "--import", "./tests/fileTimeLimit.ts", ...flags, "tests/fakes/openTestFile.ts"],
        command: process.execPath,
        environment,
        outputLimitBytes: 100_000,
        timeoutMilliseconds: 20_000,
        workingDirectory: REVIEWER_DIRECTORY,
    });
}

test("a run fails when something holds a file open past its limit", async () => {
    const { exitCode } = await runOpenTestFile();

    assert.equal(exitCode, 1);
});

test("a run goes on until it can name the file that something held open past its limit", async () => {
    const { standardOutput } = await runOpenTestFile();

    assert.match(standardOutput, /^✖ \S*openTestFile\.ts /m);
});

test("a file that something held open past its limit says so", async () => {
    // As node --test starts the process of a file. The run itself reads the file's standard error only until the file ends.
    const { standardError } = await runOpenTestFile({ environment: { NODE_TEST_CONTEXT: "child-v8" }, flags: [] });

    assert.equal(standardError, "this test file did not end within 120 seconds\n");
});
