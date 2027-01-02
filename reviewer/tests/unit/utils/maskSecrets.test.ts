import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { maskSecrets, maskSecretsInName } from "../../../utils/maskSecrets.ts";

// Looks like a line of a key to the masker and like nothing else to a person.
const FAKE_KEY_LINE = "Ab/1".repeat(16);

test("known token formats are masked", () => {
    const secrets = [
        `ghp_${"A".repeat(36)}`,
        `github_pat_${"B1".repeat(20)}`,
        `AKIA${"C".repeat(16)}`,
        `AIza${"D".repeat(35)}`,
        `sk-ant-${"e".repeat(30)}`,
        `xoxb-${"1".repeat(12)}`,
        "-----BEGIN PRIVATE KEY-----\nMIIEvQ\n-----END PRIVATE KEY-----",
    ];

    const masked = secrets.map(maskSecrets);

    assert.deepEqual(masked, secrets.map(() => "[masked secret]"));
});

test("a value assigned to a secret-like name is masked and the name kept", () => {
    assert.equal(maskSecrets('const apiKey = "hunter2hunter2";'), 'const apiKey = "[masked secret]";');
    assert.equal(maskSecrets("PASSWORD=correct-horse"), "PASSWORD=[masked secret]");
});

test("a long run of mixed letters and digits is masked", () => {
    assert.equal(maskSecrets("x 9f8e7d6c5b4a39281706f5e4d3c2b1a0Zq y"), "x [masked secret] y");
});

test("commit IDs, file paths and plain prose are kept", () => {
    const text = `Head ${"a1".repeat(20)} in reviewer/services/review/reviewPullRequest.ts: the volume check is fine.`;

    assert.equal(maskSecrets(text), text);
});

test("a private key header with no end line masks the rest of that value", () => {
    const text = `-----BEGIN PRIVATE KEY-----\n${FAKE_KEY_LINE}\nqA9u+3Lw==\nThe key above was committed.`;

    assert.equal(maskSecrets(text), "[masked secret]");
});

test("an end line with no header masks everything before it in that value", () => {
    assert.equal(maskSecrets("See the key below:\nqA9u+3Lw==\n-----END PRIVATE KEY-----\ndone"), "[masked secret]\ndone");
});

test("a full key line quoted alone is masked", () => {
    assert.equal(maskSecrets(`x ${FAKE_KEY_LINE} y`), "x [masked secret] y");
});

// Test keys are made here, so no key is ever committed.
const TEST_KEYS = {
    ed25519: generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }).toString().trim(),
    rsa: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" }).toString().trim(),
};

function listKeyForms(pem: string): Record<string, string> {
    const lines = pem.split("\n");
    return {
        doubleQuotes: `"${pem}"`,
        environment: `PRIVATE_KEY="${pem.replaceAll("\n", "\\n")}"`,
        indented: `key: |\n${lines.map((line) => `    ${line}`).join("\n")}`,
        json: JSON.stringify({ privateKey: pem }),
        singleQuotes: `'${pem}'`,
    };
}

for (const [keyType, pem] of Object.entries(TEST_KEYS)) {
    test(`a ${keyType} key written as JSON, .env, indented or in quotes shows no line of itself`, () => {
        const bodyLines = pem.split("\n").filter((line) => !line.startsWith("-----"));

        const shown = Object.entries(listKeyForms(pem)).filter(([, value]) => bodyLines.some((line) => maskSecrets(value).includes(line)));

        assert.deepEqual(shown.map(([form]) => form), []);
    });
}

test("a password in backticks is masked, whether the name or the value is quoted", () => {
    const values = ["`password`: `hunter2secret`", "const password = `hunter2secret`;", "secret=`s3cr3tvalue`", "'apiKey': 'abcdef123456'"];

    assert.deepEqual(values.map(maskSecrets).filter((masked) => /hunter2secret|s3cr3tvalue|abcdef123456/.test(masked)), []);
});

test("a long file name with no digits is shown whole", () => {
    const path = "packages/parametric/src/sketch/commands/sketchToggleConstruction.ts";

    assert.equal(maskSecretsInName(path), path);
});

test("a lone key line in quoted text is masked, at a PEM line's 64 characters and OpenSSH's 70", () => {
    const pem = `x ${"ab/1".repeat(16)} y`;
    const openSsh = `x\\n${"Ab+2".repeat(17)}cd\\ny`;

    assert.deepEqual([maskSecrets(pem), maskSecrets(openSsh)], ["x [masked secret] y", "x\\[masked secret]\\ny"]);
});

test("everything the masking at c1bb0fb hid in one value is still hidden", () => {
    const secrets = [
        `ghp_${"A1b2".repeat(9)}`,
        `github_pat_${"B1c2".repeat(6)}`,
        "AKIAABCDEFGHIJKLMNOP",
        `AIza${"D4".repeat(17)}x`,
        `sk-ant-${"e5".repeat(15)}`,
        "xoxb-123456789012-abc",
        "eyJhbGciOi1234.eyJzdWIiOi5678.SflKxwRJSMeKKF2QT4",
        "9f8e7d6c5b4a39281706f5e4d3c2b1a0Zq",
    ];
    const named = ['password = "hunter2secret"', "apiKey: 'abcdef123456'", "TOKEN=abcdefgh123"];

    const shown = [...secrets.filter((secret) => maskSecrets(`see ${secret} here`).includes(secret)), ...named.filter((value) => !maskSecrets(value).includes("[masked secret]"))];

    assert.deepEqual(shown, []);
});

test("a long named value keeps everything beside its key-like run masked", () => {
    const hexKey = "0123456789abcdef".repeat(4);
    // 86 URL-safe base64 characters: the length of 64 random bytes, with "-" and "_" inside.
    const jwtSecret = `${"Zq9x".repeat(18)}-_${"Mw3K".repeat(3)}k8`;

    const masked = [maskSecrets(`API_TOKEN="${hexKey}:hunter2secret"`), maskSecrets(`JWT_SECRET=${jwtSecret}`)];

    assert.deepEqual(masked.filter((value) => /hunter2secret|Mw3K|k8/.test(value)), []);
});

test("a named secret is masked when its value opens with one quote and ends at another", () => {
    assert.doesNotMatch(maskSecrets("The line `password: 'hunter2secret` was added"), /hunter2secret/);
});
