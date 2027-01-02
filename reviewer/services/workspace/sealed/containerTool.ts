import { fail, type Result, succeed } from "../../../utils/result.ts";
import type { ProcessOutcome, ProcessRequest, ProcessRunner } from "../../../utils/runProcess.ts";
import { SAFE_PATH } from "../../../utils/safePath.ts";
import { MILLISECONDS_PER_SECOND } from "../../../utils/timeUnits.ts";

/** How Apple's container tool is run. */
export interface ContainerToolOptions {
    containerPath: string;
    homeDirectory: string;
    runProcess: ProcessRunner;
}

/** One call of the tool. Its environment and folder are always the same. */
export type ToolRequest = Omit<ProcessRequest, "command" | "environment" | "workingDirectory">;

/** One step that opens, reads or deletes a machine. */
export interface ManagementStep {
    /** What the step does, for a message: "open the sealed machine". */
    action: string;
    arguments: readonly string[];
    timeoutSeconds?: number;
}

const MANAGEMENT_OUTPUT_LIMIT_BYTES = 4 * 1024 * 1024;
const MANAGEMENT_TIMEOUT_SECONDS = 60;
const MANAGEMENT_TRY_LIMIT = 3;

function isSuccessful(outcome: ProcessOutcome): boolean {
    return outcome.exitCode === 0 && !outcome.isTimedOut && !outcome.isOutputTruncated && outcome.spawnError === null;
}

/** Runs Apple's container tool with an argument list, a fixed environment and no shell. */
export class ContainerTool {
    options: ContainerToolOptions;

    /** @param options Where the tool is, the home folder that holds its data, and how to run it. */
    constructor(options: ContainerToolOptions) {
        this.options = options;
    }

    /**
     * Runs the tool once.
     * @param request The arguments, the input and the limits.
     * @returns How the tool ended. The caller judges the exit code.
     */
    run(request: ToolRequest): Promise<ProcessOutcome> {
        return this.options.runProcess({
            ...request,
            command: this.options.containerPath,
            // The tool needs HOME to find its service. Nothing else of the Mac's environment reaches it.
            environment: { HOME: this.options.homeDirectory, PATH: SAFE_PATH },
            workingDirectory: "/",
        });
    }

    /**
     * Runs a step that opens, reads or deletes a machine, and tries it again when it fails.
     * @param step The step.
     * @returns What the tool printed, or "unavailable" after the last try. The message names the action and never the output.
     */
    async manage({ action, arguments: toolArguments, timeoutSeconds = MANAGEMENT_TIMEOUT_SECONDS }: ManagementStep): Promise<Result<string>> {
        for (let tryNumber = 1; tryNumber <= MANAGEMENT_TRY_LIMIT; tryNumber += 1) {
            const outcome = await this.run({
                arguments: toolArguments,
                outputLimitBytes: MANAGEMENT_OUTPUT_LIMIT_BYTES,
                timeoutMilliseconds: timeoutSeconds * MILLISECONDS_PER_SECOND,
            });
            if (isSuccessful(outcome)) {
                return succeed(outcome.standardOutput);
            }
        }
        return fail("unavailable", `the container tool could not ${action}`);
    }

    /**
     * Runs a step whose output is JSON.
     * @param step The step.
     * @returns The parsed output, or "unavailable" when the step fails or prints something else.
     */
    async manageJson(step: ManagementStep): Promise<Result<unknown>> {
        const output = await this.manage(step);
        if (!output.isOk) {
            return output;
        }
        try {
            return succeed(JSON.parse(output.value) as unknown);
        } catch {
            return fail("unavailable", `the container tool gave no usable answer to "${step.action}"`);
        }
    }
}
