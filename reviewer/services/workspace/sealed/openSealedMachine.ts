import { join } from "node:path";
import type { Clock } from "../../../utils/clock.ts";
import { type Logger, logIfFailed } from "../../../utils/logger.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import { MILLISECONDS_PER_SECOND } from "../../../utils/timeUnits.ts";
import { findConfigurationDifferences, findProbeDifferences } from "./checkSeal.ts";
import type { ContainerTool } from "./containerTool.ts";
import { deleteAllMachines } from "./deleteMachines.ts";
import { buildExecArguments, buildRunArguments, buildVolumeArguments, IMAGE_REFERENCE, type MachineSpecification } from "./machineArguments.ts";
import { MACHINE_PATHS, MACHINE_PROGRAMS, type MachineUser } from "./machineLayout.ts";
import { SealedMachine } from "./sealedMachine.ts";

/** A program that a machine gets before anything else is in it. */
export interface MachineProgram {
    name: string;
    /** Where the program is on the Mac. It is only read there. */
    sourceFile: string;
}

/** What opening a machine needs. */
export interface MachineServices {
    clock: Clock;
    createWord: () => string;
    /** Deletes the machine when this process ends early. Returns what calls that off. */
    guardAgainstExit: (machineName: string) => () => void;
    logger: Logger;
    tool: ContainerTool;
}

/** An open machine and the way to end it. */
export interface OpenMachine {
    /** Deletes the machine and its disk. A failure is logged, and the next machine's opening deletes what is left. */
    close(): Promise<void>;
    machine: SealedMachine;
}

const MACHINE_NAME_PREFIX = "paramorph-reviewer-";
const OWN_PROGRAMS: readonly string[] = ["chromium.sh", "collector.py", "launcher.py", "sealProbe.py"];
const PROBE_LIMIT_SECONDS = 120;
const PROGRAM_LIMIT_BYTES = 1024 * 1024;
const START_TRY_LIMIT = 3;
const STEP_LIMIT_SECONDS = 60;

/** Places the reviewer's programs in a machine that holds nothing yet, as root and as user 1000. */
class MachineFurnisher {
    machineName: string;
    tool: ContainerTool;

    constructor(tool: ContainerTool, machineName: string) {
        this.machineName = machineName;
        this.tool = tool;
    }

    /**
     * Makes the folders and places the programs. Root has no right to give a file away, so it
     * opens the disk for user 1000 to make its own folders, and closes it again.
     */
    async furnish(programs: readonly MachineProgram[]): Promise<Result<void>> {
        const { checksFolder, cleanFolder, toolsFolder, workFolder } = MACHINE_PATHS;
        const { chmod, makeFolder } = MACHINE_PROGRAMS;
        const steps: readonly { command: readonly string[]; user: MachineUser }[] = [
            { command: [makeFolder, "-m", "755", toolsFolder], user: "root" },
            { command: [chmod, "1777", workFolder], user: "root" },
            { command: [makeFolder, "-m", "755", checksFolder, cleanFolder], user: "reviewer" },
            { command: [chmod, "755", workFolder], user: "root" },
        ];
        for (const { command, user } of steps) {
            const isDone = await this.runStep(user, command);
            if (!isDone) {
                return fail("unavailable", "the folders of the sealed machine could not be made");
            }
        }
        return this.placePrograms(programs);
    }

    async placePrograms(programs: readonly MachineProgram[]): Promise<Result<void>> {
        for (const { name, sourceFile } of programs) {
            const command = [MACHINE_PROGRAMS.install, "-m", "755", "/dev/stdin", join(MACHINE_PATHS.toolsFolder, name)];
            if (!(await this.runStep("root", command, sourceFile))) {
                return fail("unavailable", `${name} could not be placed in the sealed machine`);
            }
        }
        return succeed(undefined);
    }

    async runStep(user: MachineUser, command: readonly string[], inputFile?: string): Promise<boolean> {
        const outcome = await this.tool.run({
            arguments: buildExecArguments({ command, environment: {}, hasInput: inputFile !== undefined, machineName: this.machineName, user, workingDirectory: "/" }),
            inputFile,
            outputLimitBytes: PROGRAM_LIMIT_BYTES,
            timeoutMilliseconds: STEP_LIMIT_SECONDS * MILLISECONDS_PER_SECOND,
        });
        return outcome.exitCode === 0 && !outcome.isTimedOut;
    }
}

