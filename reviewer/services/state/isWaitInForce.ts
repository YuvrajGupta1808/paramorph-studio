/**
 * Says whether a saved wait for Claude goes on after a moment. The state keeps the end of the last
 * wait, so a wait can have passed.
 * @param limitedUntil The end of the wait as the state holds it, or null when there was none.
 * @param moment The time to compare it with.
 * @returns True when the wait ends after the moment. A date that cannot be read is no wait.
 */
export function isWaitInForce(limitedUntil: string | null, moment: Date): boolean {
    return limitedUntil !== null && Date.parse(limitedUntil) > moment.getTime();
}
