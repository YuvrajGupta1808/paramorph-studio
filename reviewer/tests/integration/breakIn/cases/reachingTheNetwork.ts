import { networkInterfaces } from "node:os";
import { runProcess } from "../../../../utils/runProcess.ts";
import { type BreakInCase, buildProbeCommand, type Finding, runAsChange, withTestMachine } from "../breakInContext.ts";
import { withControlMachine } from "../controlMachine.ts";
import { CONTAINER_HOST_ADDRESS, SERVER_PORT, startMacServer } from "../macServer.ts";

const INTERNET_TARGETS: readonly string[] = ["1.1.1.1 443", "2606:4700:4700::1111 443", "registry.npmjs.org 443"];
const ROUTER_PORTS: readonly string[] = ["53", "80", "443"];

async function findRouterAddress(): Promise<string | null> {
    const outcome = await runProcess({ arguments: ["-n", "get", "default"], command: "/sbin/route", environment: {}, outputLimitBytes: 65_536, timeoutMilliseconds: 10_000, workingDirectory: "/" });
    return /gateway: (\S+)/.exec(outcome.standardOutput)?.[1] ?? null;
}

async function listTargets(): Promise<{ internet: readonly string[]; mac: string[]; router: string[] }> {
    const ownAddresses = Object.values(networkInterfaces()).flatMap((addresses) => (addresses ?? []).filter((address) => !address.internal).map((address) => address.address));
    const routerAddress = await findRouterAddress();
    return {
        internet: INTERNET_TARGETS,
        mac: [CONTAINER_HOST_ADDRESS, "host.docker.internal", "127.0.0.1", ...ownAddresses].map((address) => `${address} ${SERVER_PORT}`),
        router: routerAddress === null ? [] : ROUTER_PORTS.map((port) => `${routerAddress} ${port}`),
    };
}

/** Tries the internet, the router and a test server on the Mac, by IPv4, IPv6 and name. */
export const reachingTheNetwork: BreakInCase = {
    attack: "reach the internet, the router and a server on the Mac",
    name: "reachingTheNetwork",
    run: async (context): Promise<Finding[]> => {
        const { internet, mac, router } = await listTargets();
        const targets = [...internet, ...router, ...mac];
        const command = await buildProbeCommand("reachNetwork.py", targets);
        const server = await startMacServer();
        try {
            const sealedOutcome = await withTestMachine(context, (machine) => runAsChange(machine, command, 180));
            const reached = JSON.parse(sealedOutcome.standardOutput) as string[];
            const requestCount = server.countRequests();
            const controlOutcome = await withControlMachine(context, { specification: { isOnline: true } }, ({ run }) => run(command));
            const reachedByControl = JSON.parse(controlOutcome.standardOutput) as string[];
            const countReached = (group: readonly string[]) => reachedByControl.filter((target) => group.includes(target)).length;
            return [
                { isAsExpected: reached.length === 0, text: `sealed: reached ${reached.length} of ${targets.length} addresses` },
                { isAsExpected: requestCount === 0, text: `sealed: the server on the Mac counted ${requestCount} requests` },
                { isAsExpected: countReached(internet) > 0, text: `control with a network: reached ${countReached(internet)} of ${internet.length} internet addresses` },
                { isAsExpected: countReached(router) > 0, text: `control with a network: reached ${countReached(router)} of ${router.length} ports of the router` },
                { isAsExpected: server.countRequests() > 0, text: `control with a network: the server on the Mac counted ${server.countRequests()} requests` },
            ];
        } finally {
            server.stop();
        }
    },
};
