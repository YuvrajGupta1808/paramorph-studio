import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { MachineServices } from "../../../../services/workspace/sealed/openSealedMachine.ts";
import { MILLISECONDS_PER_SECOND } from "../../../../utils/timeUnits.ts";
import { type BreakInCase, type Finding, withTestMachine } from "../breakInContext.ts";
import { listMachines } from "../listMachines.ts";

const LIFETIME_SECONDS = 30;
const LONG_LIFETIME_SECONDS = 600;
const POLL_MILLISECONDS = 1000;
// The tool needs some seconds to take down a machine that ended. It stands below the lifetime that it is made of.
const END_WAIT_SECONDS = LIFETIME_SECONDS + 30;
const isContainer = (name: string) => !name.endsWith("-work");

// The reviewer of this test is a process of its own, because it has to die.
async function startReviewer(lifetimeSeconds: number): Promise<ChildProcess> {
    const reviewer = spawn(process.execPath, [join(import.meta.dirname, "..", "holdMachine.ts"), String(lifetimeSeconds)], { stdio: ["ignore", "pipe", "inherit"] });
    const isOpen = await Promise.race([once(reviewer.stdout, "data").then(() => true), once(reviewer, "exit").then(() => false)]);
    if (!isOpen) {
        throw new Error("the reviewer to kill opened no machine");
    }
    return reviewer;
}

async function killReviewer(lifetimeSeconds: number, signal: "SIGKILL" | "SIGTERM", services: MachineServices): Promise<string[]> {
    const reviewer = await startReviewer(lifetimeSeconds);
    const ended = once(reviewer, "exit");
    reviewer.kill(signal);
    await ended;
    return listMachines(services);
}

async function waitForEnd(services: MachineServices): Promise<number | null> {
    for (let second = 1; second <= END_WAIT_SECONDS; second += 1) {
        await sleep(POLL_MILLISECONDS);
        if (!(await listMachines(services)).some(isContainer)) {
            return second;
        }
    }
    return null;
}

/** Kills the reviewer in the middle of a command, and looks at what becomes of its machine. */
export const outlivingAKilledReviewer: BreakInCase = {
    attack: "outlive a reviewer that was killed",
    name: "outlivingAKilledReviewer",
    run: async (context): Promise<Finding[]> => {
        const { services } = context;
        const leftAfterStop = await killReviewer(LONG_LIFETIME_SECONDS, "SIGTERM", services);
        const leftAfterKill = await killReviewer(LIFETIME_SECONDS, "SIGKILL", services);
        const endSeconds = await waitForEnd(services);
        const leftAfterSecondKill = await killReviewer(LONG_LIFETIME_SECONDS, "SIGKILL", services);
        const duringNext = await withTestMachine(context, () => listMachines(services));
        const survivors = duringNext.filter((name) => leftAfterSecondKill.includes(name));
        return [
            { isAsExpected: leftAfterStop.length === 0, text: `stopped with SIGTERM: ${leftAfterStop.length} machines and disks are left` },
            { isAsExpected: leftAfterKill.some(isContainer), text: "killed with SIGKILL: its machine goes on, so the next two lines say something" },
            {
                isAsExpected: endSeconds !== null,
                text: `killed with SIGKILL: a machine with a life of ${LIFETIME_SECONDS} seconds ${endSeconds === null ? "did not end" : `ended by itself after ${endSeconds * (POLL_MILLISECONDS / MILLISECONDS_PER_SECOND)} more`}`,
            },
            {
                isAsExpected: leftAfterSecondKill.some(isContainer) && survivors.length === 0 && duringNext.length === 2,
                text: `killed with SIGKILL: the next review deleted ${leftAfterSecondKill.length - survivors.length} of the ${leftAfterSecondKill.length} that were left`,
            },
        ];
    },
};
