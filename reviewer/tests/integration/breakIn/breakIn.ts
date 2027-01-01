// Attacks a sealed machine with harmless planted code, and shows with a control that each attack
// works where its seal is missing. Run it with "npm run break-in". It opens real machines.
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createMachineServices } from "../../../services/workspace/sealed/createMachineServices.ts";
import { prepareMachineTool } from "../../../services/workspace/sealed/prepareMachineTool.ts";
import { systemClock } from "../../../utils/clock.ts";
import { acquireFileLock, calculateLastStartMilliseconds, type ReleaseLock } from "../../../utils/fileLock.ts";
import { findExecutable } from "../../../utils/findExecutable.ts";
import { createStandardErrorLogger } from "../../../utils/logger.ts";
import { reviewerPathsFor } from "../../../utils/reviewerPaths.ts";
import { killRunningProcessesOnExit, runProcess } from "../../../utils/runProcess.ts";
import { MILLISECONDS_PER_SECOND } from "../../../utils/timeUnits.ts";
import { type BreakInCase, type BreakInContext, expectValue } from "./breakInContext.ts";
import { fakingTestReports } from "./cases/fakingTestReports.ts";
import { leavingTraces } from "./cases/leavingTraces.ts";
import { outlivingAKilledReviewer } from "./cases/outlivingAKilledReviewer.ts";
import { outlivingTheReview } from "./cases/outlivingTheReview.ts";
import { readingTheMac } from "./cases/readingTheMac.ts";
import { reachingTheNetwork } from "./cases/reachingTheNetwork.ts";
import { talkingBack } from "./cases/talkingBack.ts";
import { usingEverythingUp } from "./cases/usingEverythingUp.ts";
import { usingVsock } from "./cases/usingVsock.ts";

const CASES: readonly BreakInCase[] = [
    readingTheMac,
    reachingTheNetwork,
    usingVsock,
    usingEverythingUp,
    outlivingTheReview,
    outlivingAKilledReviewer,
    fakingTestReports,
    leavingTraces,
    talkingBack,
];
const LOCK_RETRY_MILLISECONDS = 10_000;
// A review holds the machine for up to 130 minutes.
const LOCK_TRY_LIMIT = 900;

const logger = createStandardErrorLogger(() => systemClock.now());
const paths = reviewerPathsFor(homedir());

// A review ends when the machine is taken, and a later round tries again. A test has no later round, so it waits.
async function waitForMachine(): Promise<ReleaseLock> {
    for (let tryNumber = 1; tryNumber <= LOCK_TRY_LIMIT; tryNumber += 1) {
        const lock = await acquireFileLock(paths.sealedMachineLockFile, calculateLastStartMilliseconds(systemClock.now(), uptime()), logger);
        if (lock.isOk) {
            return lock.value;
        }
        if (lock.error.category !== "held") {
            throw new Error(lock.error.message);
        }
        if (tryNumber === 1) {
            process.stderr.write("another run has the sealed machine, waiting for it\n");
        }
        await sleep(LOCK_RETRY_MILLISECONDS);
    }
    throw new Error("the sealed machine stayed taken");
}

async function runCase(breakInCase: BreakInCase, context: BreakInContext): Promise<boolean> {
    const started = Date.now();
    const findings = await breakInCase.run(context).catch((error: unknown) => [{ isAsExpected: false, text: `the test itself failed: ${error instanceof Error ? error.message : String(error)}` }]);
    const isPassed = findings.every((finding) => finding.isAsExpected);
    const seconds = Math.round((Date.now() - started) / MILLISECONDS_PER_SECOND);
    process.stdout.write(`${isPassed ? "PASS" : "FAIL"} ${breakInCase.name} (${seconds} s)\n`);
    for (const { isAsExpected, text } of findings) {
        process.stdout.write(`    ${isAsExpected ? "as expected" : "WRONG"}: ${text}\n`);
    }
    return isPassed;
}

async function main(): Promise<number> {
    const containerPath = await findExecutable("container", process.env.PATH ?? "");
    if (containerPath === null) {
        process.stderr.write("container is not on the PATH.\n");
        return 1;
    }
    const services = createMachineServices({ containerPath, homeDirectory: homedir(), runProcess }, logger);
    const wantedNames = process.argv.slice(2);
    const cases = CASES.filter(({ name }) => wantedNames.length === 0 || wantedNames.some((wanted) => name.includes(wanted)));
    const release = await waitForMachine();
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "reviewer-break-in-"));
    try {
        const programs = expectValue(await prepareMachineTool({ fetchFunction: fetch, programsDirectory: paths.machineProgramsDirectory, tool: services.tool }));
        let isPassed = cases.length > 0;
        for (const breakInCase of cases) {
            isPassed = (await runCase(breakInCase, { programs, services, temporaryDirectory })) && isPassed;
        }
        return isPassed ? 0 : 1;
    } finally {
        await rm(temporaryDirectory, { force: true, recursive: true });
        await release();
    }
}

killRunningProcessesOnExit();
process.exitCode = await main();
