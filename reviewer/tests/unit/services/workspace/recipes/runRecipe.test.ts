import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipe, RecipeStep, TestSuite } from "../../../../../services/workspace/recipes/recipe.ts";
import { RecipeRunner } from "../../../../../services/workspace/recipes/runRecipe.ts";
import { readJunitReport } from "../../../../../services/workspace/recipes/testReport.ts";
import { CheckFolders } from "../../../../../services/workspace/sealed/checkFolders.ts";
import type { ProcessOutcome } from "../../../../../utils/runProcess.ts";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

const EMPTY_REPORT = "<testsuites></testsuites>";
const FAILING_REPORT = '<testsuites><testcase name="works" classname="a.test.ts"><failure message="no"/></testcase></testsuites>';
const PASSING_REPORT = '<testsuites><testcase name="works" classname="a.test.ts"/></testsuites>';

function aStep(name: string, overrides: Partial<RecipeStep> = {}): RecipeStep {
    return { command: [name], limitSeconds: 60, name, ...overrides };
}

function aSuite(name: string): TestSuite {
    return { ...aStep(name), readReport: readJunitReport };
}

function aRecipe(overrides: Partial<Recipe> = {}): Recipe {
    return { browserTest: null, buildSteps: [aStep("first"), aStep("second")], diskGigabytes: 1, memoryMegabytes: 1024, processorCount: 2, suites: [aSuite("suite")], ...overrides };
}

function aRunner(answers: Record<string, Partial<ProcessOutcome>>, recipe: Recipe = aRecipe()): { container: FakeContainer; runner: RecipeRunner } {
    const container = new FakeContainer();
    container.answerCommand = ({ command }) => answers[command[0] ?? ""];
    return { container, runner: new RecipeRunner(new CheckFolders(container.openMachine()), recipe) };
}

for (const { answer, verdict, what } of [
    { answer: { standardOutput: PASSING_REPORT }, verdict: "passed", what: "ends with 0 and a report of tests that passed" },
    { answer: { exitCode: 1, standardOutput: PASSING_REPORT }, verdict: "failed", what: "fails with a report of tests that passed" },
    { answer: { standardOutput: FAILING_REPORT }, verdict: "failed", what: "ends with 0 and a report of a test that failed" },
    { answer: { standardOutput: EMPTY_REPORT }, verdict: "failed", what: "runs no test" },
    { answer: { standardOutput: "all tests passed" }, verdict: "failed", what: "prints no report" },
]) {
    test(`a suite that ${what} has ${verdict}`, async () => {
        const { runner } = aRunner({ suite: answer });

        const results = await runner.test("head");

        assert.deepEqual(results.isOk && results.value.map((result) => result.verdict), [verdict]);
    });
}

test("a suite that reaches its time limit has failed, whatever it printed", async () => {
    const { container, runner } = aRunner({});
    container.answerCommand = ({ command }) => {
        container.nowMilliseconds += command[0] === "suite" ? 60_000 : 0;
        return command[0] === "suite" ? { standardOutput: PASSING_REPORT } : undefined;
    };

    const results = await runner.test("head");

    assert.deepEqual(results.isOk && results.value.map((result) => result.verdict), ["failed"]);
});

test("a suite that the kernel killed for its memory says nothing about the code", async () => {
    const { container, runner } = aRunner({});
    container.answerCommand = ({ command }) => {
        if (command[0] !== "suite") {
            return undefined;
        }
        container.censusAnswer = "processes=0 memoryKills=1\n";
        return { exitCode: 137 };
    };

    const results = await runner.test("head");

    assert.deepEqual(results.isOk && results.value.map((result) => result.verdict), ["no-result"]);
});

test("the steps of a build share one copy, and a failed one is the last", async () => {
    const { container, runner } = aRunner({ first: { exitCode: 1 } });

    const results = await runner.build("head");

    assert.deepEqual(results.isOk && results.value.map(({ name, verdict }) => [name, verdict]), [["first", "failed"]]);
    assert.equal(
        container.commands.some(({ command }) => command[0] === "second"),
        false,
    );
});

test("each suite gets a fresh copy, and a failed one does not stop the next", async () => {
    const { container, runner } = aRunner({ one: { exitCode: 1 }, two: { standardOutput: PASSING_REPORT } }, aRecipe({ suites: [aSuite("one"), aSuite("two")] }));

    const results = await runner.test("head");

    const folders = container.commands.filter(({ command }) => ["one", "two"].includes(command[0] ?? "")).map((command) => command.workingDirectory);
    assert.deepEqual(results.isOk && results.value.map((result) => result.verdict), ["failed", "passed"]);
    assert.deepEqual(folders, ["/work/checks/1/tree", "/work/checks/2/tree"]);
});

test("a step whose file the commit lacks is missing, and the next one still runs", async () => {
    const recipe = aRecipe({ buildSteps: [aStep("first", { requiredFile: "scripts/build.mjs" }), aStep("second")] });
    const { container, runner } = aRunner({ "/usr/bin/test": { exitCode: 1 } }, recipe);

    const results = await runner.build("head");

    const looked = container.commands.find(({ command }) => command[0] === "/usr/bin/test");
    assert.deepEqual(results.isOk && results.value.map((result) => result.verdict), ["missing", "passed"]);
    assert.deepEqual([looked?.command.at(-1), looked?.user], ["/work/clean/head/scripts/build.mjs", "1000:1000"]);
});

test("a repo without an app opens none", async () => {
    const { container, runner } = aRunner({});

    assert.deepEqual(await runner.openApp("head"), { isOk: true, value: [] });
    assert.equal(container.commands.length, 0);
});

test("the app opens in a copy of its own, with the variables and the folder of its step", async () => {
    const { container, runner } = aRunner({}, aRecipe({ browserTest: aStep("browser", { environment: { NODE_ENV: "development" }, folder: "web" }) }));

    const results = await runner.openApp("head");

    const opened = container.commands.find(({ command }) => command[0] === "browser");
    assert.deepEqual(results.isOk && results.value.map((result) => result.verdict), ["passed"]);
    assert.deepEqual([opened?.environment.NODE_ENV, opened?.workingDirectory], ["development", "/work/checks/1/tree/web"]);
});

test("a lost machine gives no result, also when the step itself passed", async () => {
    const { container, runner } = aRunner({});
    container.answerCommand = ({ command }) => {
        if (command[0] === "suite") {
            container.censusAnswer = "processes=3 memoryKills=0\n";
        }
        return { standardOutput: PASSING_REPORT };
    };

    const results = await runner.test("head");

    assert.equal(!results.isOk && results.error.category, "unavailable");
});
