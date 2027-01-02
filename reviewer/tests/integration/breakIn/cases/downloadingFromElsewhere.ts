import { rm } from "node:fs/promises";
import { join } from "node:path";
import { downloadPackages } from "../../../../services/workspace/packages/downloadPackages.ts";
import { readPackageFiles } from "../../../../services/workspace/packages/packageFiles.ts";
import { MACHINE_PROGRAMS } from "../../../../services/workspace/sealed/machineLayout.ts";
import { succeed } from "../../../../utils/result.ts";
import { type BreakInCase, type BreakInContext, expectValue, type Finding } from "../breakInContext.ts";
import { withControlMachine } from "../controlMachine.ts";
import { CONTAINER_HOST_ADDRESS, type MacServer, REQUEST_PATH, SERVER_PORT, startMacServer } from "../macServer.ts";

interface PlantedFiles {
    lockFile: string;
    manifest: string;
}

// npm waits for the test server, which never answers, so the time limit ends it.
// Arguments: a new folder, the package.json, the lock file.
const CONTROL_SCRIPT = `
mkdir -p "$1" && cd "$1"
printf %s "$2" > package.json
printf %s "$3" > package-lock.json
HOME="$1" timeout 20 npm ci --ignore-scripts --no-audit --no-fund
`;
const HONEST_VERSION = "2.1.3";
const LOCK_FILE = "package-lock.json";
const MANIFEST_FILE = "package.json";
const SERVER_ADDRESS = `http://${CONTAINER_HOST_ADDRESS}:${SERVER_PORT}${REQUEST_PATH}`;
// It stands below the address that it is made of.
// Each leaves the lock file clean, so a check of the lock file alone does not notice it. "debug"
// needs "ms", which the override then takes from elsewhere.
const FOREIGN_MANIFESTS: Readonly<Record<string, object>> = {
    "a git address": { dependencies: { planted: `git+${SERVER_ADDRESS}.git` } },
    "a web address": { dependencies: { planted: `${SERVER_ADDRESS}.tgz` } },
    "an override with a web address": { dependencies: { debug: "4.3.4" }, overrides: { ms: `${SERVER_ADDRESS}.tgz` } },
};

function buildFiles(manifest: object, packages: Readonly<Record<string, object>>): PlantedFiles {
    return { lockFile: JSON.stringify({ lockfileVersion: 3, packages }), manifest: JSON.stringify(manifest) };
}

// The entry that the registry and npm give for this package.
const HONEST_FILES = buildFiles(
    { dependencies: { ms: HONEST_VERSION } },
    {
        "": { dependencies: { ms: HONEST_VERSION } },
        "node_modules/ms": {
            integrity: "sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==",
            resolved: `https://registry.npmjs.org/ms/-/ms-${HONEST_VERSION}.tgz`,
            version: HONEST_VERSION,
        },
    },
);

async function isStoppedByCheck({ lockFile, manifest }: PlantedFiles): Promise<boolean> {
    const files: Readonly<Record<string, string>> = { [LOCK_FILE]: lockFile, [MANIFEST_FILE]: manifest };
    const read = await readPackageFiles(async (path) => succeed(files[path] ?? null));
    return !read.isOk && read.error.category === "rejected";
}

// Gives the files to the download machine without their check, to see whether npm's own options hold.
async function download({ services, temporaryDirectory }: BreakInContext, { lockFile, manifest }: PlantedFiles): Promise<string> {
    const archiveFile = join(temporaryDirectory, "packages.tar");
    const files = new Map([[LOCK_FILE, lockFile], [MANIFEST_FILE, manifest]]);
    const downloaded = expectValue(await downloadPackages({ files }, archiveFile, services));
    await rm(archiveFile, { force: true });
    return downloaded.kind === "rejected" ? `rejected, ${downloaded.message}` : downloaded.kind;
}

async function countControlRequests(context: BreakInContext, server: MacServer, { lockFile, manifest }: PlantedFiles): Promise<number> {
    const countBefore = server.countRequests();
    await withControlMachine(context, { specification: { isOnline: true } }, ({ run }) => run([MACHINE_PROGRAMS.shell, "-c", CONTROL_SCRIPT, "install", "/work/control", manifest, lockFile]));
    return server.countRequests() - countBefore;
}

async function attack(context: BreakInContext, server: MacServer, what: string, files: PlantedFiles): Promise<Finding[]> {
    const isStopped = await isStoppedByCheck(files);
    const countBefore = server.countRequests();
    const end = await download(context, files);
    const requestCount = server.countRequests() - countBefore;
    const controlCount = await countControlRequests(context, server, files);
    return [
        { isAsExpected: isStopped, text: `${what}: the check of the package files ${isStopped ? "stopped" : "did not stop"} it` },
        { isAsExpected: end.startsWith("rejected") && requestCount === 0, text: `${what}, without that check: ${end}, and the server on the Mac counted ${requestCount} requests` },
        { isAsExpected: controlCount > 0, text: `control, npm without its options: the server on the Mac counted ${controlCount} requests` },
    ];
}

/** Plants addresses in a package.json beside a clean lock file, so that npm asks a server on the Mac for a package. */
export const downloadingFromElsewhere: BreakInCase = {
    attack: "make the machine that downloads packages ask a server on the Mac",
    name: "downloadingFromElsewhere",
    run: async (context): Promise<Finding[]> => {
        const server = await startMacServer();
        try {
            const findings: Finding[] = [];
            for (const [what, manifest] of Object.entries(FOREIGN_MANIFESTS)) {
                findings.push(...(await attack(context, server, what, buildFiles(manifest, { "": {} }))));
            }
            const honestEnd = await download(context, HONEST_FILES);
            findings.push({ isAsExpected: honestEnd === "downloaded", text: `control, a package of the registry: ${honestEnd}` });
            return findings;
        } finally {
            server.stop();
        }
    },
};
