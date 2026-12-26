import { boxVolume, type VolumeResult } from "./boxVolume.ts";

/**
 * Works out the volume of a cube.
 * @param sideMillimetres The length of each side.
 * @returns The volume, or a failed result when the side is negative.
 */
export function calculateCubeVolume(sideMillimetres: number): VolumeResult {
    return boxVolume(sideMillimetres, sideMillimetres, sideMillimetres);
}
