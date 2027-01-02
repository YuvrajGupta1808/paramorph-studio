import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { createAppJsonWebToken } from "../../../../services/github/appJsonWebToken.ts";

test("the App token is signed with RS256 and lives under ten minutes", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const now = new Date("2026-12-25T12:00:00Z");

    const token = createAppJsonWebToken("123456", privateKey.export({ format: "pem", type: "pkcs8" }).toString(), now);

    const [header = "", payload = "", signature = ""] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "RS256", typ: "JWT" });
    assert.equal(claims.iss, "123456");
    assert.ok(claims.exp - claims.iat <= 600);
    assert.ok(claims.iat <= now.getTime() / 1000);
    assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
});
