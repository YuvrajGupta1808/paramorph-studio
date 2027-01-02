import { MACHINE_LABEL } from "../../../services/workspace/sealed/machineArguments.ts";
import type { MachineServices } from "../../../services/workspace/sealed/openSealedMachine.ts";
import { expectValue } from "./breakInContext.ts";

/**
 * Lists the containers and volumes that carry the reviewer's label.
 * @param services The services.
 * @returns A line for each. It counts by the text of the label, not through the code that deletes them.
 */
export async function listMachines({ tool }: MachineServices): Promise<string[]> {
    const containers = expectValue(await tool.manageJson({ action: "list the containers", arguments: ["ls", "--all", "--format", "json"] }));
    const volumes = expectValue(await tool.manageJson({ action: "list the volumes", arguments: ["volume", "ls", "--format", "json"] }));
    const hasLabel = (entry: unknown) => JSON.stringify(entry).includes(`"${MACHINE_LABEL.name}":"${MACHINE_LABEL.value}"`);
    return [...(containers as unknown[]), ...(volumes as unknown[])].filter(hasLabel).map((entry) => String((entry as { id: unknown }).id));
}
