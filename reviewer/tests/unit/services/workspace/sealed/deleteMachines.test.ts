import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteAllMachines, deleteMachineOnExit } from "../../../../../services/workspace/sealed/deleteMachines.ts";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

const OPTIONS = { containerPath: "/opt/test/container", homeDirectory: "/home/ada", runProcess: () => assert.fail("nothing runs beside the exit") };

function aContainerWithLeftovers(): FakeContainer {
    const container = new FakeContainer();
    container.machineNames.add("machine-1");
    container.volumeNames.add("machine-1-work").add("machine-2-work");
    return container;
}

// The listener that deleteMachineOnExit adds runs when a process ends, and a test cannot end its own.
function takeExitListener(): () => void {
    const listener = process.listeners("exit").at(-1) as () => void;
    process.off("exit", listener);
    return listener;
}

test("everything that a crash left is deleted", async () => {
    const container = aContainerWithLeftovers();

    const result = await deleteAllMachines(container.tool);

    assert.equal(result.isOk, true);
    assert.equal(container.countLeftovers(), 0);
});

test("a machine without the reviewer's label is never deleted", async () => {
    const container = new FakeContainer();
    const foreign = [{ configuration: { labels: {} }, id: "a-database" }, { configuration: { labels: { "paramorph-reviewer": "another-value" } }, id: "another" }];
    container.answerTool = (toolArguments) => (toolArguments.includes("ls") ? { standardOutput: JSON.stringify(foreign) } : undefined);

    const result = await deleteAllMachines(container.tool);

    assert.equal(result.isOk, true);
    assert.equal(
        container.requests.some((request) => request.arguments.includes("delete")),
        false,
    );
});

test("a deletion that fails at first is done in a later round", async () => {
    const container = aContainerWithLeftovers();
    let failureCount = 0;
    container.answerTool = ([action]) => {
        const isFailure = action === "delete" && failureCount < 3;
        failureCount += isFailure ? 1 : 0;
        return isFailure ? { exitCode: 1 } : undefined;
    };

    const result = await deleteAllMachines(container.tool);

    assert.equal(result.isOk, true);
    assert.equal(container.countLeftovers(), 0);
});

test("a machine that only the last round deletes is gone, and not reported", async () => {
    const container = new FakeContainer();
    container.machineNames.add("machine-1");
    let failureCount = 0;
    container.answerTool = ([action]) => {
        // Each of the three rounds tries a deletion three times.
        const isFailure = action === "delete" && failureCount < 2 * 3;
        failureCount += isFailure ? 1 : 0;
        return isFailure ? { exitCode: 1 } : undefined;
    };

    const result = await deleteAllMachines(container.tool);

    assert.equal(result.isOk, true);
    assert.equal(failureCount, 6);
});

test("a machine that stays is reported", async () => {
    const container = aContainerWithLeftovers();
    container.answerTool = ([action]) => (action === "delete" ? { exitCode: 1 } : undefined);

    const result = await deleteAllMachines(container.tool);

    assert.deepEqual(result, { error: { category: "unavailable", message: "a sealed machine could not be deleted" }, isOk: false });
});

for (const { answer, what } of [
    { answer: { exitCode: 1 }, what: "fails" },
    { answer: { standardOutput: "{}" }, what: "has another form" },
]) {
    test(`a list that ${what} does not count as an empty one`, async () => {
        const container = new FakeContainer();
        container.answerTool = () => answer;

        assert.equal((await deleteAllMachines(container.tool)).isOk, false);
    });
}

test("a process that ends early deletes its machine and disk, with a second try for the machine", () => {
    const calls: string[] = [];
    deleteMachineOnExit(OPTIONS, "machine-1", (_path, toolArguments) => {
        calls.push(toolArguments.join(" "));
        return { isSuccessful: calls.length > 1 };
    });

    takeExitListener()();

    assert.deepEqual(calls, ["delete --force machine-1", "delete --force machine-1", "volume delete machine-1-work"]);
});

test("a process that deleted its machine has nothing to do when it ends", () => {
    const countBefore = process.listenerCount("exit");

    const callOff = deleteMachineOnExit(OPTIONS, "machine-1", () => assert.fail("nothing is left to delete"));
    callOff();

    assert.equal(process.listenerCount("exit"), countBefore);
});
