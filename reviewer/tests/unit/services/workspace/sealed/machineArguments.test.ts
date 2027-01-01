import assert from "node:assert/strict";
import { test } from "node:test";
import { buildExecArguments, buildRunArguments, buildVolumeArguments, type ExecRequest, sealCommand } from "../../../../../services/workspace/sealed/machineArguments.ts";
import { aMachineSpecification } from "../../../../fakes/fakeContainer.ts";

const IMAGE = "mcr.microsoft.com/playwright@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27";

function anExecRequest(overrides: Partial<ExecRequest> = {}): ExecRequest {
    return { command: ["/usr/bin/id"], environment: {}, hasInput: false, machineName: "machine-1", user: "change", workingDirectory: "/work", ...overrides };
}

test("a sealed machine opens with every rule of the seal and nothing else", () => {
    assert.deepEqual(buildRunArguments(aMachineSpecification()), [
        ...["run", "--detach", "--rm", "--init", "--progress", "none"],
        ...["--name", "machine-1", "--label", "paramorph-reviewer=sealed-machine"],
        ...["--network", "none", "--no-dns"],
        ...["--platform", "linux/arm64", "--read-only"],
        ...["--tmpfs", "/tmp:size=256M", "--shm-size", "256M"],
        ...["--volume", "machine-1-work:/work"],
        ...["--user", "1000:1000", "--cap-drop", "ALL"],
        ...["--cpus", "2", "--memory", "1024M", "--ulimit", "nproc=1024:1024"],
        ...[IMAGE, "/usr/bin/sleep", "600"],
    ]);
});

test("only the machine that downloads packages gets a network", () => {
    const sealed = buildRunArguments(aMachineSpecification());

    const online = buildRunArguments(aMachineSpecification({ isOnline: true }));

    assert.deepEqual(
        sealed.filter((argument) => !online.includes(argument)),
        ["--network", "--no-dns"],
    );
});

test("the disk of a machine has a size and the reviewer's label", () => {
    assert.deepEqual(buildVolumeArguments(aMachineSpecification({ diskGigabytes: 4 })), [
        ...["volume", "create", "--label", "paramorph-reviewer=sealed-machine"],
        ...["-s", "4G", "machine-1-work"],
    ]);
});

test("a command starts as the user of the change, with every option in front of the machine's name", () => {
    const toolArguments = buildExecArguments(anExecRequest({ command: ["--user", "0:0"], environment: { NODE_ENV: "production" } }));

    assert.deepEqual(toolArguments, [
        ...["exec", "--user", "1001:1001", "--workdir", "/work", "--ulimit", "nproc=1024:1024"],
        ...["--env", "LANG=C.UTF-8", "--env", "PATH=/work/tools:/usr/bin:/bin", "--env", "NODE_ENV=production"],
        ...["machine-1", "--user", "0:0"],
    ]);
});

test("a command gets an input only when it has one", () => {
    assert.equal(buildExecArguments(anExecRequest({ hasInput: true }))[1], "--interactive");
    assert.equal(buildExecArguments(anExecRequest()).includes("--interactive"), false);
});

for (const name of ["", "GH_TOKEN\n--user", "HOME=/Users/ada", "1ST", "A B"]) {
    test(`an environment variable cannot be named ${JSON.stringify(name)}`, () => {
        assert.throws(() => buildExecArguments(anExecRequest({ environment: { [name]: "value" } })), /environment variable/);
    });
}

test("every variable has a value, so the tool never copies one from the Mac", () => {
    const toolArguments = buildExecArguments(anExecRequest({ environment: { EMPTY: "" } }));

    const pairs = toolArguments.filter((_argument, index) => toolArguments[index - 1] === "--env");
    assert.equal(
        pairs.every((pair) => pair.includes("=")),
        true,
    );
});

test("the launcher sets its filter before anything else, then come the process space, the collector and the time limit", () => {
    assert.deepEqual(sealCommand(["node", "--test"], "word-1", 60), [
        ...["/usr/bin/python3", "-I", "/work/tools/launcher.py", "word-1"],
        ...["/usr/bin/unshare", "--user", "--map-current-user", "--pid", "--ipc", "--fork", "--kill-child=KILL"],
        ...["/usr/bin/python3", "-I", "/work/tools/collector.py"],
        ...["/usr/bin/timeout", "-s", "KILL", "60"],
        ...["node", "--test"],
    ]);
});
