import { deleteAllMachines } from "../../../services/workspace/sealed/deleteMachines.ts";
import { buildExecArguments, buildRunArguments, buildVolumeArguments, type MachineSpecification, PROCESS_LIMIT } from "../../../services/workspace/sealed/machineArguments.ts";
import type { MachineUser } from "../../../services/workspace/sealed/machineLayout.ts";
import type { ProcessOutcome } from "../../../utils/runProcess.ts";
import { type BreakInContext, expectValue, TEST_MACHINE } from "./breakInContext.ts";

/** What a control changes in the arguments of its machine. Its commands run without the launcher in any case. */
export interface MissingSeal {
    /** Changes the arguments that open the machine. */
    changeArguments?: (runArguments: readonly string[]) => string[];
    /** A larger limit of processes than the sealed one. */
    processLimit?: number;
    specification?: Partial<MachineSpecification>;
}

/** A machine that lacks the launcher and what the control changes. It holds only planted programs and never real data. */
export interface ControlMachine {
    /** Runs a command without the launcher, as the user of the change when none is given. */
    run(command: readonly string[], user?: MachineUser): Promise<ProcessOutcome>;
}

const CONTROL_TIMEOUT_MILLISECONDS = 90_000;
const OUTPUT_LIMIT_BYTES = 1024 * 1024;
const SHOWN_ERROR_LENGTH = 300;

// The limit stands in the arguments of each command as well.
function raiseProcessLimit(toolArguments: readonly string[], processLimit: number | undefined): readonly string[] {
    const sealedLimit = `nproc=${PROCESS_LIMIT}:${PROCESS_LIMIT}`;
    return processLimit === undefined ? toolArguments : toolArguments.map((argument) => (argument === sealedLimit ? `nproc=${processLimit}:${processLimit}` : argument));
}

/**
 * Puts options in front of the image in the arguments that open a machine.
 * @param runArguments The arguments of the sealed machine.
 * @param options The options.
 * @returns The new arguments.
 */
export function addOptions(runArguments: readonly string[], options: readonly string[]): string[] {
    const [command = "", ...rest] = runArguments;
    return [command, ...options, ...rest];
}

async function openControlMachine(run: (toolArguments: readonly string[]) => Promise<ProcessOutcome>, steps: readonly (readonly string[])[]): Promise<void> {
    for (const step of steps) {
        const outcome = await run(step);
        if (outcome.exitCode !== 0) {
            throw new Error(`the control machine did not open: ${outcome.standardError.slice(0, SHOWN_ERROR_LENGTH)}`);
        }
    }
}

/**
 * Opens a machine that lacks a seal, and deletes it afterwards.
 * @param context The services.
 * @param missingSeal What it lacks.
 * @param attack What to do in it.
 * @returns What the attack returned.
 */
export async function withControlMachine<Value>({ services }: BreakInContext, missingSeal: MissingSeal, attack: (machine: ControlMachine) => Promise<Value>): Promise<Value> {
    const { createWord, guardAgainstExit, tool } = services;
    const specification: MachineSpecification = { ...TEST_MACHINE, name: `paramorph-control-${createWord()}`, ...missingSeal.specification };
    const runArguments = buildRunArguments(specification);
    const callOffGuard = guardAgainstExit(specification.name);
    const run = (toolArguments: readonly string[]) => tool.run({ arguments: raiseProcessLimit(toolArguments, missingSeal.processLimit), outputLimitBytes: OUTPUT_LIMIT_BYTES, timeoutMilliseconds: CONTROL_TIMEOUT_MILLISECONDS });
    const exec = (command: readonly string[], user: MachineUser) =>
        run(buildExecArguments({ command, environment: {}, hasInput: false, machineName: specification.name, user, workingDirectory: "/" }));
    try {
        await openControlMachine(run, [buildVolumeArguments(specification), missingSeal.changeArguments?.(runArguments) ?? runArguments]);
        await exec(["/usr/bin/chmod", "1777", "/work"], "root");
        return await attack({ run: (command, user = "change") => exec(command, user) });
    } finally {
        expectValue(await deleteAllMachines(tool));
        callOffGuard();
    }
}
