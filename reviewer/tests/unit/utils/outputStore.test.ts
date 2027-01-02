import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readErrorCode } from "../../../utils/diskError.ts";
import { FileOutput, MemoryOutput } from "../../../utils/outputStore.ts";

function aNewFile(t: TestContext): string {
    const folder = mkdtempSync(join(tmpdir(), "output-store-"));
    t.after(() => rmSync(folder, { recursive: true }));
    return join(folder, "output.tar");
}

for (const { expectedText, keptPart } of [
    { expectedText: "abcd", keptPart: "first" },
    { expectedText: "efgh", keptPart: "last" },
] as const) {
    test(`the ${keptPart} part of a long output is kept`, () => {
        const output = new MemoryOutput(4, keptPart);

        for (const piece of ["ab", "cde", "f", "gh"]) {
            output.append(Buffer.from(piece));
        }

        assert.deepEqual({ isTruncated: output.isTruncated, text: output.readText() }, { isTruncated: true, text: expectedText });
    });

    test(`an output at its limit is whole when the ${keptPart} part is kept`, () => {
        const output = new MemoryOutput(4, keptPart);

        output.append(Buffer.from("abcd"));

        assert.deepEqual({ isTruncated: output.isTruncated, text: output.readText() }, { isTruncated: false, text: "abcd" });
    });

    test(`an output without end takes no more memory when the ${keptPart} part is kept`, () => {
        const output = new MemoryOutput(4, keptPart);

        for (let piece = 0; piece < 1000; piece += 1) {
            output.append(Buffer.from("abcd"));
        }

        assert.equal(output.chunks.length, 1);
    });
}

test("an output that goes to a file is written there, for the owner alone", (t) => {
    const path = aNewFile(t);
    const output = new FileOutput(path, 4);

    output.append(Buffer.from([0, 255, 0, 255]));
    output.close();

    assert.deepEqual([...readFileSync(path)], [0, 255, 0, 255]);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(output.isTruncated, false);
});

test("a file gets nothing past the limit", (t) => {
    const path = aNewFile(t);
    const output = new FileOutput(path, 4);

    output.append(Buffer.from("abcd"));
    output.append(Buffer.from("e"));
    output.close();

    assert.equal(readFileSync(path, "utf8"), "abcd");
    assert.equal(output.isTruncated, true);
});

test("a file that is there already is never written over", (t) => {
    const path = aNewFile(t);
    writeFileSync(path, "older");

    assert.throws(() => new FileOutput(path, 4), { code: "EEXIST" });
});

test("a disk that refuses a part is kept apart from the limit", (t) => {
    const output = new FileOutput(aNewFile(t), 4);
    output.close();

    output.append(Buffer.from("ab"));

    assert.equal(readErrorCode(output.diskError), "EBADF");
    assert.equal(output.isTruncated, false);
});
