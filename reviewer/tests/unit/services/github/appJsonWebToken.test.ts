import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { createAppJsonWebToken } from "../../../../services/github/appJsonWebToken.ts";

const NOW = new Date("2026-12-25T12:00:00Z");

function createSignedToken() {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const token = createAppJsonWebToken("123456", privateKey.export({ format: "pem", type: "pkcs8" }).toString(), NOW);
    const [header = "", payload = "", signature = ""] = token.split(".");
    return { header, payload, publicKey, signature };
}

const readPart = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());

test("the App token says that it is signed with RS256", () => {
    const { header } = createSignedToken();

    assert.deepEqual(readPart(header), { alg: "RS256", typ: "JWT" });
});

test("the App token names the App and lives at most ten minutes, from now or earlier", () => {
    const { payload } = createSignedToken();

    const claims = readPart(payload);

    assert.deepEqual([claims.iss, claims.exp - claims.iat <= 600, claims.iat <= NOW.getTime() / 1000], ["123456", true, true]);
});

test("the App token's signature is made with the App key", () => {
    const { header, payload, publicKey, signature } = createSignedToken();

    const isGenuine = verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url"));

    assert.equal(isGenuine, true);
});
