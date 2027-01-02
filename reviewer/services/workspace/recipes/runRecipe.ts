import { join } from "node:path";
import { type Result, succeed } from "../../../utils/result.ts";
import type { CheckFolder, CheckFolders } from "../sealed/checkFolders.ts";
import { buildCleanPath, MACHINE_PROGRAMS } from "../sealed/machineLayout.ts";
import type { SealedOutcome } from "../sealed/sealedMachine.ts";
import type { Recipe, RecipeStep, TestSuite } from "./recipe.ts";
import type { TestReport } from "./testReport.ts";

/**
 * How a step ended:
 * - "failed": it ran to its end, or to its time limit, and did not pass,
 * - "missing": the commit lacks the file that the step needs,
 * - "no-result": the kernel killed it for its memory, so it says nothing about the code,
 * - "passed".
 */
export type StepVerdict = "failed" | "missing" | "no-result" | "passed";

/** One step of a recipe on one commit. */
export interface StepResult {
    name: string;
    outcome: SealedOutcome | null;
    /** What a suite counted. Null for a step that runs no tests, and for a suite without a report. */
    report: TestReport | null;
    verdict: StepVerdict;
}

const FILE_LIMIT_SECONDS = 30;

// Exit code 0 alone is not enough for a suite: one that ran no test at all ends with it too.
function judgeStep(outcome: SealedOutcome, isSuite: boolean, report: TestReport | null): StepVerdict {
    if (outcome.isMemoryExceeded) {
        return "no-result";
    }
    const hasTests = !isSuite || (report !== null && report.testCount > 0 && report.failedTests.length === 0);
    return outcome.exitCode === 0 && !outcome.isTimedOut && hasTests ? "passed" : "failed";
}

/** Runs the steps of a recipe on the clean copies in one machine. */
export class RecipeRunner {
    folders: CheckFolders;
    recipe: Recipe;

    /**
     * @param folders Gives each group of steps a fresh copy.
     * @param recipe The recipe of the repo.
     */
    constructor(folders: CheckFolders, recipe: Recipe) {
        this.folders = folders;
        this.recipe = recipe;
    }

    /**
     * Builds a commit. The steps share one fresh copy, because each uses what the one before it made.
     * @param copyName The clean copy.
     * @returns Each step up to the first that failed or has no result, or "unavailable" when the machine is lost. A missing step does not stop the build.
     */
    build(copyName: string): Promise<Result<StepResult[]>> {
        return this.#runInFreshCopy(copyName, this.recipe.buildSteps);
    }

    /**
     * Runs the full tests of a commit, each suite in a fresh copy.
     * @param copyName The clean copy.
     * @returns Each suite, or "unavailable" when the machine is lost.
     */
    async test(copyName: string): Promise<Result<StepResult[]>> {
        const results: StepResult[] = [];
        for (const suite of this.recipe.suites) {
            const result = await this.#runInFreshCopy(copyName, [suite]);
            if (!result.isOk) {
                return result;
            }
            results.push(...result.value);
        }
        return succeed(results);
    }

    /**
     * Opens the app of a commit in headless Chromium.
     * @param copyName The clean copy.
     * @returns The step, none for a repo without an app, or "unavailable" when the machine is lost.
     */
    openApp(copyName: string): Promise<Result<StepResult[]>> {
        return this.#runInFreshCopy(copyName, this.recipe.browserTest === null ? [] : [this.recipe.browserTest]);
    }

    async #runInFreshCopy(copyName: string, steps: readonly RecipeStep[]): Promise<Result<StepResult[]>> {
        if (steps.length === 0) {
            return succeed([]);
        }
        const folder = await this.folders.open(copyName);
        if (!folder.isOk) {
            return folder;
        }
        const results: StepResult[] = [];
        for (const step of steps) {
            const result = await this.#runStep(folder.value, copyName, step);
            if (!result.isOk) {
                return result;
            }
            results.push(result.value);
            if (result.value.verdict === "failed" || result.value.verdict === "no-result") {
                break;
            }
        }
        const closed = await this.folders.close(folder.value);
        return closed.isOk ? succeed(results) : closed;
    }

    async #runStep(folder: CheckFolder, copyName: string, step: RecipeStep | TestSuite): Promise<Result<StepResult>> {
        const isThere = await this.#hasRequiredFile(copyName, step);
        if (!isThere.isOk) {
            return isThere;
        }
        if (!isThere.value) {
            return succeed({ name: step.name, outcome: null, report: null, verdict: "missing" });
        }
        const outcome = await this.folders.run(folder, {
            command: step.command,
            environment: step.environment,
            folder: join(folder.treeFolder, step.folder ?? "."),
            // The report stands at the end of a long output.
            keptOutput: "last",
            limitSeconds: step.limitSeconds,
        });
        if (!outcome.isOk) {
            return outcome;
        }
        const isSuite = "readReport" in step;
        const report = isSuite ? step.readReport(outcome.value) : null;
        return succeed({ name: step.name, outcome: outcome.value, report, verdict: judgeStep(outcome.value, isSuite, report) });
    }

    // Looks in the clean copy, where no step before this one could delete or make the file.
    async #hasRequiredFile(copyName: string, { requiredFile }: RecipeStep): Promise<Result<boolean>> {
        if (requiredFile === undefined) {
            return succeed(true);
        }
        const outcome = await this.folders.machine.run({
            command: [MACHINE_PROGRAMS.test, "-f", join(buildCleanPath(copyName), requiredFile)],
            limitSeconds: FILE_LIMIT_SECONDS,
            user: "reviewer",
            workingDirectory: "/",
        });
        return outcome.isOk ? succeed(outcome.value.exitCode === 0) : outcome;
    }
}
