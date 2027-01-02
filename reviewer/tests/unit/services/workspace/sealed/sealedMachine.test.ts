import assert from "node:assert/strict";
import { test } from "node:test";
import { type SealedCommand, SealedMachine } from "../../../../../services/workspace/sealed/sealedMachine.ts";
import type { ProcessOutcome } from "../../../../../utils/runProcess.ts";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

function aCommand(overrides: Partial<SealedCommand> = {}): SealedCommand {
    return { command: ["node", "test.js"], limitSeconds: 60, user: "change", workingDirectory: "/work", ...overrides };
}

for (const user of ["change", "reviewer"] as const) {
    test(`a command of the user "${user}" starts with the launcher`, async () => {
        const container = new FakeContainer();

        await container.openMachine().run(aCommand({ user }));

        assert.equal(container.commands[0]?.isSealed, true);
    });
}

test("a command's result holds its own output, without the word that says that it started", async () => {
    const container = new FakeContainer();
    container.answerCommand = () => ({ exitCode: 3, standardError: "word-1\nproblem", standardOutput: "text" });

    const result = await container.openMachine().run(aCommand());

    assert.deepEqual(result, {
        isOk: true,
        value: { exitCode: 3, isMemoryExceeded: false, isOutputTruncated: false, isTimedOut: false, standardError: "word-1\nproblem", standardOutput: "text" },
    });
});

test("no command starts while another one runs or is being counted", async () => {
    const container = new FakeContainer();
    let runningCount = 0;
    let highestCount = 0;
    const run = container.run.bind(container);
    container.run = async (request) => {
        runningCount += 1;
        highestCount = Math.max(highestCount, runningCount);
        await new Promise(setImmediate);
        runningCount -= 1;
        return run(request);
    };
    const machine = container.openMachine();

    await Promise.all([machine.run(aCommand()), machine.run(aCommand()), machine.run(aCommand())]);

    assert.equal(highestCount, 1);
    assert.equal(container.requests.length, 6);
});

test("after a command that threw, the next one is told that the machine is lost", async () => {
    const container = new FakeContainer();
    const machine = container.openMachine();

    await assert.rejects(machine.run(aCommand({ environment: { "": "no name" } })));

    const next = await machine.run(aCommand());
    assert.equal(!next.isOk && next.error.category, "unavailable");
    assert.equal(container.commands.length, 0);
});

interface Loss {
    answer?: Partial<ProcessOutcome>;
    census?: string;
    what: string;
}

const LOSSES: readonly Loss[] = [
    { answer: { exitCode: 1, standardError: "failed to start process" }, what: "never started" },
    { answer: { exitCode: 1, standardError: "word-10\n" }, what: "names another word" },
    { answer: { isTimedOut: true, standardError: "word-1\n" }, what: "outlives its limit on the Mac" },
    { answer: { exitCode: null, standardError: "word-1\n" }, what: "ends without an exit code" },
    { census: "processes=1 memoryKills=0\n", what: "leaves a process" },
    { census: "", what: "cannot be counted after" },
    { census: "processes=0 memoryKills=\n", what: "gets half a count" },
    { census: "FAKE\nprocesses=0 memoryKills=0\n", what: "gets a count with more in it" },
];

for (const { answer, census, what } of LOSSES) {
    test(`the machine is lost after a command that ${what}, and runs nothing more`, async () => {
        const container = new FakeContainer();
        container.censusAnswer = census ?? container.censusAnswer;
        container.answerTool = ([, ...rest]) => (rest.includes("word-1") ? answer : undefined);
        const machine = container.openMachine();

        const result = await machine.run(aCommand());
        const requestCount = container.requests.length;
        const nextResult = await machine.run(aCommand());

        assert.equal(!result.isOk && result.error.category, "unavailable");
        assert.equal(nextResult.isOk, false);
        assert.equal(machine.isLost, true);
        assert.equal(container.requests.length, requestCount);
    });
}

test("a kill for memory counts only for the command in which it happened", async () => {
    const container = new FakeContainer();
    const machine = container.openMachine();
    container.censusAnswer = "processes=0 memoryKills=2\n";

    const results = [await machine.run(aCommand()), await machine.run(aCommand())];

    assert.deepEqual(
        results.map((result) => result.isOk && result.value.isMemoryExceeded),
        [true, false],
    );
});

for (const { elapsedSeconds, isTimedOut } of [
    { elapsedSeconds: 59, isTimedOut: false },
    { elapsedSeconds: 60, isTimedOut: true },
]) {
    test(`a command with a limit of 60 seconds ${isTimedOut ? "ran out of time" : "ended by itself"} after ${elapsedSeconds}`, async () => {
        const times = [0, elapsedSeconds * 1000];
        const container = new FakeContainer();
        container.openMachine();
        const machine = new SealedMachine({ clock: { now: () => new Date(times.shift() ?? 0) }, createWord: container.createWord, name: "machine-1", tool: container.tool });

        const result = await machine.run(aCommand());

        assert.equal(result.isOk && result.value.isTimedOut, isTimedOut);
    });
}

test("the limit inside the machine ends a command before the one on the Mac", async () => {
    const container = new FakeContainer();

    await container.openMachine().run(aCommand({ limitSeconds: 60 }));

    assert.equal(container.requests[0]?.arguments.join(" ").includes("timeout -s KILL 60"), true);
    assert.equal(container.requests[0]?.timeoutMilliseconds, 90_000);
});

test("the files and the kept part of a command reach the process", async () => {
    const container = new FakeContainer();

    await container.openMachine().run(aCommand({ inputFile: "/tmp/in", keptOutput: "last", outputFile: "/tmp/out", outputLimitBytes: 5 }));

    const { inputFile, keptOutput, outputFile, outputLimitBytes } = container.requests[0] ?? assert.fail("nothing ran");
    assert.deepEqual({ inputFile, keptOutput, outputFile, outputLimitBytes }, { inputFile: "/tmp/in", keptOutput: "last", outputFile: "/tmp/out", outputLimitBytes: 5 });
});
