import assert from "node:assert/strict";
import { test } from "node:test";
import { AppKeyStore } from "../../../../services/install/keychain.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";
import { buildProcessOutcome, TEST_PRIVATE_KEY_PEM } from "../../../fakes/builders.ts";

const ENCODED_KEY = Buffer.from(TEST_PRIVATE_KEY_PEM).toString("base64");
const FAILED_LOOKUPS = [
    { category: "timeout", message: "the Keychain did not answer within 30 seconds", outcome: { exitCode: null, isTimedOut: true }, situation: "does not answer in time" },
    { category: "unavailable", message: "/usr/bin/security did not start: spawn EAGAIN", outcome: { exitCode: null, spawnError: "spawn EAGAIN" }, situation: "does not start" },
    { category: "unavailable", message: "security could not look for the App key in the Keychain (exit code 36)", outcome: { exitCode: 36 }, situation: "ends with another error" },
    { category: "unavailable", message: "security could not look for the App key in the Keychain (a signal ended it)", outcome: { exitCode: null }, situation: "is ended by a signal" },
] as const;
// What security ends with for errSecItemNotFound.
const MISSING_ITEM = { exitCode: 44 };

function createStoreWith(processOutcome: Partial<ProcessOutcome> = {}) {
    const requests: ProcessRequest[] = [];
    const runProcess = async (request: ProcessRequest): Promise<ProcessOutcome> => {
        requests.push(request);
        return buildProcessOutcome(processOutcome);
    };
    return { requests, store: new AppKeyStore(runProcess, { HOME: "/Users/ada" }) };
}

test("the App key goes to the Keychain on standard input, never as an argument", async () => {
    const { requests, store } = createStoreWith();

    await store.storeKey(TEST_PRIVATE_KEY_PEM);

    const request = requests[0];
    assert.deepEqual(request?.arguments, ["-i"]);
    assert.ok(request?.input?.includes(ENCODED_KEY));
    assert.ok(!request?.arguments.some((argument) => argument.includes(ENCODED_KEY.slice(0, 40))));
});

test("the App key read from the Keychain comes back as the PEM that was stored", async () => {
    const { requests, store } = createStoreWith({ standardOutput: `${ENCODED_KEY}\n` });

    const key = await store.readKey();

    assert.deepEqual({ isKeyRead: requests[0]?.arguments.includes("-w"), key }, { isKeyRead: true, key: succeed(TEST_PRIVATE_KEY_PEM) });
});

test("an App key that the Keychain does not hold sends the owner to setup", async () => {
    const { store } = createStoreWith(MISSING_ITEM);

    const key = await store.readKey();

    assert.deepEqual(key, fail("not-found", "the App key is not in the Keychain. Run setup."));
});

test("a Keychain entry that is not a private key sends the owner to setup", async () => {
    const { store } = createStoreWith({ standardOutput: "bm90LWEta2V5\n" });

    const key = await store.readKey();

    assert.deepEqual(key, fail("invalid-input", "the Keychain entry is not a private key. Run setup."));
});

test("looking for an App key that the Keychain does not hold finds none", async () => {
    const { store } = createStoreWith(MISSING_ITEM);

    const hasKey = await store.hasKey();

    assert.deepEqual(hasKey, succeed(false));
});

test("looking for an App key that the Keychain holds finds it without reading it", async () => {
    const { requests, store } = createStoreWith();

    const hasKey = await store.hasKey();

    assert.deepEqual({ hasKey, isKeyRead: requests[0]?.arguments.includes("-w") }, { hasKey: succeed(true), isKeyRead: false });
});

for (const { category, message, outcome, situation } of FAILED_LOOKUPS) {
    test(`reading the App key says so when security ${situation}`, async () => {
        const { store } = createStoreWith(outcome);

        const key = await store.readKey();

        assert.deepEqual(key, fail(category, message));
    });

    test(`looking for the App key says so when security ${situation}`, async () => {
        const { store } = createStoreWith(outcome);

        const hasKey = await store.hasKey();

        assert.deepEqual(hasKey, fail(category, message));
    });
}

for (const [situation, outcome, failure] of [
    ["does not answer in time", { exitCode: null, isTimedOut: true }, fail("timeout", "the Keychain did not answer within 30 seconds")],
    ["refuses", { exitCode: 1 }, fail("rejected", "security could not save the key in the Keychain")],
] as const) {
    test(`saving the App key says so when security ${situation}`, async () => {
        const { store } = createStoreWith(outcome);

        const stored = await store.storeKey(TEST_PRIVATE_KEY_PEM);

        assert.deepEqual(stored, failure);
    });
}
