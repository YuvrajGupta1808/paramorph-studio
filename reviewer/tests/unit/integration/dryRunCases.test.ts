import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { readFolder } from "../../integration/dryRunCases.ts";

test("a folder that does not exist has no files", async () => {
    assert.deepEqual(await readFolder(join(import.meta.dirname, "missing")), new Map());
});

test("a folder that cannot be read is not taken for an empty one", async () => {
    await assert.rejects(readFolder(import.meta.filename), { code: "ENOTDIR" });
});
