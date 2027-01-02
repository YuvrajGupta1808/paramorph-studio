// Attacks a sealed machine with harmless planted code, and shows with a control that each attack
// works where its seal is missing. Run it with "npm run break-in". It opens real machines.
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createMachineServices } from "../../../services/workspace/sealed/createMachineServices.ts";
import { JQ_PROGRAM, prepareMachineTool } from "../../../services/workspace/sealed/prepareMachineTool.ts";
import { systemClock } from "../../../utils/clock.ts";
import { acquireFileLock, calculateLastStartMilliseconds, type ReleaseLock } from "../../../utils/fileLock.ts";
import { findExecutable } from "../../../utils/findExecutable.ts";
import { createStandardErrorLogger } from "../../../utils/logger.ts";
import { buildReviewerPaths } from "../../../utils/reviewerPaths.ts";
import { killRunningProcessesOnExit, runProcess } from "../../../utils/runProcess.ts";
import { MILLISECONDS_PER_SECOND } from "../../../utils/timeUnits.ts";
import { type BreakInCase, type BreakInContext, expectValue } from "./breakInContext.ts";
import { downloadingFromElsewhere } from "./cases/downloadingFromElsewhere.ts";
import { fakingTestReports } from "./cases/fakingTestReports.ts";
import { leavingTraces } from "./cases/leavingTraces.ts";
import { outlivingAKilledReviewer } from "./cases/outlivingAKilledReviewer.ts";
import { outlivingTheReview } from "./cases/outlivingTheReview.ts";
import { reachingTheNetwork } from "./cases/reachingTheNetwork.ts";
import { readingTheMac } from "./cases/readingTheMac.ts";
import { talkingBack } from "./cases/talkingBack.ts";
import { usingEverythingUp } from "./cases/usingEverythingUp.ts";
import { usingVsock } from "./cases/usingVsock.ts";

const CASES: readonly BreakInCase[] = [
    downloadingFromElsewhere,
    fakingTestReports,
    leavingTraces,
    outlivingAKilledReviewer,
    outlivingTheReview,
    reachingTheNetwork,
    readingTheMac,
    talkingBack,
    usingEverythingUp,
    usingVsock,
];
const LOCK_RETRY_MILLISECONDS = 10_000;
// A review holds the machine for up to 130 minutes.
const LOCK_TRY_LIMIT = 900;

const logger = createStandardErrorLogger(() => systemClock.now());
const paths = buildReviewerPaths(homedir());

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
    process.stdout.write(`${isPassed ? "PASS" : "FAIL"} ${breakInCase.name}: ${breakInCase.attack} (${seconds} s)\n`);
    for (const { isAsExpected, text } of findings) {
        process.stdout.write(`    ${isAsExpected ? "as expected" : "WRONG"}: ${text}\n`);
    }
    return isPassed;
}

function chooseCases(wantedNames: readonly string[]): readonly BreakInCase[] {
    return wantedNames.length === 0 ? CASES : CASES.filter(({ name }) => wantedNames.some((wanted) => name.includes(wanted)));
}

async function main(): Promise<number> {
    const cases = chooseCases(process.argv.slice(2));
    if (cases.length === 0) {
        process.stderr.write(`no break-in test has such a name. The names are: ${CASES.map(({ name }) => name).join(", ")}\n`);
        return 1;
    }
    const containerPath = await findExecutable("container", process.env.PATH ?? "");
    if (containerPath === null) {
        process.stderr.write("container is not on the PATH.\n");
        return 1;
    }
    const services = createMachineServices({ containerPath, homeDirectory: homedir(), runProcess }, logger);
    const release = await waitForMachine();
    const temporaryDirectory = await mkdtemp(join(tmpdir(), "reviewer-break-in-"));
    try {
        const programs = expectValue(await prepareMachineTool({ fetchFunction: fetch, program: JQ_PROGRAM, programsDirectory: paths.machineProgramsDirectory, tool: services.tool }));
        let isPassed = true;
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
