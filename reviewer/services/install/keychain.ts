import { createPrivateKey } from "node:crypto";
import type { ProcessRunner } from "../../utils/runProcess.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";

const ACCOUNT = "github-app-private-key";
const SECURITY_PATH = "/usr/bin/security";
const SERVICE = "claude-reviewer";
const OUTPUT_LIMIT_BYTES = 64 * 1024;
const TIMEOUT_MILLISECONDS = 30_000;
// The Keychain stores one line, so the PEM file's lines are kept as base64.
const STORED_ENCODING = "base64";

/** Reads and writes the App key in the login Keychain. The key never appears in an argument, a log or a file. */
export class AppKeyStore {
    #runProcess: ProcessRunner;
    #environment: Record<string, string>;

    /**
     * @param runProcess Runs /usr/bin/security.
     * @param environment HOME and USER, so security finds the login Keychain.
     */
    constructor(runProcess: ProcessRunner, environment: Record<string, string>) {
        this.#runProcess = runProcess;
        this.#environment = environment;
    }

    /** @returns True when the Keychain holds an App key. */
    async hasKey(): Promise<boolean> {
        const outcome = await this.#security(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT], "");
        return outcome.exitCode === 0;
    }

    /** @returns The App key in PEM form, or a failure when it is missing or not a private key. */
    async readKey(): Promise<Result<string>> {
        const outcome = await this.#security(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"], "");
        if (outcome.exitCode !== 0) {
            return fail("not-found", "the App key is not in the Keychain. Run setup.");
        }
        const privateKey = Buffer.from(outcome.standardOutput.trim(), STORED_ENCODING).toString("utf8");
        return isPrivateKey(privateKey) ? succeed(privateKey) : fail("invalid-input", "the Keychain entry is not a private key. Run setup.");
    }

    /**
     * Saves the App key, replacing any old one. The command goes to security's standard input,
     * so the key is never an argument other processes could see.
     * @param privateKeyPem The key, already checked with isPrivateKey.
     * @returns Success, or a failure when security refused.
     */
    async storeKey(privateKeyPem: string): Promise<Result<void>> {
        const encoded = Buffer.from(privateKeyPem).toString(STORED_ENCODING);
        const command = `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w ${encoded}\n`;
        const outcome = await this.#security(["-i"], command);
        return outcome.exitCode === 0 ? succeed(undefined) : fail("rejected", "security could not save the key in the Keychain");
    }

    async #security(commandArguments: string[], input: string) {
        return this.#runProcess({
            arguments: commandArguments,
            command: SECURITY_PATH,
            environment: this.#environment,
            input,
            outputLimitBytes: OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: TIMEOUT_MILLISECONDS,
            workingDirectory: "/",
        });
    }
}

/**
 * Checks that text is a private key, before it is stored.
 * @param text The text.
 * @returns True when Node can load it as a private key.
 */
export function isPrivateKey(text: string): boolean {
    try {
        return createPrivateKey(text).type === "private";
    } catch {
        return false;
    }
}
