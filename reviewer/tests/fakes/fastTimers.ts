// Loaded before other code, it lets every timer of the process run out a thousand times sooner, in the same order.
const SPEED = 1000;
const setRealTimeout = globalThis.setTimeout;

globalThis.setTimeout = ((callback: () => void, milliseconds: number) => setRealTimeout(callback, milliseconds / SPEED)) as typeof setTimeout;
