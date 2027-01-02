import assert from "node:assert/strict";
import { test } from "node:test";
import { bringInPackages } from "../../../../../services/workspace/packages/bringInPackages.ts";
import { installPackages, type NpmRequest } from "../../../../../services/workspace/packages/installPackages.ts";
import type { ProcessOutcome } from "../../../../../utils/runProcess.ts";
import { aDiskError } from "../../../../fakes/builders.ts";
import { type FakeCommand, FakeContainer } from "../../../../fakes/fakeContainer.ts";

const FILES = { files: new Map([["package.json", '{"name":"$(touch planted)"}']]) };
const isNpm = ({ command }: FakeCommand) => command[0] === "/usr/bin/npm";

function aRequest(overrides: Partial<NpmRequest> = {}): NpmRequest {
    return { cacheFolder: "/work/checks/1/cache", files: FILES, folder: "/work/checks/1/packages", isOnline: true, limitSeconds: 60, user: "change", ...overrides };
}

test("npm installs from the official registry, runs no script and reads no settings of the repo", async () => {
    const container = new FakeContainer();

    const result = await installPackages(container.openMachine(), aRequest());

    const npm = container.commands.find(isNpm);
    assert.deepEqual(result, { isOk: true, value: { kind: "installed" } });
    assert.deepEqual(npm?.command, [
        ...["/usr/bin/npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier"],
        ...["--allow-directory=none", "--allow-file=none", "--allow-git=none", "--allow-remote=none"],
        ...["--registry", "https://registry.npmjs.org/", "--cache", "/work/checks/1/cache"],
    ]);
    assert.deepEqual([npm?.environment.NPM_CONFIG_USERCONFIG, npm?.environment.TMPDIR], ["/dev/null", "/work/checks/1"]);
});

test("npm takes everything from the cache in a machine without a network", async () => {
    const container = new FakeContainer();

    await installPackages(container.openMachine(), aRequest({ isOnline: false }));

    assert.equal(container.commands.find(isNpm)?.command.at(-1), "--offline");
});

test("the text of a package file goes in as input and never as a part of a command", async () => {
    const container = new FakeContainer();

    await installPackages(container.openMachine(), aRequest());

    const [written] = container.commands;
    assert.equal(written?.input, JSON.stringify(Object.fromEntries(FILES.files)));
    assert.equal(written?.command.join(" ").includes("planted"), false);
});

interface NpmEnd {
    answer: Partial<ProcessOutcome>;
    kind: string;
}

const NPM_ENDS: readonly NpmEnd[] = [
    ...["E404", "EALLOWDIRECTORY", "EALLOWFILE", "EALLOWGIT", "EALLOWREMOTE", "EBADPLATFORM", "EINTEGRITY", "EOVERRIDE", "ERESOLVE", "ETARGET", "EUSAGE"].map((code) => ({ answer: { exitCode: 1, standardError: `npm error code ${code}\n` }, kind: "rejected" })),
    ...["ECONNRESET", "ETIMEDOUT", "E500", "ENOTCACHED"].map((code) => ({ answer: { exitCode: 1, standardError: `npm error code ${code}\n` }, kind: "unfinished" })),
    { answer: { exitCode: 1, standardError: "npm error code ENOSPC\n" }, kind: "over-limit" },
    { answer: { exitCode: 1, standardError: "no code at all" }, kind: "unfinished" },
    { answer: { exitCode: 1, standardError: "a package named npm error code E404\n" }, kind: "unfinished" },
];

for (const { answer, kind } of NPM_ENDS) {
    test(`npm that ends with ${JSON.stringify(answer.standardError)} counts as ${kind}`, async () => {
        const container = new FakeContainer();
        container.answerCommand = (command) => (isNpm(command) ? answer : undefined);

        const result = await installPackages(container.openMachine(), aRequest());

        assert.equal(result.isOk && result.value.kind, kind);
    });
}

test("npm that reaches its time limit is over the limit", async () => {
    const container = new FakeContainer();
    container.answerCommand = (command) => {
        container.nowMilliseconds += isNpm(command) ? 60_000 : 0;
        return isNpm(command) ? { exitCode: 137 } : undefined;
    };

    const result = await installPackages(container.openMachine(), aRequest({ limitSeconds: 60 }));

    assert.equal(result.isOk && result.value.kind, "over-limit");
});

test("npm that the kernel kills for its memory is over the limit", async () => {
    const container = new FakeContainer();
    container.answerCommand = (command) => {
        container.censusAnswer = `processes=0 memoryKills=${isNpm(command) ? 1 : 0}\n`;
        return isNpm(command) ? { exitCode: 137 } : undefined;
    };

    const result = await installPackages(container.openMachine(), aRequest());

    assert.equal(result.isOk && result.value.kind, "over-limit");
});

test("package files that cannot be written are unavailable, and npm does not run", async () => {
    const container = new FakeContainer();
    container.answerCommand = () => ({ exitCode: 1 });

    const result = await installPackages(container.openMachine(), aRequest());

    assert.equal(!result.isOk && result.error.category, "unavailable");
    assert.equal(container.commands.some(isNpm), false);
});

test("the reviewer's user installs the packages of a clean copy from the file, without a network", async () => {
    const container = new FakeContainer();

    const result = await bringInPackages(container.openMachine(), { archiveFile: "/tmp/job/packages.tar", copyName: "head", files: FILES });

    const npm = container.commands.find(isNpm);
    assert.equal(result.isOk && result.value.kind, "installed");
    assert.deepEqual(container.commands[1]?.command, ["/usr/bin/tar", "--no-same-owner", "-xf", "-", "-C", "/work/clean/head.packages"]);
    assert.equal(container.commands[1]?.inputFile, "/tmp/job/packages.tar");
    assert.deepEqual([npm?.workingDirectory, npm?.command.at(-1)], ["/work/clean/head", "--offline"]);
    assert.equal(
        container.commands.every((command) => command.user === "1000:1000"),
        true,
    );
});

test("packages that cannot be unpacked are unavailable", async () => {
    const container = new FakeContainer();
    container.answerCommand = ({ inputFile }) => (inputFile === undefined ? undefined : { exitCode: 2 });

    const result = await bringInPackages(container.openMachine(), { archiveFile: "/tmp/job/packages.tar", copyName: "head", files: FILES });

    assert.equal(!result.isOk && result.error.category, "unavailable");
    assert.equal(container.commands.some(isNpm), false);
});

test("a file with packages that the Mac's disk cannot read is unavailable, and the machine is not used again", async () => {
    const container = new FakeContainer();
    container.answerCommand = ({ inputFile }) => {
        if (inputFile !== undefined) {
            throw aDiskError("ENOSPC");
        }
        return undefined;
    };
    const machine = container.openMachine();

    const result = await bringInPackages(machine, { archiveFile: "/tmp/job/packages.tar", copyName: "head", files: FILES });

    assert.deepEqual(result, { error: { category: "unavailable", message: "the file with the packages cannot be used (ENOSPC)" }, isOk: false });
    assert.equal(machine.isLost, true);
});
