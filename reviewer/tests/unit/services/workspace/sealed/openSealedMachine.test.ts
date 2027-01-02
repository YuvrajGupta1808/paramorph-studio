import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import { openSealedMachine } from "../../../../../services/workspace/sealed/openSealedMachine.ts";
import { aMachineSpecification, FakeContainer } from "../../../../fakes/fakeContainer.ts";

const JQ = { name: "jq", sourceFile: "/home/ada/machine/jq-1.8.2-linux-arm64" };
const SPECIFICATION = aMachineSpecification();

function listActions({ requests }: FakeContainer): string[] {
    return requests.map((request) => request.arguments[0] ?? "");
}

test("a machine opens under a new name, and closing it leaves nothing", async () => {
    const container = new FakeContainer();

    const opened = await openSealedMachine(SPECIFICATION, [], container.services());
    const namesWhileOpen = [...container.machineNames, ...container.volumeNames];
    await (opened.isOk ? opened.value.close() : assert.fail(opened.error.message));

    assert.deepEqual(namesWhileOpen, ["paramorph-reviewer-word-1", "paramorph-reviewer-word-1-work"]);
    assert.equal(container.countLeftovers(), 0);
});

test("what a crash left is deleted before the next machine opens", async () => {
    const container = new FakeContainer();
    container.machineNames.add("left-by-a-crash");

    await openSealedMachine(SPECIFICATION, [], container.services());

    assert.equal(container.machineNames.has("left-by-a-crash"), false);
    assert.equal(listActions(container).indexOf("delete") < listActions(container).indexOf("run"), true);
});

test("the machine gets the reviewer's programs as root, from files, and the folders close before the probe", async () => {
    const container = new FakeContainer();

    await openSealedMachine(SPECIFICATION, [JQ], container.services());

    const placed = container.commands.filter((command) => command.inputFile !== undefined);
    assert.deepEqual(
        placed.map(({ command, inputFile, user }) => [basename(inputFile ?? ""), command.at(-1), user]),
        [
            ["chromium.sh", "/work/tools/chromium.sh", "0:0"],
            ["collector.py", "/work/tools/collector.py", "0:0"],
            ["launcher.py", "/work/tools/launcher.py", "0:0"],
            ["sealProbe.py", "/work/tools/sealProbe.py", "0:0"],
            ["jq-1.8.2-linux-arm64", "/work/tools/jq", "0:0"],
        ],
    );
    assert.deepEqual(container.commands[3]?.command, ["/usr/bin/chmod", "755", "/work"]);
    assert.deepEqual([container.commands.at(-1)?.command.at(-1), container.commands.at(-1)?.user], ["/work/tools/sealProbe.py", "1001:1001"]);
});

test("a machine whose settings differ is unsealed and does not stay", async () => {
    const container = new FakeContainer();
    container.specification = aMachineSpecification({ memoryMegabytes: 8192 });

    const opened = await openSealedMachine(SPECIFICATION, [], container.services());

    assert.deepEqual(opened, { error: { category: "unsealed", message: "the sealed machine is not sealed: resources" }, isOk: false });
    assert.equal(container.countLeftovers(), 0);
});

test("a machine whose probe opened a connection is unsealed and does not stay", async () => {
    const container = new FakeContainer();
    const answer = { canWriteWorkFolder: false, capabilities: 0, ioUringError: "ENOSYS", networkInterfaces: ["lo"], userId: 1001, vsockError: null };
    container.answerCommand = ({ command }) => (command.at(-1)?.endsWith("sealProbe.py") ? { standardOutput: JSON.stringify(answer) } : undefined);

    const opened = await openSealedMachine(SPECIFICATION, [], container.services());

    assert.equal(!opened.isOk && opened.error.message, "the sealed machine is not sealed: vsockError");
    assert.equal(container.countLeftovers(), 0);
});

test("a machine that opens at the third try is used", async () => {
    const container = new FakeContainer();
    let runCount = 0;
    container.answerTool = ([action]) => {
        runCount += action === "run" ? 1 : 0;
        return action === "run" && runCount < 3 ? { exitCode: 1 } : undefined;
    };

    const opened = await openSealedMachine(SPECIFICATION, [], container.services());

    assert.equal(opened.isOk, true);
    assert.equal(container.volumeNames.size, 1);
});

for (const { action, what } of [
    { action: "image", what: "without its image" },
    { action: "run", what: "that never starts" },
    { action: "inspect", what: "that nobody can describe" },
]) {
    test(`a machine ${what} is unavailable, and nothing is left`, async () => {
        const container = new FakeContainer();
        container.answerTool = (toolArguments) => (toolArguments[0] === action ? { exitCode: 1 } : undefined);

        const opened = await openSealedMachine(SPECIFICATION, [], container.services());

        assert.equal(!opened.isOk && opened.error.category, "unavailable");
        assert.equal(container.countLeftovers(), 0);
    });
}

test("a missing image is never fetched in the middle of a review", async () => {
    const container = new FakeContainer();
    container.answerTool = ([action]) => (action === "image" ? { exitCode: 1 } : undefined);

    await openSealedMachine(SPECIFICATION, [], container.services());

    assert.equal(listActions(container).includes("run"), false);
});

test("a program that cannot be placed makes the machine unavailable", async () => {
    const container = new FakeContainer();
    container.answerCommand = ({ inputFile }) => (inputFile === JQ.sourceFile ? { exitCode: 1 } : undefined);

    const opened = await openSealedMachine(SPECIFICATION, [JQ], container.services());

    assert.equal(!opened.isOk && opened.error.message, "jq could not be placed in the sealed machine");
    assert.equal(container.countLeftovers(), 0);
});

test("an exception leaves no machine either", async () => {
    const container = new FakeContainer();
    container.answerCommand = () => {
        throw new Error("a bug");
    };

    await assert.rejects(openSealedMachine(SPECIFICATION, [], container.services()), /a bug/);

    assert.equal(container.countLeftovers(), 0);
});

test("the guard for an early end stands while the machine is open, and only then", async () => {
    const container = new FakeContainer();
    const guarded = new Set<string>();
    const guardAgainstExit = (name: string) => {
        guarded.add(name);
        return () => guarded.delete(name);
    };

    const opened = await openSealedMachine(SPECIFICATION, [], container.services({ guardAgainstExit }));
    const countWhileOpen = guarded.size;
    await (opened.isOk ? opened.value.close() : assert.fail(opened.error.message));

    assert.deepEqual([countWhileOpen, guarded.size], [1, 0]);
});

test("the guard stays when the machine could not be deleted", async () => {
    const container = new FakeContainer();
    let callOffCount = 0;
    const guardAgainstExit = () => () => {
        callOffCount += 1;
    };

    const opened = await openSealedMachine(SPECIFICATION, [], container.services({ guardAgainstExit }));
    container.answerTool = ([action]) => (action === "delete" ? { exitCode: 1 } : undefined);
    await (opened.isOk ? opened.value.close() : assert.fail(opened.error.message));

    assert.equal(callOffCount, 0);
});
