import assert from "node:assert/strict";
import { test } from "node:test";
import { maskSecrets } from "../../../utils/maskSecrets.ts";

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

test("a private key header with no end line masks the key's lines and keeps the prose after it", () => {
    const text = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7xS2f1Zk8rLxW\nqA9u+3Lw==\nThe key above was committed.";

    assert.equal(maskSecrets(text), "[masked secret]\nThe key above was committed.");
});

test("the end of a key quoted without its header is masked with the lines before it", () => {
    assert.equal(maskSecrets("See the key below:\nqA9u+3Lw==\n-----END PRIVATE KEY-----\ndone"), "See the key below:\n[masked secret]\ndone");
});

test("a full key line quoted alone is masked", () => {
    assert.equal(maskSecrets("x MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7xS2f1Zk8r/xW y"), "x [masked secret] y");
});
