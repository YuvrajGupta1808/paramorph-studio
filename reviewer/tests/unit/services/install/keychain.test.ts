import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";

const PRIVATE_KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const ENCODED_KEY = Buffer.from(PRIVATE_KEY).toString("base64");

function storeWith(standardOutput = "") {
    const requests: ProcessRequest[] = [];
    const runProcess = async (request: ProcessRequest): Promise<ProcessOutcome> => {
        requests.push(request);
        return { exitCode: 0, isOutputTruncated: false, isTimedOut: false, spawnError: null, standardError: "", standardOutput };
    };
    return { requests, store: new AppKeyStore(runProcess, { HOME: "/Users/ada" }) };
}

test("the App key goes to the Keychain on standard input, never as an argument", async () => {
    const { requests, store } = storeWith();

    await store.storeKey(PRIVATE_KEY);

    const request = requests[0];
    assert.deepEqual(request?.arguments, ["-i"]);
    assert.ok(request?.input?.includes(ENCODED_KEY));
    assert.ok(!request?.arguments.some((argument) => argument.includes(ENCODED_KEY.slice(0, 40))));
});

test("the App key read from the Keychain comes back as the PEM that was stored", async () => {
    const { store } = storeWith(`${ENCODED_KEY}\n`);

    const key = await store.readKey();

    assert.equal(key.isOk && key.value, PRIVATE_KEY);
});
