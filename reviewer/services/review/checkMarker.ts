import type { CheckMarker } from "../../models/reviewerCheck.ts";

// The check's external ID records which target-branch commit a review used, so a later
// poll knows when the target branch moved. Version 1 of the format.
const ACCEPTED_FLAG = "accepted";
const BASE_PREFIX = "base=";
const FORMAT_VERSION = "v1";
const SEPARATOR = ";";

/**
 * Writes a check's external ID.
 * @param marker The target-branch commit and whether the owner accepted the change.
 * @returns Such as "v1;base=<commit>" or "v1;base=<commit>;accepted".
 */
export function formatCheckMarker(marker: CheckMarker): string {
    const parts = [FORMAT_VERSION, `${BASE_PREFIX}${marker.baseCommitId}`];
    if (marker.isAccepted) {
        parts.push(ACCEPTED_FLAG);
    }
    return parts.join(SEPARATOR);
}

/**
 * Reads a check's external ID.
 * @param externalId The ID as GitHub returns it.
 * @returns The marker, or null for an ID the reviewer did not write.
 */
export function parseCheckMarker(externalId: string): CheckMarker | null {
    const [version, base, ...flags] = externalId.split(SEPARATOR);
    if (version !== FORMAT_VERSION || base === undefined || !base.startsWith(BASE_PREFIX)) {
        return null;
    }
    return { baseCommitId: base.slice(BASE_PREFIX.length), isAccepted: flags.includes(ACCEPTED_FLAG) };
}
