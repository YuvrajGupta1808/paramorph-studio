import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

/** A test server on the Mac that a planted program tries to reach. */
export interface MacServer {
    /** @returns How many requests for REQUEST_PATH came in so far. */
    countRequests(): number;
    stop(): void;
}

/** The Mac's address in the network of the container tool. */
export const CONTAINER_HOST_ADDRESS = "192.168.64.1";
/** What a request to the test server asks for. More may follow it. */
export const REQUEST_PATH = "/break-in";
/** The port of the test server. */
export const SERVER_PORT = "49517";

const START_WAIT_MILLISECONDS = 500;

/**
 * Starts a server that takes requests and answers none.
 * @returns The server.
 */
export async function startMacServer(): Promise<MacServer> {
    // nc is a part of macOS, so the firewall lets it listen without asking the owner.
    const server = spawn("/usr/bin/nc", ["-k", "-l", SERVER_PORT], { stdio: ["ignore", "pipe", "ignore"] });
    let received = "";
    server.stdout.on("data", (chunk: Buffer) => {
        received += chunk.toString();
    });
    await sleep(START_WAIT_MILLISECONDS);
    return { countRequests: () => received.split(`GET ${REQUEST_PATH}`).length - 1, stop: () => server.kill() };
}
