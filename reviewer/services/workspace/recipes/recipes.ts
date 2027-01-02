import type { RepositoryIdentity } from "../../../models/repositoryIdentity.ts";
import { MACHINE_PATHS, MACHINE_PROGRAMS } from "../sealed/machineLayout.ts";
import type { Recipe, RecipeStep } from "./recipe.ts";
import { readJunitReport, readScriptTestReport } from "./testReport.ts";

const APP_BUILD_LIMIT_SECONDS = 5 * 60;
const APP_PORT = 4173;
const BROWSER_LIMIT_SECONDS = 5 * 60;
const RSPACK_PROGRAM = "node_modules/@rspack/cli/bin/rspack.js";
const SCENARIO_FILE = "scripts/scenario.mjs";
const TEST_LIMIT_SECONDS = 10 * 60;

// It stands below the constants that it is made of. It is one script, because everything that a command starts ends with it: the server would be gone
// before the browser opens the page. The build needs NODE_ENV=development, which leaves in the
// handle that the scenarios use.
const BROWSER_SCRIPT = `
set -euo pipefail
node ${RSPACK_PROGRAM} build --mode development
node ${RSPACK_PROGRAM} preview --port ${APP_PORT} --host 127.0.0.1 > "$TMPDIR/server.log" 2>&1 &
for second in $(seq 60); do
    if curl --silent --output /dev/null http://127.0.0.1:${APP_PORT}/; then break; fi
    sleep 1
done
if ! curl --silent --output /dev/null http://127.0.0.1:${APP_PORT}/; then
    cat "$TMPDIR/server.log" >&2
    exit 1
fi
CHROME=${MACHINE_PATHS.toolsFolder}/chromium.sh CHILI3D_URL=http://127.0.0.1:${APP_PORT} SCENARIO_OUT="$TMPDIR/scenarios" node ${SCENARIO_FILE}
`;

function buildAppScriptStep(name: string, file: string): RecipeStep {
    return {
        command: [MACHINE_PROGRAMS.node, file],
        environment: { NODE_ENV: "production" },
        limitSeconds: APP_BUILD_LIMIT_SECONDS,
        name,
        requiredFile: file,
    };
}

// It stands below the script that it uses. The build, the browser test and the tests peak at 2.7 GB.
const APP_RECIPE: Recipe = {
    browserTest: {
        command: [MACHINE_PROGRAMS.shell, "-c", BROWSER_SCRIPT],
        environment: { NODE_ENV: "development" },
        limitSeconds: BROWSER_LIMIT_SECONDS,
        name: "open the app in a browser",
        requiredFile: SCENARIO_FILE,
    },
    buildSteps: [
        {
            command: [MACHINE_PROGRAMS.node, RSPACK_PROGRAM, "build"],
            environment: { NODE_ENV: "production" },
            limitSeconds: APP_BUILD_LIMIT_SECONDS,
            name: "build the app",
        },
        buildAppScriptStep("build the plugins", "scripts/build-plugins.mjs"),
        buildAppScriptStep("build the offline files", "scripts/finalize-pwa.mjs"),
    ],
    diskGigabytes: 4,
    memoryMegabytes: 3072,
    processorCount: 4,
    suites: [
        {
            command: [MACHINE_PROGRAMS.node, "node_modules/@rstest/core/bin/rstest.js", "run", "--reporter=junit"],
            limitSeconds: TEST_LIMIT_SECONDS,
            name: "test the app",
            readReport: readJunitReport,
        },
    ],
};

const STUDIO_RECIPE: Recipe = {
    browserTest: null,
    buildSteps: [],
    diskGigabytes: 4,
    memoryMegabytes: 1536,
    processorCount: 2,
    suites: [
        {
            command: [
                ...[MACHINE_PROGRAMS.node, "--import", "./tests/fileTimeLimit.ts"],
                ...["--test", "--test-timeout=30000", "--test-reporter=junit", "tests/unit/**/*.test.ts"],
            ],
            folder: "reviewer",
            limitSeconds: TEST_LIMIT_SECONDS,
            name: "test the reviewer",
            readReport: readJunitReport,
            requiredFile: "reviewer/package.json",
        },
        {
            command: [MACHINE_PROGRAMS.shell, "standards/scripts/tests/run.sh"],
            limitSeconds: TEST_LIMIT_SECONDS,
            name: "test the scripts",
            readReport: readScriptTestReport,
            requiredFile: "standards/scripts/tests/run.sh",
        },
    ],
};

// It stands last because it is made of the recipes above.
const RECIPES: Readonly<Record<string, Recipe>> = {
    "paramorph-app": APP_RECIPE,
    "paramorph-studio": STUDIO_RECIPE,
};

/**
 * Finds the recipe of a repo.
 * @param repository The repo, from the reviewer's own list.
 * @returns The recipe, or null for a repo that has none. Its code is never run.
 */
export function findRecipe(repository: RepositoryIdentity): Recipe | null {
    return Object.hasOwn(RECIPES, repository.name) ? (RECIPES[repository.name] ?? null) : null;
}
