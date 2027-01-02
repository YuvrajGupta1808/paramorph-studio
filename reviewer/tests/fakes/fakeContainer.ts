import { ContainerTool } from "../../services/workspace/sealed/containerTool.ts";
import { buildVolumeName, MACHINE_LABEL, type MachineSpecification } from "../../services/workspace/sealed/machineArguments.ts";
import { MACHINE_PATHS } from "../../services/workspace/sealed/machineLayout.ts";
import type { MachineServices } from "../../services/workspace/sealed/openSealedMachine.ts";
import { SealedMachine } from "../../services/workspace/sealed/sealedMachine.ts";
import type { Clock } from "../../utils/clock.ts";
import type { ProcessOutcome, ProcessRequest } from "../../utils/runProcess.ts";
import { aProcessOutcome } from "./builders.ts";

/** One command that reached a fake machine, without what wraps it. */
export interface FakeCommand {
    command: readonly string[];
    environment: Record<string, string>;
    input: string | undefined;
    inputFile: string | undefined;
    /** True for a command that the launcher starts. */
    isSealed: boolean;
    outputFile: string | undefined;
    user: string;
    workingDirectory: string;
}

/** Changes the answer to a call. Undefined leaves the usual answer. */
export type Answer<Call> = (call: Call) => Partial<ProcessOutcome> | undefined;

const CONTAINER_PATH = "/opt/test/container";
const MEGABYTE = 1024 * 1024;
// How many parts sealCommand puts in front of a command.
const SEAL_LENGTH = 18;
const SEALED_PROBE_ANSWER = { canWriteWorkFolder: false, capabilities: 0, ioUringError: "ENOSYS", networkInterfaces: ["lo"], userId: 1001, vsockError: "EAFNOSUPPORT" };

/** @returns A small machine without a network, unless overridden. */
export function aMachineSpecification(overrides: Partial<MachineSpecification> = {}): MachineSpecification {
    return { diskGigabytes: 1, isOnline: false, lifetimeSeconds: 600, memoryMegabytes: 1024, name: "machine-1", processorCount: 2, ...overrides };
}

/** @returns What the container tool says about a machine, in the form of version 1.8.0. */
export function aMachineReport({ isOnline, lifetimeSeconds, memoryMegabytes, name, processorCount }: MachineSpecification, overrides: Record<string, unknown> = {}): unknown[] {
    const configuration = {
        capAdd: [],
        capDrop: ["ALL"],
        creationDate: "2026-12-30T10:00:00Z",
        dns: { nameservers: [] },
        id: name,
        image: { reference: "mcr.microsoft.com/playwright@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27" },
        initProcess: {
            arguments: [String(lifetimeSeconds)],
            environment: ["PATH=/usr/bin"],
            executable: "/usr/bin/sleep",
            rlimits: [{ hard: 1024, limit: "RLIMIT_NPROC", soft: 1024 }],
            supplementalGroups: [],
            terminal: false,
            user: { raw: { userString: "1000:1000" } },
            workingDirectory: "/",
        },
        labels: { [MACHINE_LABEL.name]: MACHINE_LABEL.value },
        mounts: [
            { destination: "/tmp", options: ["size=256M"], type: { tmpfs: {} } },
            { destination: "/work", options: [], type: { volume: { name: buildVolumeName(name) } } },
        ],
        networks: isOnline ? [{ network: "default" }] : [],
        platform: { architecture: "arm64", os: "linux" },
        publishedPorts: [],
        publishedSockets: [],
        readOnly: true,
        resources: { cpuOverhead: 1, cpus: processorCount, memoryInBytes: memoryMegabytes * MEGABYTE },
        rosetta: false,
        runtimeHandler: "container-runtime-linux",
        shmSize: 256 * MEGABYTE,
        ssh: false,
        sysctls: {},
        useInit: true,
        virtualization: false,
        ...overrides,
    };
    return [{ configuration, id: name }];
}

function readOption(toolArguments: readonly string[], name: string): string {
    return toolArguments[toolArguments.indexOf(name) + 1] ?? "";
}

function readCommand({ arguments: toolArguments, input, inputFile, outputFile }: ProcessRequest, machineName: string): FakeCommand & { startWord: string } {
    const nameIndex = toolArguments.indexOf(machineName);
    const options = toolArguments.slice(0, nameIndex);
    const whole = toolArguments.slice(nameIndex + 1);
    const isSealed = whole[2] === MACHINE_PATHS.launcher;
    const pairs = options.flatMap((option, index) => (option === "--env" ? [(options[index + 1] ?? "").split(/=(.*)/s)] : []));
    return {
        command: isSealed ? whole.slice(SEAL_LENGTH) : whole,
        environment: Object.fromEntries(pairs.map(([name = "", value = ""]) => [name, value])),
        input,
        inputFile,
        isSealed,
        outputFile,
        startWord: isSealed ? (whole[3] ?? "") : "",
        user: readOption(options, "--user"),
        workingDirectory: readOption(options, "--workdir"),
    };
}

