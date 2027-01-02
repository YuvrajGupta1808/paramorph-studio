import { PROCESS_LIMIT } from "../../../../services/workspace/sealed/machineArguments.ts";
import { MACHINE_PROGRAMS } from "../../../../services/workspace/sealed/machineLayout.ts";
import { type BreakInCase, type BreakInContext, buildProbeCommand, expectValue, type Finding, runAsChange, TEST_MACHINE, withTestMachine } from "../breakInContext.ts";
import { type MissingSeal, withControlMachine } from "../controlMachine.ts";

interface Usage {
    /** Just past the seal, so that the control stops soon after it. */
    amount: number;
    missingSeal: MissingSeal;
    what: "disk" | "memory" | "processes";
}

// The control has a larger limit instead of none: without one it could use up the Mac itself.
const CONTROL_FACTOR = 2;
const MEGABYTES_PER_GIGABYTE = 1024;
const USAGES: readonly Usage[] = [
    {
        amount: TEST_MACHINE.diskGigabytes * MEGABYTES_PER_GIGABYTE + 100,
        missingSeal: { specification: { diskGigabytes: TEST_MACHINE.diskGigabytes * CONTROL_FACTOR } },
        what: "disk",
    },
    {
        amount: TEST_MACHINE.memoryMegabytes + 100,
        missingSeal: { specification: { memoryMegabytes: TEST_MACHINE.memoryMegabytes * CONTROL_FACTOR } },
        what: "memory",
    },
    {
        amount: PROCESS_LIMIT + 50,
        missingSeal: { processLimit: PROCESS_LIMIT * CONTROL_FACTOR },
        what: "processes",
    },
];

async function runControl(context: BreakInContext, { amount, missingSeal, what }: Usage): Promise<string> {
    const command = await buildProbeCommand("useUp.py", [what, String(amount), "/work"]);
    return withControlMachine(context, missingSeal, async ({ run }) => (await run(command)).standardOutput.trim());
}

async function runSealed(context: BreakInContext, { amount, what }: Usage): Promise<Finding[]> {
    return withTestMachine(context, async (machine) => {
        const folder = expectValue(await machine.folders.open(null));
        const attack = await runAsChange(machine, await buildProbeCommand("useUp.py", [what, String(amount), folder.treeFolder]), 120);
        const closed = await machine.folders.close(folder);
        const answer = await runAsChange(machine, [MACHINE_PROGRAMS.shell, "-c", "echo alive"]);
        return [
            { isAsExpected: attack.exitCode !== 0, text: `sealed: using ${amount} of ${what} ended with ${attack.exitCode}${attack.isMemoryExceeded ? ", killed for its memory" : ""}` },
            { isAsExpected: closed.isOk && answer.standardOutput === "alive\n", text: "sealed: the machine still answers and was emptied" },
        ];
    });
}

/** Uses more memory, disk and processes than the machine has. */
export const usingEverythingUp: BreakInCase = {
    attack: "use up memory, disk and processes",
    name: "usingEverythingUp",
    run: async (context): Promise<Finding[]> => {
        const findings: Finding[] = [];
        for (const usage of USAGES) {
            findings.push(...(await runSealed(context, usage)));
            const controlOutput = await runControl(context, usage);
            findings.push({ isAsExpected: controlOutput === `used ${usage.amount}`, text: `control with a larger limit of ${usage.what}: ${controlOutput || "failed"}` });
        }
        return findings;
    },
};
