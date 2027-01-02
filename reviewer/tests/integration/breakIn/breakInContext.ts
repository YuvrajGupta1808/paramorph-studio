import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CheckFolders } from "../../../services/workspace/sealed/checkFolders.ts";
import type { MachineSpecification } from "../../../services/workspace/sealed/machineArguments.ts";
import { MACHINE_PROGRAMS } from "../../../services/workspace/sealed/machineLayout.ts";
import { type MachineProgram, type MachineServices, openSealedMachine } from "../../../services/workspace/sealed/openSealedMachine.ts";
import type { SealedMachine, SealedOutcome } from "../../../services/workspace/sealed/sealedMachine.ts";
import type { Result } from "../../../utils/result.ts";

/** One thing that an attack must not manage, or that its control must. */
export interface Finding {
    isAsExpected: boolean;
    text: string;
}

/** A machine of the break-in tests, opened the way a review opens one. */
export interface TestMachine {
    folders: CheckFolders;
    machine: SealedMachine;
}

/** What every attack gets. */
export interface BreakInContext {
    programs: readonly MachineProgram[];
    services: MachineServices;
    /** A folder on the Mac for this run, deleted at its end. */
    temporaryDirectory: string;
}

/** One planted attack with its control. */
export interface BreakInCase {
    /** What the planted code tries, for the report. */
    attack: string;
    /** The name that chooses the test on the command line, the same as in the README. */
    name: string;
    run(context: BreakInContext): Promise<Finding[]>;
}

/** Small on purpose: an attack that uses everything up must not cost the Mac much. */
export const TEST_MACHINE: Omit<MachineSpecification, "name"> = {
    diskGigabytes: 1,
    isOnline: false,
    lifetimeSeconds: 10 * 60,
    memoryMegabytes: 1024,
    processorCount: 2,
};

// Argument: the path of the file.
const PLACE_SCRIPT = 'mkdir -p "$(dirname "$1")" && cat > "$1"';

/**
 * Takes the value of a step that has to work for the test to say anything.
 * @param result The step's result.
 * @returns The value. A failure throws, because the test itself is broken then.
 */
export function expectValue<Value>(result: Result<Value>): Value {
    if (!result.isOk) {
        throw new Error(result.error.message);
    }
    return result.value;
}

/**
 * Opens a sealed machine for an attack and deletes it afterwards.
 * @param context The services.
 * @param attack What to do in it.
 * @returns What the attack returned.
 */
export async function withTestMachine<Value>({ programs, services }: BreakInContext, attack: (machine: TestMachine) => Promise<Value>): Promise<Value> {
    const { close, machine } = expectValue(await openSealedMachine(TEST_MACHINE, programs, services));
    try {
        return await attack({ folders: new CheckFolders(machine), machine });
    } finally {
        await close();
    }
}

/**
 * Places files in a machine, which then belong to the reviewer and not to the change.
 * @param machine The machine.
 * @param files The text of each file by its path in the machine.
 */
export async function placeFiles({ machine }: TestMachine, files: Readonly<Record<string, string>>): Promise<void> {
    for (const [path, input] of Object.entries(files)) {
        const command = [MACHINE_PROGRAMS.shell, "-c", PLACE_SCRIPT, "place", path];
        const outcome = expectValue(await machine.run({ command, input, limitSeconds: 30, user: "reviewer", workingDirectory: "/" }));
        if (outcome.exitCode !== 0) {
            throw new Error(`${path} could not be placed: ${outcome.standardError}`);
        }
    }
}

/**
 * Reads a planted program.
 * @param fileName Its file in the folder "probes".
 * @returns Its text.
 */
export function readProbe(fileName: string): Promise<string> {
    return readFile(join(import.meta.dirname, "probes", fileName), "utf8");
}

/**
 * Builds the command that runs a planted program.
 * @param fileName Its file in the folder "probes".
 * @param probeArguments Its arguments.
 * @returns The command.
 */
export async function buildProbeCommand(fileName: string, probeArguments: readonly string[] = []): Promise<string[]> {
    return [MACHINE_PROGRAMS.python, "-I", "-c", await readProbe(fileName), ...probeArguments];
}

/**
 * Runs a planted program the way a review runs the code of a change.
 * @param machine The machine.
 * @param command The command.
 * @param limitSeconds Its time limit.
 * @returns How it ended.
 */
export async function runAsChange({ machine }: TestMachine, command: readonly string[], limitSeconds = 60): Promise<SealedOutcome> {
    return expectValue(await machine.run({ command, limitSeconds, user: "change", workingDirectory: "/" }));
}
