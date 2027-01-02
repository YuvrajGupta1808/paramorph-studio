import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadPackages } from "../../../../../services/workspace/packages/downloadPackages.ts";
import type { ProcessOutcome } from "../../../../../utils/runProcess.ts";
import { aDiskError } from "../../../../fakes/builders.ts";
import { aMachineSpecification, FakeContainer } from "../../../../fakes/fakeContainer.ts";

const ARCHIVE_FILE = "/tmp/job/packages.tar";
const FILES = { files: new Map([["package.json", "{}"]]) };

// The size and life of the machine that downloads, which the fake tool reports back.
function aContainer(answer: (program: string) => Partial<ProcessOutcome> | undefined = () => undefined): FakeContainer {
    const container = new FakeContainer();
    container.specification = aMachineSpecification({ lifetimeSeconds: 1320, memoryMegabytes: 1536 });
    container.answerCommand = ({ command }) => answer(command[0] ?? "");
    return container;
}

function countProgram(container: FakeContainer, program: string): number {
    return container.commands.filter(({ command }) => command[0] === program).length;
}

test("packages are downloaded in a machine with a network that holds no code and does not stay", async () => {
    const container = aContainer();

    const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    const runArguments = container.requests.find((request) => request.arguments[0] === "run")?.arguments;
    assert.deepEqual(result, { isOk: true, value: { archiveFile: ARCHIVE_FILE, kind: "downloaded" } });
    assert.equal(runArguments?.includes("--network"), false);
    assert.deepEqual(
        container.commands.flatMap(({ input }) => (input === undefined ? [] : [input])),
        ['{"package.json":"{}"}'],
    );
    assert.equal(container.countLeftovers(), 0);
});

test("the packages leave the machine as a file that is cut at 1 GB", async () => {
    const container = aContainer();

    await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    const packing = container.requests.find((request) => request.outputFile !== undefined);
    assert.deepEqual([packing?.outputFile, packing?.outputLimitBytes], [ARCHIVE_FILE, 1024 * 1024 * 1024]);
});

test("a broken connection is tried three times, each in a fresh folder", async () => {
    const container = aContainer((program) => (program === "/usr/bin/npm" ? { exitCode: 1, standardError: "npm error code ECONNRESET\n" } : undefined));

    const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    const folders = container.commands.filter(({ command }) => command[0] === "/usr/bin/npm").map((command) => command.workingDirectory);
    assert.equal(!result.isOk && result.error.category, "unavailable");
    assert.deepEqual(folders, ["/work/checks/1/packages", "/work/checks/2/packages", "/work/checks/3/packages"]);
});

for (const { code, kind } of [
    { code: "ENOSPC", kind: "over-limit" },
    { code: "EINTEGRITY", kind: "rejected" },
]) {
    test(`a download that ends with ${code} is ${kind} at once`, async () => {
        const container = aContainer((program) => (program === "/usr/bin/npm" ? { exitCode: 1, standardError: `npm error code ${code}\n` } : undefined));

        const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

        assert.equal(result.isOk && result.value.kind, kind);
        assert.equal(countProgram(container, "/usr/bin/npm"), 1);
        assert.equal(container.machineNames.size, 0);
    });
}

for (const { answer, expected, what } of [
    { answer: { isOutputTruncated: true }, expected: "over-limit", what: "too large" },
    { answer: { exitCode: 2 }, expected: "unavailable", what: "that cannot be packed" },
]) {
    test(`packages ${what} are ${expected}`, async () => {
        const container = aContainer((program) => (program === "/usr/bin/tar" ? answer : undefined));

        const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

        assert.equal(result.isOk ? result.value.kind : result.error.category, expected);
    });
}

test("packages that take too long to pack are over the limit", async () => {
    const container = aContainer();
    container.answerCommand = ({ command }) => {
        container.nowMilliseconds += command[0] === "/usr/bin/tar" ? 120_000 : 0;
        return command[0] === "/usr/bin/tar" ? { exitCode: 137 } : undefined;
    };

    const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    assert.equal(result.isOk && result.value.kind, "over-limit");
});

test("no machine means no packages", async () => {
    const container = aContainer();
    container.answerTool = ([action]) => (action === "run" ? { exitCode: 1 } : undefined);

    const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    assert.equal(!result.isOk && result.error.category, "unavailable");
});

test("a full disk of the Mac is not taken for packages that are too large", async () => {
    const container = aContainer((program) => {
        if (program === "/usr/bin/tar") {
            throw aDiskError("ENOSPC");
        }
        return undefined;
    });

    const result = await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    assert.deepEqual(result, { error: { category: "unavailable", message: "the file for the packages cannot be used (ENOSPC)" }, isOk: false });
    assert.equal(container.countLeftovers(), 0);
});

test("the machine lives longer than all tries and the packing together", async () => {
    const container = aContainer();

    await downloadPackages(FILES, ARCHIVE_FILE, container.services());

    const lifetimeSeconds = Number(container.requests.find((request) => request.arguments[0] === "run")?.arguments.at(-1));
    assert.equal(lifetimeSeconds > 3 * 300 + 120, true);
});
