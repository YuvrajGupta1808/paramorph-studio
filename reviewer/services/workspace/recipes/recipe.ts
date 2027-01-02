import type { ReportReader } from "./testReport.ts";

/** One command of a recipe. It comes from the installed reviewer, never from the change. */
export interface RecipeStep {
    command: readonly string[];
    environment?: Readonly<Record<string, string>>;
    /** Relative to the root of the repo. The root, when nothing is given. */
    folder?: string;
    limitSeconds: number;
    /** What the step does, for the review: "build the app". */
    name: string;
    /** A file that the step needs. A commit without it has no such step. */
    requiredFile?: string;
}

/** A step that runs tests. */
export interface TestSuite extends RecipeStep {
    readReport: ReportReader;
}

/** How to build, test and open one repo inside a sealed machine. */
export interface Recipe {
    /** Opens the app in headless Chromium, in a build of its own. */
    browserTest: RecipeStep | null;
    buildSteps: readonly RecipeStep[];
    diskGigabytes: number;
    memoryMegabytes: number;
    processorCount: number;
    suites: readonly TestSuite[];
}
