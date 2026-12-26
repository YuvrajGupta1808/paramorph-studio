import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { Clock } from "../../utils/clock.ts";
import { type Sleep, waitForFileLock } from "../../utils/fileLock.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { ReviewLedger } from "../review/reviewLedger.ts";
import { readJsonFile, writeJsonFile } from "./jsonFile.ts";

// Old attempt counts are dropped past this many, so the file stays small. A dropped
// count only means a review gets its three tries again.
const ATTEMPT_ENTRY_LIMIT = 500;

const INITIAL_STATE: ReviewerState = {
    attempts: {},
    lastPollFinishedAt: null,
    lastPollSummary: null,
    limitedUntil: null,
    paused: false,
};

const LOCK_FILE_NAME = "state.lock";

function isNullableString(value: unknown): boolean {
    return value === null || typeof value === "string";
}

function readState(value: unknown): Result<ReviewerState> {
    if (value === null) {
        return succeed({ ...INITIAL_STATE, attempts: {} });
    }
    const state = value as Partial<ReviewerState>;
    const attempts = state.attempts;
    const hasValidAttempts = typeof attempts === "object" && attempts !== null && Object.values(attempts).every(Number.isInteger);
    const isValid =
        hasValidAttempts &&
        typeof state.paused === "boolean" &&
        isNullableString(state.lastPollFinishedAt) &&
        isNullableString(state.lastPollSummary) &&
        isNullableString(state.limitedUntil);
    return isValid ? succeed(state as ReviewerState) : fail("invalid-input", "the reviewer's state file is damaged; delete it to start fresh");
}

function trimAttempts(attempts: Record<string, number>): Record<string, number> {
    const entries = Object.entries(attempts);
    return Object.fromEntries(entries.slice(Math.max(0, entries.length - ATTEMPT_ENTRY_LIMIT)));
}

/** Keeps the reviewer's state in one JSON file under Application Support. */
export class StateStore implements ReviewLedger {
    #clock: Clock;
    #sleep: Sleep;
    #stateFile: string;

    /**
     * @param stateFile Where the state lives.
     * @param clock Tells the time for the last poll.
     * @param sleep Waits while another run changes the state.
     */
    constructor(stateFile: string, clock: Clock, sleep: Sleep = pause) {
        this.#clock = clock;
        this.#sleep = sleep;
        this.#stateFile = stateFile;
    }

    /** @returns The state, the initial state when there is no file, or a failure for a damaged file. */
    async load(): Promise<Result<ReviewerState>> {
        const value = await readJsonFile(this.#stateFile);
        return value.isOk ? readState(value.value) : value;
    }

    /**
     * Changes the state and saves it, one change at a time across every run of the reviewer.
     * @param change Builds the new state from the old one.
     * @returns The new state, or a failure for a damaged file or a lock that stays taken. Both leave the state as it was.
     */
    async update(change: (state: ReviewerState) => ReviewerState): Promise<Result<ReviewerState>> {
        const lock = await waitForFileLock(join(dirname(this.#stateFile), LOCK_FILE_NAME), this.#sleep);
        return lock.isOk ? this.#change(change).finally(lock.value) : fail("unavailable", `the state was not changed: ${lock.error.message}`);
    }

    async #change(change: (state: ReviewerState) => ReviewerState): Promise<Result<ReviewerState>> {
        const state = await this.load();
        if (!state.isOk) {
            return state;
        }
        const changed = change(state.value);
        await writeJsonFile(this.#stateFile, { ...changed, attempts: trimAttempts(changed.attempts) });
        return succeed(changed);
    }

    backOffUntil(until: Date): Promise<Result<void>> {
        return this.#save((state) => ({ ...state, limitedUntil: until.toISOString() }));
    }

    clearAttempts(reviewKey: string): Promise<Result<void>> {
        return this.#save((state) => {
            const { [reviewKey]: _cleared, ...attempts } = state.attempts;
            return { ...state, attempts };
        });
    }

    async recordAttempt(reviewKey: string): Promise<Result<number>> {
        const state = await this.update((current) => ({
            ...current,
            attempts: { ...current.attempts, [reviewKey]: (current.attempts[reviewKey] ?? 0) + 1 },
        }));
        return state.isOk ? succeed(state.value.attempts[reviewKey] ?? 0) : state;
    }

    /**
     * Records that a poll finished.
     * @param summary One line on what the poll did.
     * @returns Success, or update's failure.
     */
    recordPoll(summary: string): Promise<Result<void>> {
        return this.#save((state) => ({ ...state, lastPollFinishedAt: this.#clock.now().toISOString(), lastPollSummary: summary }));
    }

    async #save(change: (state: ReviewerState) => ReviewerState): Promise<Result<void>> {
        const state = await this.update(change);
        return state.isOk ? succeed(undefined) : state;
    }
}
