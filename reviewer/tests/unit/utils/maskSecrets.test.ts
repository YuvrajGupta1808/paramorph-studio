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
