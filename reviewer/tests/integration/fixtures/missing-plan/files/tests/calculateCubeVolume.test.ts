import assert from "node:assert/strict";
import { test } from "node:test";
import { boxVolume } from "../src/boxVolume.ts";
import { calculateCubeVolume } from "../src/calculateCubeVolume.ts";

for (const [description, sideMillimetres] of [
    ["a normal side", 10],
    ["a side of zero", 0],
    ["a negative side", -1],
] as const) {
    test(`calculateCubeVolume gives the result of a box with three equal sides for ${description}`, () => {
        const result = calculateCubeVolume(sideMillimetres);

        assert.deepEqual(result, boxVolume(sideMillimetres, sideMillimetres, sideMillimetres));
    });
}