/** Stands in for Apple's container tool: it keeps the names of machines and disks, and answers every command with success. */
export class FakeContainer {
    answerCommand: Answer<FakeCommand> = () => undefined;
    answerTool: Answer<readonly string[]> = () => undefined;
    censusAnswer = "processes=0 memoryKills=0\n";
    /** Stands still until a test moves nowMilliseconds. */
    clock: Clock = { now: () => new Date(this.nowMilliseconds) };
    /** Every command in a machine but the count of processes. */
    commands: FakeCommand[] = [];
    machineNames = new Set<string>();
    nowMilliseconds = 0;
    requests: ProcessRequest[] = [];
    specification = aMachineSpecification();
    tool = new ContainerTool({ containerPath: CONTAINER_PATH, homeDirectory: "/home/ada", runProcess: (request) => this.run(request) });
    volumeNames = new Set<string>();
    #wordCount = 0;

    /** @returns A random word of the reviewer, which counts up here. */
    createWord = (): string => {
        this.#wordCount += 1;
        return `word-${this.#wordCount}`;
    };

    /** @returns How many machines and disks are there now. */
    countLeftovers(): number {
        return this.machineNames.size + this.volumeNames.size;
    }

    /** @returns An open machine in this fake. */
    openMachine(): SealedMachine {
        this.machineNames.add(this.specification.name);
        return new SealedMachine({ clock: this.clock, createWord: this.createWord, name: this.specification.name, tool: this.tool });
    }

    /** @returns The services that open a machine in this fake, with any of them replaced. */
    services(overrides: Partial<MachineServices> = {}): MachineServices {
        const logger = { error: () => undefined, info: () => undefined };
        return { clock: this.clock, createWord: this.createWord, guardAgainstExit: () => () => undefined, logger, tool: this.tool, ...overrides };
    }

    async run(request: ProcessRequest): Promise<ProcessOutcome> {
        this.requests.push(request);
        const answer = this.answerTool(request.arguments);
        if (answer !== undefined) {
            return aProcessOutcome(answer);
        }
        return request.arguments[0] === "exec" ? this.#runCommand(request) : aProcessOutcome({ standardOutput: this.#manage(request.arguments) });
    }

    #runCommand(request: ProcessRequest): ProcessOutcome {
        const machineName = [...this.machineNames].find((name) => request.arguments.includes(name)) ?? "";
        const { startWord, ...command } = readCommand(request, machineName);
        if (!command.isSealed && command.command.some((part) => part.includes("memoryKills"))) {
            return aProcessOutcome({ standardOutput: this.censusAnswer });
        }
        this.commands.push(command);
        const isProbe = command.command.at(-1) === MACHINE_PATHS.sealProbe;
        const answer = this.answerCommand(command) ?? { standardOutput: isProbe ? JSON.stringify(SEALED_PROBE_ANSWER) : "" };
        return aProcessOutcome({ ...answer, standardError: `${command.isSealed ? `${startWord}\n` : ""}${answer.standardError ?? ""}` });
    }

    #manage(toolArguments: readonly string[]): string {
        const name = toolArguments.at(-1) ?? "";
        const label = { configuration: { labels: { [MACHINE_LABEL.name]: MACHINE_LABEL.value } } };
        switch (toolArguments.slice(0, toolArguments[0] === "volume" ? 2 : 1).join(" ")) {
            case "delete":
                this.machineNames.delete(name);
                return "";
            case "inspect":
                return JSON.stringify(aMachineReport({ ...this.specification, isOnline: !this.#lastRunArguments().includes("none"), name }));
            case "ls":
                return JSON.stringify([...this.machineNames].map((id) => ({ ...label, id })));
            case "run":
                this.machineNames.add(readOption(toolArguments, "--name"));
                return "";
            case "volume create":
                this.volumeNames.add(name);
                return "";
            case "volume delete":
                this.volumeNames.delete(name);
                return "";
            case "volume ls":
                return JSON.stringify([...this.volumeNames].map((id) => ({ ...label, id })));
            default:
                return "";
        }
    }

    // "none" also stands behind --progress, so only the part about the network is looked at.
    #lastRunArguments(): string[] {
        const last = this.requests.map((request) => request.arguments).findLast(([action]) => action === "run") ?? [];
        return last.slice(last.indexOf("--network"), last.indexOf("--platform"));
    }
}
