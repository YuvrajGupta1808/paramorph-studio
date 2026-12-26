import type { Clock } from "../../utils/clock.ts";
import type { Logger } from "../../utils/logger.ts";

/** Does one review. It calls reportStart once it knows that the review is needed. */
export type PooledReview = (reportStart: () => void) => Promise<void>;

// Measured on the owner's Mac: one Claude session uses 94 to 148 MB, so 12 use at most about 1.8 GB
// of its 16 GB. A session mostly waits for Claude, so it uses little of the 10 cores.
const DEFAULT_REVIEW_LIMIT = 12;

/**
 * How long a poll waits before it looks for new work, and before it takes a pull request again
 * after its review ended. The same two minutes as the LaunchAgent's interval.
 */
export const ROUND_INTERVAL_MILLISECONDS = 120_000;

// Such an exception is a bug, and the first stack frame says where it is. The log holds one line per event.
function describeException(error: unknown): string {
    if (!(error instanceof Error)) {
        return "unknown";
    }
    const frame = error.stack?.split("\n").find((line) => line.startsWith("    at "))?.trim();
    const description = frame === undefined ? error.message : `${error.message} (${frame})`;
    return description.replaceAll(/\s*\n\s*/g, " ");
}

/** Holds the reviews that run at the same time in one poll. */
export class ReviewPool {
    #clock: Clock;
    #endedAtMilliseconds = new Map<string, number>();
    #failedNames = new Set<string>();
    #logger: Logger;
    #nextEnd = Promise.withResolvers<void>();
    #reviewLimit: number;
    #runningNames = new Set<string>();

    /**
     * @param clock Tells when a review ended.
     * @param logger Records a review that threw.
     * @param reviewLimit How many reviews may run at the same time.
     */
    constructor(clock: Clock, logger: Logger, reviewLimit: number = DEFAULT_REVIEW_LIMIT) {
        this.#clock = clock;
        this.#logger = logger;
        this.#reviewLimit = reviewLimit;
    }

    /** True when a review ended in an exception, which is a bug. */
    get hasFailed(): boolean {
        return this.#failedNames.size > 0;
    }

    /** True while one more review may start. */
    get hasFreePlace(): boolean {
        return this.runningCount < this.#reviewLimit;
    }

    /** Resolves when the next review that had started ends. Read it before a round, so that an end during the round counts. */
    get nextEnd(): Promise<void> {
        return this.#nextEnd.promise;
    }

    /** How many reviews run now. */
    get runningCount(): number {
        return this.#runningNames.size;
    }

    /**
     * Picks the pull requests that may start now and puts them in order.
     * @param candidates The pull requests a poll takes, by name.
     * @returns Those that do not run, did not throw and did not end just now. The ones this poll
     * has not reviewed come first, then the one whose review ended longest ago.
     */
    selectStartable<Candidate extends { name: string }>(candidates: readonly Candidate[]): Candidate[] {
        const latestEndMilliseconds = this.#clock.now().getTime() - ROUND_INTERVAL_MILLISECONDS;
        const endMillisecondsOf = ({ name }: Candidate) => this.#endedAtMilliseconds.get(name) ?? 0;
        return candidates
            .filter((candidate) => !this.#runningNames.has(candidate.name) && !this.#failedNames.has(candidate.name) && endMillisecondsOf(candidate) <= latestEndMilliseconds)
            .toSorted((first, second) => endMillisecondsOf(first) - endMillisecondsOf(second));
    }

    /**
     * Starts a review and leaves it running. A review that throws is logged and sets hasFailed.
     * @param name The pull request's name, for example paramorph-core#12.
     * @param review The review.
     * @returns Once the review has started, or has ended without a start: none was needed, the pull
     * request or its check could not be read, its lock was taken, it is closed, or the review threw. Never rejects.
     */
    start(name: string, review: PooledReview): Promise<void> {
        const started = Promise.withResolvers<void>();
        void this.#run(name, review, started.resolve).then(started.resolve);
        return started.promise;
    }

    async #run(name: string, review: PooledReview, reportStart: () => void): Promise<void> {
        let hasStarted = false;
        this.#runningNames.add(name);
        try {
            await review(() => {
                hasStarted = true;
                reportStart();
            });
        } catch (error) {
            this.#failedNames.add(name);
            this.#logger.error(`${name}: the review ended in an exception: ${describeException(error)}`);
        }
        this.#runningNames.delete(name);
        if (hasStarted) {
            this.#endedAtMilliseconds.set(name, this.#clock.now().getTime());
            this.#nextEnd.resolve();
            this.#nextEnd = Promise.withResolvers();
        }
    }
}