function listOwnPrograms(): MachineProgram[] {
    return OWN_PROGRAMS.map((name) => ({ name, sourceFile: join(import.meta.dirname, "programs", name) }));
}

async function tryStart(tool: ContainerTool, specification: MachineSpecification): Promise<boolean> {
    for (const toolArguments of [buildVolumeArguments(specification), buildRunArguments(specification)]) {
        const outcome = await tool.run({
            arguments: toolArguments,
            outputLimitBytes: PROGRAM_LIMIT_BYTES,
            timeoutMilliseconds: STEP_LIMIT_SECONDS * MILLISECONDS_PER_SECOND,
        });
        if (outcome.exitCode !== 0 || outcome.isTimedOut) {
            return false;
        }
    }
    return true;
}

async function startContainer(tool: ContainerTool, specification: MachineSpecification): Promise<Result<void>> {
    // The tool would fetch a missing image by itself, in the middle of a review.
    const image = await tool.manage({ action: "find the image of the sealed machine", arguments: ["image", "inspect", IMAGE_REFERENCE] });
    if (!image.isOk) {
        return image;
    }
    for (let tryNumber = 1; tryNumber <= START_TRY_LIMIT; tryNumber += 1) {
        if (await tryStart(tool, specification)) {
            return succeed(undefined);
        }
        // A disk or a container that the failed try made would stand in the way of the next one.
        const cleaned = await deleteAllMachines(tool);
        if (!cleaned.isOk) {
            return cleaned;
        }
    }
    return fail("unavailable", "the container tool could not open the sealed machine");
}

async function checkSeal(tool: ContainerTool, machine: SealedMachine, specification: MachineSpecification): Promise<Result<void>> {
    const report = await tool.manageJson({ action: "describe the sealed machine", arguments: ["inspect", specification.name] });
    if (!report.isOk) {
        return report;
    }
    const probed = await machine.run({
        command: [MACHINE_PROGRAMS.python, "-I", MACHINE_PATHS.sealProbe],
        limitSeconds: PROBE_LIMIT_SECONDS,
        user: "change",
        workingDirectory: "/",
    });
    if (!probed.isOk) {
        return probed;
    }
    const differences = [
        ...findConfigurationDifferences(report.value, specification),
        ...findProbeDifferences(probed.value.standardOutput, specification.isOnline),
    ];
    return differences.length === 0 ? succeed(undefined) : fail("unsealed", `the sealed machine is not sealed: ${differences.join(", ")}`);
}

/**
 * Opens a new machine, places the reviewer's programs in it and checks its seal. Before that, it
 * deletes every machine that is left. Call it only while holding the lock for the machine.
 * @param specification What the machine gets. Its name is chosen here.
 * @param programs Programs beyond the reviewer's own, such as jq.
 * @param services The container tool, the clock, the logger and the guard.
 * @returns The machine, "unavailable" when it cannot be opened, or "unsealed" when the seal does not hold. In both cases no machine is left.
 */
export async function openSealedMachine(
    specification: Omit<MachineSpecification, "name">,
    programs: readonly MachineProgram[],
    services: MachineServices,
): Promise<Result<OpenMachine>> {
    const { clock, createWord, guardAgainstExit, logger, tool } = services;
    const cleaned = await deleteAllMachines(tool);
    if (!cleaned.isOk) {
        return cleaned;
    }
    const named = { ...specification, name: `${MACHINE_NAME_PREFIX}${createWord()}` };
    const callOffGuard = guardAgainstExit(named.name);
    const machine = new SealedMachine({ clock, createWord, name: named.name, tool });
    const close = async () => {
        const deleted = await deleteAllMachines(tool);
        logIfFailed(logger, deleted, "delete the sealed machine");
        // After a failure the guard tries once more when this process ends.
        if (deleted.isOk) {
            callOffGuard();
        }
    };
    let isReady = false;
    try {
        const started = await startContainer(tool, named);
        const furnished = started.isOk ? await new MachineFurnisher(tool, named.name).furnish([...listOwnPrograms(), ...programs]) : started;
        const checked = furnished.isOk ? await checkSeal(tool, machine, named) : furnished;
        isReady = checked.isOk;
        return checked.isOk ? succeed({ close, machine }) : checked;
    } finally {
        if (!isReady) {
            await close();
        }
    }
}
