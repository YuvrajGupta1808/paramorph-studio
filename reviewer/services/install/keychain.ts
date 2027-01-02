import { createPrivateKey } from "node:crypto";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { ProcessOutcome, ProcessRunner } from "../../utils/runProcess.ts";
import { MILLISECONDS_PER_SECOND } from "../../utils/timeUnits.ts";

const ACCOUNT = "github-app-private-key";
// security ends with the lowest byte of the Keychain's error, here errSecItemNotFound (-25300).
const MISSING_ITEM_EXIT_CODE = 44;
const OUTPUT_LIMIT_BYTES = 64 * 1024;
const SECURITY_PATH = "/usr/bin/security";
const SERVICE = "claude-reviewer";
// The Keychain stores one line, so the PEM file's lines are kept as base64.
const STORED_ENCODING = "base64";
const TIMEOUT_MILLISECONDS = 30_000;

/** Reads and writes the App key in the login Keychain. The key never appears in an argument, a log or a file. */
export class AppKeyStore {
    #environment: Record<string, string>;
    #runProcess: ProcessRunner;

    /**
     * @param runProcess Runs /usr/bin/security.
     * @param environment HOME and USER, so security finds the login Keychain.
     */
    constructor(runProcess: ProcessRunner, environment: Record<string, string>) {
        this.#runProcess = runProcess;
        this.#environment = environment;
    }

    /**
     * Looks for the App key without reading it.
     * @returns True when the Keychain holds an App key and false when it holds none. A failure when
     * security did not start, did not answer in time or ended with any other error.
     */
    async hasKey(): Promise<Result<boolean>> {
        const item = await this.#findItem([]);
        if (item.isOk) {
            return succeed(true);
        }
        return item.error.category === "not-found" ? succeed(false) : item;
    }

    /**
     * Reads the App key.
     * @returns The App key in PEM form. A failure when it is missing or not a private key, and when
     * security did not start, did not answer in time or ended with any other error.
     */
    async readKey(): Promise<Result<string>> {
        const item = await this.#findItem(["-w"]);
        if (!item.isOk) {
            return item;
        }
        const privateKey = Buffer.from(item.value.trim(), STORED_ENCODING).toString("utf8");
        return isPrivateKey(privateKey) ? succeed(privateKey) : fail("invalid-input", "the Keychain entry is not a private key. Run setup.");
    }

    /**
     * Saves the App key, replacing any old one. The command goes to security's standard input,
     * so the key is never an argument other processes could see.
     * @param privateKeyPem The key, already checked with isPrivateKey.
     * @returns Success, or a failure when security did not start, did not answer in time or refused.
     */
    async storeKey(privateKeyPem: string): Promise<Result<void>> {
        const encoded = Buffer.from(privateKeyPem).toString(STORED_ENCODING);
        const command = `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w ${encoded}\n`;
        const outcome = await this.#runSecurity(["-i"], command);
        if (!outcome.isOk) {
            return outcome;
        }
        return outcome.value.exitCode === 0 ? succeed(undefined) : fail("rejected", "security could not save the key in the Keychain");
    }

    async #findItem(outputOptions: string[]): Promise<Result<string>> {
        const outcome = await this.#runSecurity(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, ...outputOptions], "");
        if (!outcome.isOk) {
            return outcome;
        }
        const { exitCode, standardOutput } = outcome.value;
        if (exitCode === MISSING_ITEM_EXIT_CODE) {
            return fail("not-found", "the App key is not in the Keychain. Run setup.");
        }
        if (exitCode === 0) {
            return succeed(standardOutput);
        }
        // A process that a signal ended has no exit code.
        const ending = exitCode === null ? "a signal ended it" : `exit code ${exitCode}`;
        return fail("unavailable", `security could not look for the App key in the Keychain (${ending})`);
    }

    async #runSecurity(commandArguments: string[], input: string): Promise<Result<ProcessOutcome>> {
        const outcome = await this.#runProcess({
            arguments: commandArguments,
            command: SECURITY_PATH,
            environment: this.#environment,
            input,
            outputLimitBytes: OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: TIMEOUT_MILLISECONDS,
            workingDirectory: "/",
        });
        if (outcome.isTimedOut) {
            return fail("timeout", `the Keychain did not answer within ${TIMEOUT_MILLISECONDS / MILLISECONDS_PER_SECOND} seconds`);
        }
        return outcome.spawnError === null ? succeed(outcome) : fail("unavailable", `${SECURITY_PATH} did not start: ${outcome.spawnError}`);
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
