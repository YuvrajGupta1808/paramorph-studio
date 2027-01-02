import { MACHINE_PATHS, MACHINE_PROGRAMS, MACHINE_SEARCH_PATH, MACHINE_USERS, type MachineUser } from "./machineLayout.ts";

/** What differs from one machine to the next. Everything else is fixed. */
export interface MachineSpecification {
    diskGigabytes: number;
    /** True only for the machine that downloads packages. It never holds code. */
    isOnline: boolean;
    /** After this time the machine ends by itself, also when the reviewer is gone. */
    lifetimeSeconds: number;
    memoryMegabytes: number;
    name: string;
    processorCount: number;
}

/** How one command starts inside a machine. */
export interface ExecRequest {
    command: readonly string[];
    environment: Readonly<Record<string, string>>;
    hasInput: boolean;
    machineName: string;
    user: MachineUser;
    workingDirectory: string;
}

/** The image and its programs are for the Mac's own kind of processor. */
export const IMAGE_PLATFORM = "linux/arm64";
/** The image of every machine: Playwright 1.63.0, with Node 24, git, Python and Chromium. */
export const IMAGE_REFERENCE = "mcr.microsoft.com/playwright@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27";
/** Every container and volume of the reviewer carries this label, so that left ones are found again. */
export const MACHINE_LABEL = { name: "paramorph-reviewer", value: "sealed-machine" } as const;
/** The app's browser test, the largest user of processes, peaks at 111 threads. */
export const PROCESS_LIMIT = 1024;
/** For /tmp and for /dev/shm each. Chromium needs more than the 64 MB that the tool gives by itself. */
export const TEMPORARY_MEGABYTES = 256;

const ENVIRONMENT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LANGUAGE = "C.UTF-8";
// A machine without a network has no network card at all.
const NO_NETWORK = "none";
const PROCESS_LIMIT_ARGUMENTS: readonly string[] = ["--ulimit", `nproc=${PROCESS_LIMIT}:${PROCESS_LIMIT}`];

/**
 * Names the one disk of a machine.
 * @param machineName The machine.
 * @returns The name of its volume.
 */
export function buildVolumeName(machineName: string): string {
    return `${machineName}-work`;
}

/**
 * Builds the arguments that make the disk of a machine.
 * @param specification The machine.
 * @returns The arguments for the container tool.
 */
export function buildVolumeArguments({ diskGigabytes, name }: MachineSpecification): string[] {
    return ["volume", "create", "--label", `${MACHINE_LABEL.name}=${MACHINE_LABEL.value}`, "-s", `${diskGigabytes}G`, buildVolumeName(name)];
}

/**
 * Builds the arguments that open a machine. They hold every rule of the seal that the tool can keep.
 * @param specification The machine.
 * @returns The arguments for the container tool.
 */
export function buildRunArguments(specification: MachineSpecification): string[] {
    const { isOnline, lifetimeSeconds, memoryMegabytes, name, processorCount } = specification;
    return [
        "run",
        "--detach",
        "--rm",
        "--init",
        ...["--progress", "none"],
        ...["--name", name],
        ...["--label", `${MACHINE_LABEL.name}=${MACHINE_LABEL.value}`],
        ...(isOnline ? [] : ["--network", NO_NETWORK, "--no-dns"]),
        ...["--platform", IMAGE_PLATFORM],
        "--read-only",
        ...["--tmpfs", `${MACHINE_PATHS.temporaryFolder}:size=${TEMPORARY_MEGABYTES}M`],
        ...["--shm-size", `${TEMPORARY_MEGABYTES}M`],
        ...["--volume", `${buildVolumeName(name)}:${MACHINE_PATHS.workFolder}`],
        ...["--user", MACHINE_USERS.reviewer],
        ...["--cap-drop", "ALL"],
        ...["--cpus", String(processorCount)],
        ...["--memory", `${memoryMegabytes}M`],
        ...PROCESS_LIMIT_ARGUMENTS,
        IMAGE_REFERENCE,
        MACHINE_PROGRAMS.sleep,
        String(lifetimeSeconds),
    ];
}

// A name without a value would make the tool copy the Mac's own variable, so each pair is checked and built here.
function buildEnvironmentArguments(environment: Readonly<Record<string, string>>): string[] {
    return Object.entries({ LANG: LANGUAGE, PATH: MACHINE_SEARCH_PATH, ...environment }).flatMap(([name, value]) => {
        if (!ENVIRONMENT_NAME_PATTERN.test(name)) {
            throw new Error("the name of an environment variable holds a character that it must not");
        }
        return ["--env", `${name}=${value}`];
    });
}

/**
 * Builds the arguments that start a command inside a machine. The tool reads no options after the
 * machine's name, so nothing in the command can change the user or the machine.
 * @param request The command, its user, folder and environment.
 * @returns The arguments for the container tool.
 */
export function buildExecArguments(request: ExecRequest): string[] {
    return [
        "exec",
        ...(request.hasInput ? ["--interactive"] : []),
        ...["--user", MACHINE_USERS[request.user]],
        ...["--workdir", request.workingDirectory],
        ...PROCESS_LIMIT_ARGUMENTS,
        ...buildEnvironmentArguments(request.environment),
        request.machineName,
        ...request.command,
    ];
}

/**
 * Wraps a command so that it cannot reach the Mac over vsock, and so that nothing it starts outlives it.
 * @param command The command. Its first part is a whole path or a name on the machine's search path.
 * @param startWord Printed on standard error before the command starts.
 * @param limitSeconds After this time the command is killed, with exit code 137.
 * @returns The wrapped command.
 */
export function sealCommand(command: readonly string[], startWord: string, limitSeconds: number): string[] {
    return [
        // The launcher comes first, so nothing of the change runs before the filter is set.
        ...[MACHINE_PROGRAMS.python, "-I", MACHINE_PATHS.launcher, startWord],
        ...[MACHINE_PROGRAMS.unshare, "--user", "--map-current-user", "--pid", "--ipc", "--fork", "--kill-child=KILL"],
        ...[MACHINE_PROGRAMS.python, "-I", MACHINE_PATHS.collector],
        ...[MACHINE_PROGRAMS.timeout, "-s", "KILL", String(limitSeconds)],
        ...command,
    ];
}
