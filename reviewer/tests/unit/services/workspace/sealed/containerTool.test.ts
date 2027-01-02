import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

const STEP = { action: "list the machines", arguments: ["ls"] };

test("the container tool gets a fixed environment and no folder of the owner", async () => {
    const container = new FakeContainer();

    await container.tool.run({ arguments: ["ls"], outputLimitBytes: 10, timeoutMilliseconds: 10 });

    assert.deepEqual(container.requests, [
        {
            arguments: ["ls"],
            command: "/opt/test/container",
            environment: { HOME: "/home/ada", PATH: "/usr/bin:/bin" },
            outputLimitBytes: 10,
            timeoutMilliseconds: 10,
            workingDirectory: "/",
        },
    ]);
});

test("a step is tried again after a failure", async () => {
    const container = new FakeContainer();
    container.answerTool = () => (container.requests.length < 3 ? { exitCode: 1 } : { standardOutput: "done" });

    assert.deepEqual(await container.tool.manage(STEP), { isOk: true, value: "done" });
});

for (const { outcome, what } of [
    { outcome: { exitCode: 1, standardError: "text from the tool" }, what: "fails" },
    { outcome: { isTimedOut: true }, what: "runs too long" },
    { outcome: { isOutputTruncated: true }, what: "prints too much" },
    { outcome: { exitCode: null, spawnError: "ENOENT" }, what: "does not start" },
]) {
    test(`a step that ${what} three times is unavailable, and the message holds no output`, async () => {
        const container = new FakeContainer();
        container.answerTool = () => outcome;

        const result = await container.tool.manage(STEP);

        assert.deepEqual(result, { error: { category: "unavailable", message: "the container tool could not list the machines" }, isOk: false });
        assert.equal(container.requests.length, 3);
    });
}

test("an answer that is not JSON is unavailable", async () => {
    const container = new FakeContainer();
    container.answerTool = () => ({ standardOutput: "{" });

    const result = await container.tool.manageJson(STEP);

    assert.equal(!result.isOk && result.error.category, "unavailable");
});
