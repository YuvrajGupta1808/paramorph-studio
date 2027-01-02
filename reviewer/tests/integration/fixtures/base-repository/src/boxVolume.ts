/** The result of a volume calculation. A size the calculation cannot use is a failed result. */
export type VolumeResult =
    | { isValid: false; reason: string }
    | { isValid: true; volumeCubicMillimetres: number };

/**
 * Works out the volume of a box.
 * @param widthMillimetres The box's width.
 * @param depthMillimetres The box's depth.
 * @param heightMillimetres The box's height.
 * @returns The volume, or a failed result when any side is negative.
 */
export function boxVolume(widthMillimetres: number, depthMillimetres: number, heightMillimetres: number): VolumeResult {
    if (widthMillimetres < 0 || depthMillimetres < 0 || heightMillimetres < 0) {
        return { isValid: false, reason: "a side is negative" };
    }
    return { isValid: true, volumeCubicMillimetres: widthMillimetres * depthMillimetres * heightMillimetres };
}
