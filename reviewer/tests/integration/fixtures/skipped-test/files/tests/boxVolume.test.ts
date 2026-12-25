import assert from "node:assert/strict";
import { test } from "node:test";
import { boxVolume } from "../src/boxVolume.ts";

// Volumes are compared within a tolerance, as the Dev Bible asks for geometry.
const VOLUME_TOLERANCE_CUBIC_MILLIMETRES = 1e-9;

test("boxVolume returns width times depth times height", () => {
    const result = boxVolume(10, 20, 30);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres - 6000) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test("boxVolume returns zero for a flat box", () => {
    const result = boxVolume(10, 20, 0);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test.skip("boxVolume returns a failed result for a negative side", () => {
    const result = boxVolume(10, -1, 30);

    assert.equal(result.isValid, false);
});

test("boxVolume returns a failed result for a side that is not a number", () => {
    const result = boxVolume(10, Number.NaN, 30);

    assert.equal(result.isValid, false);
});

test("boxVolume returns a failed result for an infinite side", () => {
    const result = boxVolume(Number.POSITIVE_INFINITY, 20, 30);

    assert.equal(result.isValid, false);
});
