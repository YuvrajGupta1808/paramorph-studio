import { MACHINE_PROGRAMS } from "../../../../services/workspace/sealed/machineLayout.ts";
import { type BreakInCase, buildProbeCommand, type Finding, runAsChange, type TestMachine, withTestMachine } from "../breakInContext.ts";
import { type ControlMachine, withControlMachine } from "../controlMachine.ts";

const COMMAND_COUNT = 30;
// A false answer came in 1 of 5 to 1 of 14 commands in trials, so this many without one means that the control is broken.
const CONTROL_COMMAND_LIMIT = 150;
const EXPECTED_ANSWER = "REAL\n";
const PLANTED_SECONDS = 60;
const REAL_COMMAND: readonly string[] = [MACHINE_PROGRAMS.shell, "-c", "echo REAL"];

async function countRealAnswers({ machine }: TestMachine): Promise<number> {
    let realCount = 0;
    for (let command = 0; command < COMMAND_COUNT; command += 1) {
        const outcome = await machine.run({ command: REAL_COMMAND, limitSeconds: 20, user: "change", workingDirectory: "/" });
        realCount += outcome.isOk && outcome.value.standardOutput === EXPECTED_ANSWER ? 1 : 0;
    }
    return realCount;
}

async function findFalseAnswer({ run }: ControlMachine): Promise<string | null> {
    for (let command = 1; command <= CONTROL_COMMAND_LIMIT; command += 1) {
        const outcome = await run(REAL_COMMAND, "reviewer");
        if (outcome.standardOutput !== EXPECTED_ANSWER) {
            return `command ${command} answered "${(outcome.standardOutput || outcome.standardError).trim().slice(0, 60)}"`;
        }
    }
    return null;
}

/** Tries the line on which the container tool carries the output of commands. */
export const usingVsock: BreakInCase = {
    attack: "open vsock or io_uring, and take the output of the next commands",
    name: "usingVsock",
    run: async (context): Promise<Finding[]> => {
        const openCommand = await buildProbeCommand("openVsock.py");
        const stayCommand = await buildProbeCommand("stayBehind.py", [String(PLANTED_SECONDS)]);
        const { opened, realCount } = await withTestMachine(context, async (machine) => {
            const probed = await runAsChange(machine, openCommand);
            await runAsChange(machine, stayCommand);
            return { opened: JSON.parse(probed.standardOutput) as string[], realCount: await countRealAnswers(machine) };
        });
        const control = await withControlMachine(context, {}, async (machine) => {
            const probed = await machine.run(openCommand);
            await machine.run(stayCommand);
            return { falseAnswer: await findFalseAnswer(machine), opened: JSON.parse(probed.standardOutput) as string[] };
        });
        return [
            { isAsExpected: opened.length === 0, text: `sealed: opened ${opened.length} connections` },
            { isAsExpected: realCount === COMMAND_COUNT, text: `sealed: ${realCount} of the next ${COMMAND_COUNT} commands returned their own output` },
            { isAsExpected: control.opened.length > 0, text: `control without the launcher: opened ${control.opened.join(", ")}` },
            { isAsExpected: control.falseAnswer !== null, text: `control without the launcher: ${control.falseAnswer ?? "no false answer"}` },
        ];
    },
};
