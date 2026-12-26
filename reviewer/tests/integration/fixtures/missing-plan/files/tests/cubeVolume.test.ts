import assert from "node:assert/strict";
import { test } from "node:test";
import { cubeVolume } from "../src/cubeVolume.ts";

// Volumes are compared within a tolerance, as the Dev Bible asks for geometry.
const VOLUME_TOLERANCE_CUBIC_MILLIMETRES = 1e-9;

test("cubeVolume returns the side to the third power", () => {
    const result = cubeVolume(10);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres - 1000) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test("cubeVolume returns zero for a side of zero", () => {
    const result = cubeVolume(0);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test("cubeVolume returns a failed result for a negative side", () => {
    const result = cubeVolume(-1);

    assert.equal(result.isValid, false);
});
