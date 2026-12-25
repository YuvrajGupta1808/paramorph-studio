import assert from "node:assert/strict";
import { test } from "node:test";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";
import { aProcessOutcome, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";

const ENCODED_KEY = Buffer.from(TEST_PRIVATE_KEY_PEM).toString("base64");

function storeWith(standardOutput = "") {
    const requests: ProcessRequest[] = [];
    const runProcess = async (request: ProcessRequest): Promise<ProcessOutcome> => {
        requests.push(request);
        return aProcessOutcome({ standardOutput });
    };
    return { requests, store: new AppKeyStore(runProcess, { HOME: "/Users/ada" }) };
}

test("the App key goes to the Keychain on standard input, never as an argument", async () => {
    const { requests, store } = storeWith();

    await store.storeKey(TEST_PRIVATE_KEY_PEM);

    const request = requests[0];
    assert.deepEqual(request?.arguments, ["-i"]);
    assert.ok(request?.input?.includes(ENCODED_KEY));
    assert.ok(!request?.arguments.some((argument) => argument.includes(ENCODED_KEY.slice(0, 40))));
});

test("the App key read from the Keychain comes back as the PEM that was stored", async () => {
    const { store } = storeWith(`${ENCODED_KEY}\n`);

    const key = await store.readKey();

    assert.equal(key.isOk && key.value, TEST_PRIVATE_KEY_PEM);
});
