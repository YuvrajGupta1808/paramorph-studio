import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { failOnDiskError } from "../../../utils/diskError.ts";
import { type Result, succeed } from "../../../utils/result.ts";

async function readText(path: string): Promise<Result<string>> {
    return succeed(await readFile(path, "utf8"));
}

test("an error from the disk is a failure that names the subject and the code", async () => {
    const missingFile = join(import.meta.dirname, "missing.txt");

    const text = await failOnDiskError(() => readText(missingFile), "the file");

    assert.deepEqual(text, { error: { category: "unavailable", message: "the file cannot be used (ENOENT)" }, isOk: false });
});

for (const [bug, work] of Object.entries({
    "an argument Node refuses, which has a code too": () => readText(null as unknown as string),
    "an ordinary error": () => Promise.reject(new Error("a bug")),
    "a thrown value that is no error": () => Promise.reject("a bug"),
})) {
    test(`${bug} is thrown on, because it is a bug`, async () => {
        const wrapped = failOnDiskError(work, "the file");

        await assert.rejects(wrapped);
    });
}
