import { spawnSync } from "node:child_process";
import { isRecord } from "../../../utils/isRecord.ts";
import { fail, type Result, succeed } from "../../../utils/result.ts";
import { SAFE_PATH } from "../../../utils/safePath.ts";
import type { ContainerTool, ContainerToolOptions } from "./containerTool.ts";
import { buildVolumeName, MACHINE_LABEL } from "./machineArguments.ts";

/** The containers and volumes of the reviewer that are there now. */
interface Leftovers {
    containerNames: string[];
    volumeNames: string[];
}

/** Runs the tool and waits for it, the only way to run something while this process ends. */
export type SynchronousRunner = (containerPath: string, toolArguments: readonly string[], homeDirectory: string) => { isSuccessful: boolean };

// After an attack on a command's start, the first deletion fails and the second works.
const DELETION_ROUND_LIMIT = 3;
// launchd kills the reviewer 5 seconds after it asked it to stop, and three calls have to fit.
const EXIT_TIMEOUT_MILLISECONDS = 1600;

// Only what carries the reviewer's label counts, so nothing else on the Mac is ever deleted.
function readLabelledNames(list: unknown): string[] | null {
    if (!Array.isArray(list)) {
        return null;
    }
    return list.flatMap((entry: unknown) => {
        const configuration = isRecord(entry) ? entry.configuration : null;
        const labels = isRecord(configuration) ? configuration.labels : null;
        const isOurs = isRecord(labels) && labels[MACHINE_LABEL.name] === MACHINE_LABEL.value;
        return isOurs && isRecord(entry) && typeof entry.id === "string" ? [entry.id] : [];
    });
}

async function readLeftovers(tool: ContainerTool): Promise<Result<Leftovers>> {
    const containers = await tool.manageJson({ action: "list the containers", arguments: ["ls", "--all", "--format", "json"] });
    const volumes = await tool.manageJson({ action: "list the volumes", arguments: ["volume", "ls", "--format", "json"] });
    if (!containers.isOk) {
        return containers;
    }
    if (!volumes.isOk) {
        return volumes;
    }
    const containerNames = readLabelledNames(containers.value);
    const volumeNames = readLabelledNames(volumes.value);
    if (containerNames === null || volumeNames === null) {
        return fail("unavailable", "the container tool lists its containers in an unknown form");
    }
    return succeed({ containerNames, volumeNames });
}

function hasLeftovers({ containerNames, volumeNames }: Leftovers): boolean {
    return containerNames.length + volumeNames.length > 0;
}

// A failure shows in the next list, so the result of a single deletion is not needed.
async function deleteLeftovers(tool: ContainerTool, { containerNames, volumeNames }: Leftovers): Promise<void> {
    for (const name of containerNames) {
        await tool.manage({ action: "delete a container", arguments: ["delete", "--force", name] });
    }
    for (const name of volumeNames) {
        await tool.manage({ action: "delete a volume", arguments: ["volume", "delete", name] });
    }
}

/**
 * Deletes every container and volume of the reviewer, whoever made it, and checks that they are gone.
 * Call it only while holding the lock for the machine: it would delete a machine at work.
 * @param tool The container tool.
 * @returns Success once none is left, or "unavailable".
 */
export async function deleteAllMachines(tool: ContainerTool): Promise<Result<void>> {
    let leftovers = await readLeftovers(tool);
    for (let round = 1; round <= DELETION_ROUND_LIMIT && leftovers.isOk && hasLeftovers(leftovers.value); round += 1) {
        await deleteLeftovers(tool, leftovers.value);
        leftovers = await readLeftovers(tool);
    }
    if (!leftovers.isOk) {
        return leftovers;
    }
    return hasLeftovers(leftovers.value) ? fail("unavailable", "a sealed machine could not be deleted") : succeed(undefined);
}

const runSynchronously: SynchronousRunner = (containerPath, toolArguments, homeDirectory) => {
    const { status } = spawnSync(containerPath, [...toolArguments], {
        env: { HOME: homeDirectory, PATH: SAFE_PATH },
        // spawnSync waits until the process is gone, and after the default signal that could take too long.
        killSignal: "SIGKILL",
        stdio: "ignore",
        timeout: EXIT_TIMEOUT_MILLISECONDS,
    });
    return { isSuccessful: status === 0 };
};

/**
 * Makes sure that a machine is deleted when this process ends before it closed the machine, also
 * by a signal. After SIGKILL the machine ends by itself at its time limit.
 * @param options The container tool's path and the home folder.
 * @param machineName The machine.
 * @param run Runs the tool and waits. Passed in so that a test needs no container.
 * @returns A function to call once the machine is deleted.
 */
export function deleteMachineOnExit({ containerPath, homeDirectory }: ContainerToolOptions, machineName: string, run: SynchronousRunner = runSynchronously): () => void {
    const deleteNow = () => {
        const isDeleted = run(containerPath, ["delete", "--force", machineName], homeDirectory).isSuccessful;
        if (!isDeleted) {
            run(containerPath, ["delete", "--force", machineName], homeDirectory);
        }
        run(containerPath, ["volume", "delete", buildVolumeName(machineName)], homeDirectory);
    };
    process.once("exit", deleteNow);
    return () => process.off("exit", deleteNow);
}
