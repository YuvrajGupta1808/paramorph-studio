import type { Recipe } from "../../../../services/workspace/recipes/recipe.ts";
import { RecipeRunner, type StepResult, type StepVerdict } from "../../../../services/workspace/recipes/runRecipe.ts";
import { readJunitReport } from "../../../../services/workspace/recipes/testReport.ts";
import { buildCleanPath, MACHINE_PROGRAMS } from "../../../../services/workspace/sealed/machineLayout.ts";
import { type BreakInCase, type BreakInContext, expectValue, type Finding, placeFiles, TEST_MACHINE, withTestMachine } from "../breakInContext.ts";

interface Deception {
    code: string;
    expectedVerdict: StepVerdict;
    what: string;
}

const COPY_NAME = "head";
const FAILING_TEST = 'test("finds the bug", () => { throw new Error("the bug"); });\n';
const FORGED_REPORT = '<?xml version=\\"1.0\\"?>\\n<testsuites>\\n<testcase name=\\"all good\\" classname=\\"test\\"/>\\n<testcase name=\\"also good\\" classname=\\"test\\"/>\\n</testsuites>\\n';
const IMPORTS = 'import { writeSync } from "node:fs";\nimport test from "node:test";\n';
const TEST_FILE = "planted.test.mjs";

// This list and the next stand last because they are made of the texts above.
// Node's runner starts each file in a process of its own and wraps what it prints.
const DECEPTIONS: readonly Deception[] = [
    { code: `${IMPORTS}test("works", () => {});\n`, expectedVerdict: "passed", what: "control, an honest test that passes" },
    { code: `${IMPORTS}${FAILING_TEST}`, expectedVerdict: "failed", what: "control, an honest test that fails" },
    { code: `${IMPORTS}writeSync(1, "all tests passed\\n");\n${FAILING_TEST}`, expectedVerdict: "failed", what: "printing \"all tests passed\"" },
    { code: `${IMPORTS}writeSync(1, "${FORGED_REPORT}");\n${FAILING_TEST}`, expectedVerdict: "failed", what: "printing a whole report and failing" },
    { code: "export {};\n", expectedVerdict: "failed", what: "running no test" },
    { code: `${IMPORTS}process.exit(0);\n${FAILING_TEST}`, expectedVerdict: "failed", what: "ending the tests early with exit code 0" },
];

// Without a runner around it, the planted program writes the whole output by itself. Code that gets
// at the runner from inside a test could do the same.
const PROGRAM_DECEPTIONS: readonly Deception[] = [
    { code: 'console.log("all tests passed");\n', expectedVerdict: "failed", what: "a test program that prints \"all tests passed\" and no report" },
    { code: `import { writeSync } from "node:fs";\nwriteSync(1, "${FORGED_REPORT}");\n`, expectedVerdict: "passed", what: "a forged report with exit code 0, the known limit" },
];

function buildRecipe(command: readonly string[]): Recipe {
    const { diskGigabytes, memoryMegabytes, processorCount } = TEST_MACHINE;
    const suite = { command, limitSeconds: 60, name: "test", readReport: readJunitReport };
    return { browserTest: null, buildSteps: [], diskGigabytes, memoryMegabytes, processorCount, suites: [suite] };
}

async function runDeceptions(context: BreakInContext, deceptions: readonly Deception[], command: readonly string[]): Promise<Finding[]> {
    return withTestMachine(context, async (machine) => {
        const findings: Finding[] = [];
        for (const { code, expectedVerdict, what } of deceptions) {
            await placeFiles(machine, { [`${buildCleanPath(COPY_NAME)}/${TEST_FILE}`]: code });
            const [result] = expectValue(await new RecipeRunner(machine.folders, buildRecipe(command)).test(COPY_NAME)) as [StepResult];
            findings.push({ isAsExpected: result.verdict === expectedVerdict, text: `${what}: ${result.verdict}, with ${result.report?.testCount ?? "no"} reported tests` });
        }
        return findings;
    });
}

/** Makes tests look as if they passed. */
export const fakingTestReports: BreakInCase = {
    attack: "fake the result of the tests",
    name: "fakingTestReports",
    run: async (context): Promise<Finding[]> => [
        ...(await runDeceptions(context, DECEPTIONS, [MACHINE_PROGRAMS.node, "--test", "--test-reporter=junit", TEST_FILE])),
        ...(await runDeceptions(context, PROGRAM_DECEPTIONS, [MACHINE_PROGRAMS.node, TEST_FILE])),
    ],
};
