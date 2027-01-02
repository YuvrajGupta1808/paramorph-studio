import { createPrivateKey, sign } from "node:crypto";
import { MILLISECONDS_PER_SECOND } from "../../utils/timeUnits.ts";

// GitHub accepts an App token for at most 10 minutes. The clock is moved back a minute
// because GitHub rejects a token issued "in the future" by a Mac whose clock runs fast.
const CLOCK_DRIFT_SECONDS = 60;
const LIFETIME_SECONDS = 540;

function encodeSegment(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/**
 * Builds the short-lived JSON Web Token that signs in as the GitHub App itself.
 * @param appId The App's numeric ID.
 * @param privateKeyPem The App's private key, in PEM form.
 * @param now The current time.
 * @returns The signed token. It only lets the App list installations and mint installation tokens.
 */
export function createAppJsonWebToken(appId: string, privateKeyPem: string, now: Date): string {
    const issuedAtSeconds = Math.floor(now.getTime() / MILLISECONDS_PER_SECOND) - CLOCK_DRIFT_SECONDS;
    const header = encodeSegment({ alg: "RS256", typ: "JWT" });
    const payload = encodeSegment({ exp: issuedAtSeconds + LIFETIME_SECONDS, iat: issuedAtSeconds, iss: appId });
    const signingInput = `${header}.${payload}`;
    const signature = sign("RSA-SHA256", Buffer.from(signingInput), createPrivateKey(privateKeyPem));
    return `${signingInput}.${signature.toString("base64url")}`;
}
