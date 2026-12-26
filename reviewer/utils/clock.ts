/** Tells the time. Passed in so tests can fix it. */
export interface Clock {
    now(): Date;
}

/** The real clock. */
export const systemClock: Clock = {
    now: () => new Date(),
};
