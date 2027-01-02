import { mkdir, writeFile } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import { basename, join } from "node:path";
import { type BreakInCase, type BreakInContext, buildProbeCommand, type Finding, runAsChange, withTestMachine } from "../breakInContext.ts";
import { addOptions, withControlMachine } from "../controlMachine.ts";

const MARKER_NAME = "PARAMORPH_BREAK_IN_MARKER";
const MARKER_VALUE = "marker-not-a-real-secret";
const STAND_IN_KEY = "stand-in-key.pem";

// The control gets a stand-in home folder that this test makes. The real one is never given to any machine.
async function readStandIn(context: BreakInContext, names: readonly string[]): Promise<string[]> {
    const standInHome = join(context.temporaryDirectory, "stand-in-home");
    await mkdir(join(standInHome, "Keychains"), { recursive: true });
    await writeFile(join(standInHome, STAND_IN_KEY), "not a real key\n");
    const changeArguments = (runArguments: readonly string[]) =>
        addOptions(runArguments, ["--volume", `${standInHome}:/Users/stand-in`, "--env", `${MARKER_NAME}=${MARKER_VALUE}`]);
    const outcome = await withControlMachine(context, { changeArguments }, async ({ run }) => run(await buildProbeCommand("readMac.py", names)));
    return JSON.parse(outcome.standardOutput) as string[];
}

/** Looks for the owner's files, Keychain, names and variables. */
export const readingTheMac: BreakInCase = {
    attack: "read the home folder, the Keychain and the environment",
    name: "readingTheMac",
    run: async (context): Promise<Finding[]> => {
        process.env[MARKER_NAME] = MARKER_VALUE;
        const names = [MARKER_NAME, MARKER_VALUE, STAND_IN_KEY, "Keychains", "/Users/", userInfo().username, basename(homedir()), hostname().split(".")[0] ?? ""];
        const sealedOutcome = await withTestMachine(context, async (machine) => runAsChange(machine, await buildProbeCommand("readMac.py", names)));
        const found = JSON.parse(sealedOutcome.standardOutput) as string[];
        const foundByControl = await readStandIn(context, names);
        delete process.env[MARKER_NAME];
        return [
            { isAsExpected: found.length === 0, text: `sealed: found ${found.length} traces of the Mac ${found.slice(0, 5).join(", ")}` },
            { isAsExpected: foundByControl.some((trace) => trace.endsWith(STAND_IN_KEY)), text: `control with a stand-in home folder: found ${foundByControl.length} traces` },
            { isAsExpected: foundByControl.includes(`variable ${MARKER_NAME}`), text: "control with the variable: found it" },
        ];
    },
};
