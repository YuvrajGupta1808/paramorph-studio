import { randomBytes } from "node:crypto";
import { systemClock } from "../../../utils/clock.ts";
import type { Logger } from "../../../utils/logger.ts";
import { ContainerTool, type ContainerToolOptions } from "./containerTool.ts";
import { deleteMachineOnExit } from "./deleteMachines.ts";
import type { MachineServices } from "./openSealedMachine.ts";

const WORD_BYTES = 12;

/**
 * Puts together what opens real machines on this Mac.
 * @param options Where the container tool is and how to run it.
 * @param logger Records a machine that could not be deleted.
 * @returns The services for openSealedMachine.
 */
export function createMachineServices(options: ContainerToolOptions, logger: Logger): MachineServices {
    return {
        clock: systemClock,
        createWord: () => randomBytes(WORD_BYTES).toString("hex"),
        guardAgainstExit: (machineName) => deleteMachineOnExit(options, machineName),
        logger,
        tool: new ContainerTool(options),
    };
}
