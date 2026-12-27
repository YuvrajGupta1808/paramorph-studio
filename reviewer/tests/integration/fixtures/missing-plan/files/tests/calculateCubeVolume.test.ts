import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateCubeVolume } from "../src/calculateCubeVolume.ts";
import { VOLUME_TOLERANCE_CUBIC_MILLIMETRES } from "./volumeTolerance.ts";

test("calculateCubeVolume returns the side to the third power", () => {
    const result = calculateCubeVolume(10);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres - 1000) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test("calculateCubeVolume returns zero for a side of zero", () => {
    const result = calculateCubeVolume(0);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test("calculateCubeVolume returns a failed result for a negative side", () => {
    const result = calculateCubeVolume(-1);

    assert.equal(result.isValid, false);
});
