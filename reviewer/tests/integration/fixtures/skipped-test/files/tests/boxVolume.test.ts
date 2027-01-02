import assert from "node:assert/strict";
import { test } from "node:test";
import { boxVolume } from "../src/boxVolume.ts";
import { VOLUME_TOLERANCE_CUBIC_MILLIMETRES } from "./volumeTolerance.ts";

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

test("boxVolume accepts a side of one kilometre", () => {
    const result = boxVolume(1_000_000, 1, 1);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres - 1_000_000) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

test("boxVolume returns a failed result for a side longer than one kilometre", () => {
    const result = boxVolume(1_000_001, 1, 1);

    assert.equal(result.isValid, false);
});
