import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runProcess } from "../../utils/runProcess.ts";
import { failFile, startFileTimeLimit } from "../fileTimeLimit.ts";

const OPEN_TEST_FILE = "tests/fakes/openTestFile.ts";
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

test("a file past its limit exits as failed, and only once its results are written", (t) => {
    let finishResults: () => void = () => undefined;
    const exitMock = t.mock.method(process, "exit", (() => undefined) as unknown as typeof process.exit);
    t.mock.method(process.stderr, "write", (_text: string, onWritten: () => void) => onWritten());
    t.mock.method(process.stdout, "write", (_text: string, onWritten: () => void) => {
        finishResults = onWritten;
    });

    failFile();
    const earlyExitCount = exitMock.mock.callCount();
    finishResults();
    const exitCodes = exitMock.mock.calls.map((call) => call.arguments[0]);
    // The test's own result goes to standard output too.
    t.mock.restoreAll();

    assert.deepEqual([earlyExitCount, exitCodes], [0, [1]]);
});

/**
 * Runs Node in a real process, as `npm test` does but with a stopped clock.
 * @param nodeArguments What comes after the files that are loaded first.
 * @param environment The process's whole environment.
 * @returns How the process ended.
 */
function runWithStoppedClock(nodeArguments: string[], environment: Record<string, string> = {}) {
    return runProcess({
        arguments: ["--import", "./tests/fakes/stoppedClock.ts", "--import", "./tests/fileTimeLimit.ts", ...nodeArguments],
        command: process.execPath,
        environment,
        outputLimitBytes: 100_000,
        timeoutMilliseconds: 20_000,
        workingDirectory: REVIEWER_DIRECTORY,
    });
}

test("a run fails when something holds a file open past its limit", async () => {
    const { exitCode } = await runWithStoppedClock(["--test", OPEN_TEST_FILE]);

    assert.equal(exitCode, 1);
});

test("a run names the file that something held open past its limit", async () => {
    const { standardOutput } = await runWithStoppedClock(["--test", OPEN_TEST_FILE]);

    assert.match(standardOutput, /^✖ \S*openTestFile\.ts /m);
});

test("a file that something held open past its limit says which one it is", async () => {
    // As node --test starts the process of a file. The run itself reads the file's standard error only until the file ends.
    const { standardError } = await runWithStoppedClock([OPEN_TEST_FILE], { NODE_TEST_CONTEXT: "child-v8" });

    assert.equal(standardError, `${join(REVIEWER_DIRECTORY, OPEN_TEST_FILE)} did not end within 120 seconds\n`);
});

test("the process that waits for all files has no limit", async () => {
    const codePastLimit = 'import { mock } from "node:test"; mock.timers.tick(120_000);';

    const { exitCode } = await runWithStoppedClock(["--input-type=module", "--eval", codePastLimit]);

    assert.equal(exitCode, 0);
});
