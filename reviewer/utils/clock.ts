/** Tells the time. Passed in so tests can fix it. */
export interface Clock {
    /** @returns The time at the moment of the call. */
    now(): Date;
}

/** The real clock. */
export const systemClock: Clock = {
    now: () => new Date(),
};
