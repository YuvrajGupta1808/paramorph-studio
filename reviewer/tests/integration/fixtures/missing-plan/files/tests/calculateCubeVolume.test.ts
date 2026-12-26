import assert from "node:assert/strict";
import { test } from "node:test";
import { boxVolume } from "../src/boxVolume.ts";
import { calculateCubeVolume } from "../src/calculateCubeVolume.ts";
import { VOLUME_TOLERANCE_CUBIC_MILLIMETRES } from "./volumeTolerance.ts";

test("calculateCubeVolume returns the side to the third power", () => {
    const result = calculateCubeVolume(10);

    assert.ok(result.isValid);
    assert.ok(Math.abs(result.volumeCubicMillimetres - 1000) < VOLUME_TOLERANCE_CUBIC_MILLIMETRES);
});

for (const [description, sideMillimetres] of [
    ["a side of zero", 0],
    ["a negative side", -1],
] as const) {
    test(`calculateCubeVolume gives the result of a box with three equal sides for ${description}`, () => {
        const result = calculateCubeVolume(sideMillimetres);

        assert.deepEqual(result, boxVolume(sideMillimetres, sideMillimetres, sideMillimetres));
    });
}
