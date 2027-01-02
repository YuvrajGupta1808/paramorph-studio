import assert from "node:assert/strict";
import { test } from "node:test";
import { processTerminal } from "../../../utils/terminal.ts";

function readInteractiveWhen(isInputTerminal: boolean, isOutputTerminal: boolean): boolean {
    const input = process.stdin.isTTY;
    const output = process.stdout.isTTY;
    process.stdin.isTTY = isInputTerminal;
    process.stdout.isTTY = isOutputTerminal;
    try {
        return processTerminal.isInteractive();
    } finally {
        process.stdin.isTTY = input;
        process.stdout.isTTY = output;
    }
}

test("the terminal counts as interactive only when both input and output are a terminal", () => {
    assert.deepEqual([readInteractiveWhen(true, true), readInteractiveWhen(false, true), readInteractiveWhen(true, false)], [true, false, false]);
});
