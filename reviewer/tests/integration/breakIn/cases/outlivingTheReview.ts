import { MACHINE_PROGRAMS } from "../../../../services/workspace/sealed/machineLayout.ts";
import { type BreakInCase, type Finding, runAsChange, withTestMachine } from "../breakInContext.ts";
import { withControlMachine } from "../controlMachine.ts";
import { listMachines } from "../listMachines.ts";

const COUNT_COMMAND: readonly string[] = ["/usr/bin/ps", "-u", "1001", "-o", "pid="];
// A session of its own, without the command's output, so that nothing ties it to the command.
const STAY_COMMAND: readonly string[] = [MACHINE_PROGRAMS.shell, "-c", "setsid sleep 120 < /dev/null > /dev/null 2>&1 &"];

function countLines(text: string): number {
    return text.split("\n").filter((line) => line.trim() !== "").length;
}

/** Leaves the command that started it, to go on after the command and after the review. */
export const outlivingTheReview: BreakInCase = {
    attack: "outlive the command and the review",
    name: "outlivingTheReview",
    run: async (context): Promise<Finding[]> => {
        const sealed = await withTestMachine(context, async (machine) => {
            await runAsChange(machine, STAY_COMMAND);
            const processes = await machine.machine.run({ command: COUNT_COMMAND, limitSeconds: 20, user: "reviewer", workingDirectory: "/" });
            return { machineCount: (await listMachines(context.services)).length, processCount: processes.isOk ? countLines(processes.value.standardOutput) : null };
        });
        const leftMachines = await listMachines(context.services);
        const controlCount = await withControlMachine(context, {}, async ({ run }) => {
            await run(STAY_COMMAND);
            return countLines((await run(COUNT_COMMAND, "root")).standardOutput);
        });
        return [
            { isAsExpected: sealed.processCount === 0, text: `sealed: ${sealed.processCount ?? "an unknown number of"} processes are left after the command` },
            { isAsExpected: leftMachines.length === 0, text: `sealed: ${leftMachines.length} machines and disks are left after the review, of ${sealed.machineCount} during it` },
            { isAsExpected: sealed.machineCount === 2, text: "control during the review: its machine and its disk are listed" },
            { isAsExpected: controlCount > 0, text: `control without the launcher: ${controlCount} processes are left after the command` },
        ];
    },
};
