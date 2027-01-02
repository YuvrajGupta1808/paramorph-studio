import { isDeepStrictEqual } from "node:util";
import { isRecord } from "../../../utils/isRecord.ts";
import { buildVolumeName, IMAGE_REFERENCE, MACHINE_LABEL, type MachineSpecification, PROCESS_LIMIT, TEMPORARY_MEGABYTES } from "./machineArguments.ts";
import { CHANGE_USER_ID, MACHINE_PATHS, MACHINE_PROGRAMS, MACHINE_USERS } from "./machineLayout.ts";

const BYTES_PER_MEGABYTE = 1024 * 1024;
// These say when or with which part of the tool the machine was made, and how its name service is
// set. Without a network card the last one reaches nothing.
const UNCHECKED_KEYS: readonly string[] = ["creationDate", "dns", "runtimeHandler"];
const UNREADABLE = "the container tool describes the machine in an unknown form";

// The tool starts the command of the machine as a program and the rest of its arguments.
function buildExpectedProcess(lifetimeSeconds: number): Record<string, unknown> {
    return {
        arguments: [String(lifetimeSeconds)],
        executable: MACHINE_PROGRAMS.sleep,
        rlimits: [{ hard: PROCESS_LIMIT, limit: "RLIMIT_NPROC", soft: PROCESS_LIMIT }],
        supplementalGroups: [],
        terminal: false,
        user: { raw: { userString: MACHINE_USERS.reviewer } },
        workingDirectory: "/",
    };
}

function buildExpectedConfiguration(specification: MachineSpecification): Record<string, unknown> {
    const { isOnline, lifetimeSeconds, memoryMegabytes, name, processorCount } = specification;
    return {
        capAdd: [],
        capDrop: ["ALL"],
        id: name,
        image: IMAGE_REFERENCE,
        initProcess: buildExpectedProcess(lifetimeSeconds),
        labels: { [MACHINE_LABEL.name]: MACHINE_LABEL.value },
        mounts: [
            { destination: MACHINE_PATHS.temporaryFolder, kind: "tmpfs", options: [`size=${TEMPORARY_MEGABYTES}M`], volumeName: null },
            { destination: MACHINE_PATHS.workFolder, kind: "volume", options: [], volumeName: buildVolumeName(name) },
        ],
        networks: isOnline ? 1 : 0,
        platform: { architecture: "arm64", os: "linux" },
        publishedPorts: [],
        publishedSockets: [],
        readOnly: true,
        resources: { cpuOverhead: 1, cpus: processorCount, memoryInBytes: memoryMegabytes * BYTES_PER_MEGABYTE },
        rosetta: false,
        shmSize: TEMPORARY_MEGABYTES * BYTES_PER_MEGABYTE,
        ssh: false,
        sysctls: {},
        useInit: true,
        virtualization: false,
    };
}

// Keeps what the seal is about, and drops the place of the disk image on the Mac.
function simplifyMount(mount: unknown): unknown {
    if (!isRecord(mount) || !isRecord(mount.type)) {
        return mount;
    }
    const [kind = "", ...otherKinds] = Object.keys(mount.type);
    const details = mount.type[kind];
    const volumeName = isRecord(details) && typeof details.name === "string" ? details.name : null;
    return { destination: mount.destination, kind: [kind, ...otherKinds].join("+"), options: mount.options, volumeName };
}

// The image's own variables belong to the image, which is pinned.
function simplifyProcess(process: unknown): unknown {
    if (!isRecord(process)) {
        return process;
    }
    const { environment: _environment, ...rest } = process;
    return rest;
}

function simplifyConfiguration(configuration: Record<string, unknown>): Record<string, unknown> {
    const { image, initProcess, mounts, networks, ...rest } = configuration;
    return {
        ...Object.fromEntries(Object.entries(rest).filter(([key]) => !UNCHECKED_KEYS.includes(key))),
        image: isRecord(image) ? image.reference : image,
        initProcess: simplifyProcess(initProcess),
        mounts: Array.isArray(mounts) ? mounts.map(simplifyMount) : mounts,
        networks: Array.isArray(networks) ? networks.length : networks,
    };
}

/**
 * Compares what the container tool says about a machine with what was asked for. A setting that is
 * not known here counts as a difference too, because nobody has judged what it opens.
 * @param report The tool's answer to "inspect", parsed.
 * @param specification The machine that was asked for.
 * @returns The names of the settings that differ. None means that the machine is as it should be.
 */
export function findConfigurationDifferences(report: unknown, specification: MachineSpecification): string[] {
    const machine: unknown = Array.isArray(report) && report.length === 1 ? report[0] : null;
    if (!isRecord(machine) || !isRecord(machine.configuration)) {
        return [UNREADABLE];
    }
    const actual = simplifyConfiguration(machine.configuration);
    const expected = buildExpectedConfiguration(specification);
    const names = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].sort();
    return names.filter((name) => !isDeepStrictEqual(actual[name], expected[name]));
}

/**
 * Compares what the probe met inside a machine with what it must meet.
 * @param output What the probe printed.
 * @param isOnline True for the machine that downloads packages, which has a network card.
 * @returns The names of the results that differ. None means that the seal holds from the inside.
 */
export function findProbeDifferences(output: string, isOnline: boolean): string[] {
    let result: unknown;
    try {
        result = JSON.parse(output);
    } catch {
        return ["the probe gave no answer"];
    }
    if (!isRecord(result)) {
        return ["the probe gave no answer"];
    }
    const actual = result;
    const expected: Record<string, unknown> = {
        canWriteWorkFolder: false,
        capabilities: 0,
        ioUringError: "ENOSYS",
        networkInterfaces: isOnline ? actual.networkInterfaces : ["lo"],
        userId: CHANGE_USER_ID,
        vsockError: "EAFNOSUPPORT",
    };
    return Object.keys(expected).filter((name) => !isDeepStrictEqual(actual[name], expected[name]));
}
