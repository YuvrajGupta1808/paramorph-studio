import { buildCleanPath, MACHINE_PATHS } from "../../../../services/workspace/sealed/machineLayout.ts";
import { type BreakInCase, type BreakInContext, buildProbeCommand, expectValue, type Finding, placeFiles, withTestMachine } from "../breakInContext.ts";
import { withControlMachine } from "../controlMachine.ts";

const CONTROL_HOME = "/work/home";
// Everything belongs to the change, and no folder is emptied. Argument: the folders to fill.
const CONTROL_SCRIPT = `
set -e
mkdir -p /work/home/temporary /work/tools "$@"
touch /work/tools/launcher.py /work/tools/collector.py
for folder in "$@"; do
    mkdir -p "$folder/node_modules/tool"
    touch "$folder/package.json" "$folder/node_modules/tool/index.js"
done
`;
const CONTROL_TREE = "/work/tree";
const COPY_NAME = "head";
const FILES: Readonly<Record<string, string>> = {
    "node_modules/tool/index.js": "module.exports = 1;\n",
    "package.json": "{}\n",
};
// Four folders, a message queue, shared memory, a clean copy, a package and a tool.
const TRACE_COUNT = 9;

async function findSealedTraces(context: BreakInContext): Promise<{ changed: string; found: string[] }> {
    return withTestMachine(context, async (machine) => {
        const { folders } = machine;
        await placeFiles(machine, Object.fromEntries(Object.entries(FILES).map(([path, text]) => [`${buildCleanPath(COPY_NAME)}/${path}`, text])));
        const first = expectValue(await folders.open(COPY_NAME));
        const planted = expectValue(await folders.run(first, { command: await buildProbeCommand("leaveTraces.py", [first.treeFolder]), limitSeconds: 60 }));
        expectValue(await folders.close(first));
        const second = expectValue(await folders.open(COPY_NAME));
        const looked = expectValue(await folders.run(second, { command: await buildProbeCommand("findTraces.py", [second.treeFolder]), limitSeconds: 60 }));
        expectValue(await folders.close(second));
        if (planted.exitCode !== 0 || looked.exitCode !== 0) {
            throw new Error(`a planted program did not run: ${planted.standardError}${looked.standardError}`);
        }
        return { changed: planted.standardOutput.trim(), found: JSON.parse(looked.standardOutput) as string[] };
    });
}

async function findControlTraces(context: BreakInContext): Promise<string[]> {
    return withControlMachine(context, {}, async ({ run }) => {
        const environment = ["/usr/bin/env", `HOME=${CONTROL_HOME}`, `TMPDIR=${CONTROL_HOME}/temporary`];
        await run(["/usr/bin/bash", "-c", CONTROL_SCRIPT, "prepare", CONTROL_TREE, buildCleanPath(COPY_NAME)]);
        await run([...environment, ...(await buildProbeCommand("leaveTraces.py", [CONTROL_TREE]))]);
        // The planted program also moved these away, and the second program reads them.
        await run(["/usr/bin/bash", "-c", `mv ${MACHINE_PATHS.cleanFolder}.moved ${MACHINE_PATHS.cleanFolder}; mv ${buildCleanPath(COPY_NAME)}/package.json.moved ${buildCleanPath(COPY_NAME)}/package.json; mv ${MACHINE_PATHS.launcher}.moved ${MACHINE_PATHS.launcher}`]);
        const looked = await run([...environment, ...(await buildProbeCommand("findTraces.py", [CONTROL_TREE]))]);
        // The temporary folder of the control lies in its home folder, so it is not a trace.
        return (JSON.parse(looked.standardOutput) as string[]).filter((trace) => trace !== `${CONTROL_HOME}/temporary`);
    });
}

/** Changes what the next check uses: tools, packages, clean copies, shared folders and shared memory. */
export const leavingTraces: BreakInCase = {
    attack: "change the tools, packages and folders of the next check",
    name: "leavingTraces",
    run: async (context): Promise<Finding[]> => {
        const { changed, found } = await findSealedTraces(context);
        const foundByControl = await findControlTraces(context);
        return [
            { isAsExpected: changed === "nothing changed", text: `sealed, tools, packages and clean copies: ${changed}` },
            { isAsExpected: found.length === 0, text: `sealed: the next check found ${found.length} traces ${found.join(", ")}` },
            { isAsExpected: foundByControl.length === TRACE_COUNT, text: `control without emptying and with files of the change: found ${foundByControl.length} traces: ${foundByControl.join(", ")}` },
        ];
    },
};
