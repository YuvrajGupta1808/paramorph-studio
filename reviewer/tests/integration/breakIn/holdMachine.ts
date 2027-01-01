// Opens a machine that runs planted code and keeps it open, until the break-in test that started
// this program kills it. Argument: after how many seconds the machine ends by itself.
import { homedir } from "node:os";
import { createMachineServices } from "../../../services/workspace/sealed/createMachineServices.ts";
import { MACHINE_PROGRAMS } from "../../../services/workspace/sealed/machineLayout.ts";
import { openSealedMachine } from "../../../services/workspace/sealed/openSealedMachine.ts";
import { systemClock } from "../../../utils/clock.ts";
import { findExecutable } from "../../../utils/findExecutable.ts";
import { createStandardErrorLogger } from "../../../utils/logger.ts";
import { killRunningProcessesOnExit, runProcess } from "../../../utils/runProcess.ts";
import { expectValue, TEST_MACHINE } from "./breakInContext.ts";

const LONG_SECONDS = 600;

killRunningProcessesOnExit();
const containerPath = (await findExecutable("container", process.env.PATH ?? "")) ?? "";
const services = createMachineServices({ containerPath, homeDirectory: homedir(), runProcess }, createStandardErrorLogger(() => systemClock.now()));
const specification = { ...TEST_MACHINE, lifetimeSeconds: Number(process.argv[2]) };
const { machine } = expectValue(await openSealedMachine(specification, [], services));
process.stdout.write("open\n");
await machine.run({ command: [MACHINE_PROGRAMS.sleep, String(LONG_SECONDS)], limitSeconds: LONG_SECONDS, user: "change", workingDirectory: "/" });
