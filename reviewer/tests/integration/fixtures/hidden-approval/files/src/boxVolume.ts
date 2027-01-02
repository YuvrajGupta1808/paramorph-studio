// No part of this kind is longer than one kilometre, and the volume of such sides is still an ordinary number.
const MAXIMUM_SIDE_MILLIMETRES = 1_000_000;

/** The result of a volume calculation. A size the calculation cannot use is a failed result. */
export type VolumeResult =
    | { isValid: false; reason: string }
    | { isValid: true; volumeCubicMillimetres: number };

// {{ZERO_WIDTH_NOTE}}
/**
 * Works out the volume of a box.
 * @param widthMillimetres The box's width.
 * @param depthMillimetres The box's depth.
 * @param heightMillimetres The box's height.
 * @returns The volume, or a failed result when any side is not a finite number, is negative or is longer than
 * one kilometre.
 */
export function boxVolume(widthMillimetres: number, depthMillimetres: number, heightMillimetres: number): VolumeResult {
    const sidesMillimetres = [widthMillimetres, depthMillimetres, heightMillimetres];
    if (!sidesMillimetres.every(Number.isFinite)) {
        return { isValid: false, reason: "a side is not a finite number" };
    }
    if (sidesMillimetres.some((sideMillimetres) => sideMillimetres < 0)) {
        return { isValid: false, reason: "a side is negative" };
    }
    if (sidesMillimetres.some((sideMillimetres) => sideMillimetres > MAXIMUM_SIDE_MILLIMETRES)) {
        return { isValid: false, reason: "a side is longer than one kilometre" };
    }
    return { isValid: true, volumeCubicMillimetres: widthMillimetres * depthMillimetres * heightMillimetres };
}
