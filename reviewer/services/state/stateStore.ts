import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { Clock } from "../../utils/clock.ts";
import { failOnDiskError } from "../../utils/diskError.ts";
import type { ReleaseLock } from "../../utils/fileLock.ts";
import { isRecord } from "../../utils/isRecord.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { ReviewLedger } from "../review/reviewLedger.ts";
import { isWaitInForce } from "./isWaitInForce.ts";
import { readJsonFile, writeJsonFile } from "./jsonFile.ts";

// Old counts of failed attempts and overloads are dropped past this many, so the file stays small.
// A dropped count only starts again at zero.
const ATTEMPT_ENTRY_LIMIT = 500;

const DAMAGED_MESSAGE = "the reviewer's state file is damaged; delete it to start fresh";

const INITIAL_STATE: ReviewerState = {
    attempts: {},
    isPaused: false,
    lastPollFinishedAt: null,
    lastPollSummary: null,
    limitedUntil: null,
};

const STATE_FILE_SUBJECT = "the state file";

/** What the file can hold. One from before the rename has "paused" in place of "isPaused". */
type SavedState = Partial<ReviewerState> & { paused?: boolean };

function isNullableString(value: unknown): boolean {
    return value === null || typeof value === "string";
}

function readState(value: unknown): Result<ReviewerState> {
    if (value === null) {
        return succeed({ ...INITIAL_STATE, attempts: {} });
    }
    const { paused, ...saved } = value as SavedState;
    const state = { ...saved, isPaused: saved.isPaused ?? paused };
    const attempts = state.attempts;
    const hasValidAttempts = isRecord(attempts) && Object.values(attempts).every(Number.isInteger);
    const isValid =
        hasValidAttempts &&
        typeof state.isPaused === "boolean" &&
        isNullableString(state.lastPollFinishedAt) &&
        isNullableString(state.lastPollSummary) &&
        isNullableString(state.limitedUntil);
    return isValid ? succeed(state as ReviewerState) : fail("invalid-input", DAMAGED_MESSAGE);
}

function trimAttempts(attempts: Record<string, number>): Record<string, number> {
    const entries = Object.entries(attempts);
    return Object.fromEntries(entries.slice(Math.max(0, entries.length - ATTEMPT_ENTRY_LIMIT)));
}

/** Keeps the reviewer's state in one JSON file under Application Support. */
export class StateStore implements ReviewLedger {
    #clock: Clock;
    #lockState: () => Promise<Result<ReleaseLock>>;
    #stateFile: string;

    /**
     * @param stateFile Where the state lives.
     * @param clock Tells when a round of a poll ended.
     * @param lockState Takes the lock that keeps two runs from changing the state at once, and waits for it.
     */
    constructor(stateFile: string, clock: Clock, lockState: () => Promise<Result<ReleaseLock>>) {
        this.#clock = clock;
        this.#lockState = lockState;
        this.#stateFile = stateFile;
    }

    /** @returns The state, the initial state when there is no file, or a failure for a file that is damaged or cannot be read. */
    load(): Promise<Result<ReviewerState>> {
        return failOnDiskError(async () => {
            const value = await readJsonFile(this.#stateFile);
            return value.isOk ? readState(value.value) : fail("invalid-input", DAMAGED_MESSAGE);
        }, STATE_FILE_SUBJECT);
    }

    /**
     * Changes the state and saves it, one change at a time across every run of the reviewer.
     * @param change Builds the new state from the old one.
     * @returns The new state, or a failure for a file that is damaged or cannot be used, or a lock that stays taken. Each leaves the state as it was.
     */
    async update(change: (state: ReviewerState) => ReviewerState): Promise<Result<ReviewerState>> {
        const lock = await this.#lockState();
        return lock.isOk ? this.#change(change).finally(lock.value) : fail("unavailable", `the state was not changed: ${lock.error.message}`);
    }

    async #change(change: (state: ReviewerState) => ReviewerState): Promise<Result<ReviewerState>> {
        const state = await this.load();
        if (!state.isOk) {
            return state;
        }
        const changed = change(state.value);
        return failOnDiskError(async () => {
            await writeJsonFile(this.#stateFile, { ...changed, attempts: trimAttempts(changed.attempts) });
            return succeed(changed);
        }, STATE_FILE_SUBJECT);
    }

    backOffUntil(until: Date): Promise<Result<void>> {
        // A short wait after an overload must not end a longer one after a plan limit.
        return this.#save((state) => (isWaitInForce(state.limitedUntil, until) ? state : { ...state, limitedUntil: until.toISOString() }));
    }

    clearFailures(failureKey: string): Promise<Result<void>> {
        return this.#save((state) => {
            const { [failureKey]: _cleared, ...attempts } = state.attempts;
            return { ...state, attempts };
        });
    }

    async readFailureCount(failureKey: string): Promise<Result<number>> {
        const state = await this.load();
        return state.isOk ? succeed(state.value.attempts[failureKey] ?? 0) : state;
    }

    async recordFailure(failureKey: string): Promise<Result<number>> {
        const state = await this.update((current) => ({
            ...current,
            attempts: { ...current.attempts, [failureKey]: (current.attempts[failureKey] ?? 0) + 1 },
        }));
        return state.isOk ? succeed(state.value.attempts[failureKey] ?? 0) : state;
    }

    /**
     * Records one round of a poll.
     * @param summary One line on what the round did, what it left out and how many reviews run.
     * @returns Success, or update's failure.
     */
    recordRound(summary: string): Promise<Result<void>> {
        return this.#save((state) => ({ ...state, lastPollFinishedAt: this.#clock.now().toISOString(), lastPollSummary: summary }));
    }

    async #save(change: (state: ReviewerState) => ReviewerState): Promise<Result<void>> {
        const state = await this.update(change);
        return state.isOk ? succeed(undefined) : state;
    }
}
