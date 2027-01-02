import assert from "node:assert/strict";
import { test } from "node:test";
import { findConfigurationDifferences, findProbeDifferences } from "../../../../../services/workspace/sealed/checkSeal.ts";
import { aMachineReport, aMachineSpecification } from "../../../../fakes/fakeContainer.ts";

const MAC_FOLDER = { destination: "/Users/ada", options: [], type: { virtiofs: {} } };
const PROBE = { canWriteWorkFolder: false, capabilities: 0, ioUringError: "ENOSYS", networkInterfaces: ["lo"], userId: 1001, vsockError: "EAFNOSUPPORT" };
const SPECIFICATION = aMachineSpecification();
const TEMPORARY_MOUNT = { destination: "/tmp", options: ["size=256M"], type: { tmpfs: {} } };
const WORK_MOUNT = { destination: "/work", options: [], type: { volume: { name: "machine-1-work" } } };

test("a machine that is as it was asked for has no difference", () => {
    assert.deepEqual(findConfigurationDifferences(aMachineReport(SPECIFICATION), SPECIFICATION), []);
});

test("the machine that downloads packages has one network", () => {
    const specification = aMachineSpecification({ isOnline: true });

    assert.deepEqual(findConfigurationDifferences(aMachineReport(specification), specification), []);
});

for (const [name, value] of Object.entries({
    aSettingOfALaterVersion: true,
    capAdd: ["CAP_NET_ADMIN"],
    capDrop: [],
    id: "another-machine",
    image: { reference: "docker.io/library/alpine:latest" },
    initProcess: { user: { raw: { userString: "0:0" } } },
    labels: {},
    mounts: [TEMPORARY_MOUNT, WORK_MOUNT, MAC_FOLDER],
    networks: [{ network: "default" }],
    platform: { architecture: "amd64", os: "linux" },
    publishedPorts: [{ hostPort: 8080 }],
    publishedSockets: [{ hostPath: "/var/run/agent.sock" }],
    readOnly: false,
    resources: { cpuOverhead: 1, cpus: 8, memoryInBytes: 1024 },
    rosetta: true,
    shmSize: 1,
    ssh: true,
    sysctls: { "net.ipv4.ip_forward": "1" },
    useInit: false,
    virtualization: true,
})) {
    test(`another value of ${name} is a difference`, () => {
        assert.deepEqual(findConfigurationDifferences(aMachineReport(SPECIFICATION, { [name]: value }), SPECIFICATION), [name]);
    });
}

for (const { mounts, what } of [
    { mounts: [TEMPORARY_MOUNT, { ...WORK_MOUNT, type: { volume: { name: "another-disk" } } }], what: "another disk" },
    { mounts: [TEMPORARY_MOUNT, { ...WORK_MOUNT, type: { virtiofs: {}, volume: { name: "machine-1-work" } } }], what: "a mount of two kinds" },
    { mounts: [{ ...TEMPORARY_MOUNT, options: [] }, WORK_MOUNT], what: "a temporary folder without a limit" },
]) {
    test(`${what} is a difference`, () => {
        assert.deepEqual(findConfigurationDifferences(aMachineReport(SPECIFICATION, { mounts }), SPECIFICATION), ["mounts"]);
    });
}

for (const report of [null, {}, [], [{}], [{ configuration: "text" }], [...aMachineReport(SPECIFICATION), ...aMachineReport(SPECIFICATION)]]) {
    test(`a report of another form is a difference: ${JSON.stringify(report)?.slice(0, 40)}`, () => {
        assert.equal(findConfigurationDifferences(report, SPECIFICATION).length, 1);
    });
}

test("a probe that met every refusal has no difference", () => {
    assert.deepEqual(findProbeDifferences(JSON.stringify(PROBE), false), []);
});

for (const [name, value] of Object.entries({ canWriteWorkFolder: true, capabilities: 1, ioUringError: null, networkInterfaces: ["eth0", "lo"], userId: 0, vsockError: null })) {
    test(`a probe with another ${name} is a difference`, () => {
        assert.deepEqual(findProbeDifferences(JSON.stringify({ ...PROBE, [name]: value }), false), [name]);
    });
}

test("a network card is no difference in the machine that downloads packages", () => {
    assert.deepEqual(findProbeDifferences(JSON.stringify({ ...PROBE, networkInterfaces: ["eth0", "lo"] }), true), []);
});

for (const output of ["", "[]", "null", "{"]) {
    test(`a probe that answers ${JSON.stringify(output)} is a difference`, () => {
        assert.equal(findProbeDifferences(output, false).length > 0, true);
    });
}
