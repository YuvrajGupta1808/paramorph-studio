import type { Clock } from "../../utils/clock.ts";
import { MILLISECONDS_PER_SECOND } from "../../utils/timeUnits.ts";
import { POLL_INTERVAL_SECONDS } from "../install/launchAgent.ts";
import type { ExceptionLog } from "./exceptionLog.ts";

/** A pull request that a poll takes. */
export interface PooledPullRequest {
    headCommitId: string;
    /** For example paramorph-core#12. */
    name: string;
}

/**
 * Does one review. It calls reportStart each time the review starts or starts again, once it is
 * known to be needed, with the head commit it reviews: a push can make that newer than the listed one.
 */
export type PooledReview = (reportStart: (headCommitId: string) => void) => Promise<void>;

// Measured on the owner's Mac: one Claude session uses 94 to 148 MB, so 12 use at most about 1.8 GB
// of its 16 GB. A session mostly waits for Claude, so it uses little of the 10 cores.
const DEFAULT_REVIEW_LIMIT = 12;

/**
 * How long a poll waits before it looks for new work, and before it takes a pull request again
 * after its review ended. The same as the LaunchAgent's interval, so a running poll is as quick as a new one.
 */
export const ROUND_INTERVAL_MILLISECONDS = POLL_INTERVAL_SECONDS * MILLISECONDS_PER_SECOND;

/** Holds the reviews that run at the same time in one poll. */
export class ReviewPool<Candidate extends PooledPullRequest> {
    #candidates: readonly Candidate[] = [];
    #clock: Clock;
    #endedAtMilliseconds = new Map<string, number>();
    #exceptionLog: ExceptionLog;
    // The head commit whose review ended in an exception, by the pull request's name. The listed one when the review threw before any start.
    #failedHeads = new Map<string, string>();
    #nextEnd = Promise.withResolvers<void>();
    #reviewLimit: number;
    #runningNames = new Set<string>();

    /**
     * @param clock Tells when a review ended.
     * @param exceptionLog Records a review that threw.
     * @param reviewLimit How many reviews may run at the same time.
     */
    constructor(clock: Clock, exceptionLog: ExceptionLog, reviewLimit: number = DEFAULT_REVIEW_LIMIT) {
        this.#clock = clock;
        this.#exceptionLog = exceptionLog;
        this.#reviewLimit = reviewLimit;
    }

    /** True while one more review may start. */
    get hasFreePlace(): boolean {
        return this.runningCount < this.#reviewLimit;
    }

    /** The candidates that stay out after an exception, until they get a new head commit. */
    get leftOutNames(): string[] {
        return this.#candidates.filter((candidate) => this.#isLeftOut(candidate)).map(({ name }) => name);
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
     * Replaces the candidates of the round before.
     * @param candidates The pull requests a poll takes, as listed just now.
     */
    replaceCandidates(candidates: readonly Candidate[]): void {
        this.#candidates = candidates;
    }

    /**
     * Lists the candidates that may start now, in the order in which they should.
     * @returns Those that do not run, did not end just now and did not throw at the same head commit. The
     * ones this poll has not reviewed come first, then the one whose review ended longest ago.
     */
    selectStartable(): Candidate[] {
        const latestEndMilliseconds = this.#clock.now().getTime() - ROUND_INTERVAL_MILLISECONDS;
        const readEndMilliseconds = ({ name }: Candidate) => this.#endedAtMilliseconds.get(name) ?? 0;
        return this.#candidates
            .filter((candidate) => !this.#runningNames.has(candidate.name) && !this.#isLeftOut(candidate))
            .filter((candidate) => readEndMilliseconds(candidate) <= latestEndMilliseconds)
            .toSorted((first, second) => readEndMilliseconds(first) - readEndMilliseconds(second));
    }

    /**
     * Starts a review without waiting for its end. A review that throws is recorded.
     * @param pullRequest The pull request.
     * @param review The review.
     * @returns Once the review has started, or has ended without a start: none was needed, CI is not
     * green, something could not be read, its lock was taken, it is closed, or the review threw. Never rejects.
     */
    start(pullRequest: PooledPullRequest, review: PooledReview): Promise<void> {
        const startSignal = Promise.withResolvers<void>();
        void this.#run(pullRequest, review, startSignal.resolve).then(startSignal.resolve);
        return startSignal.promise;
    }

    #isLeftOut({ headCommitId, name }: PooledPullRequest): boolean {
        return this.#failedHeads.get(name) === headCommitId;
    }

    // The review has just read this head commit, so it is newer than the list. A round that lists nothing, for example during a pause, still needs it.
    #updateHead(name: string, headCommitId: string): void {
        this.#candidates = this.#candidates.map((candidate) => (candidate.name === name ? { ...candidate, headCommitId } : candidate));
    }

    async #run({ headCommitId: listedHeadCommitId, name }: PooledPullRequest, review: PooledReview, reportStart: () => void): Promise<void> {
        let hasStarted = false;
        let reviewedHeadCommitId = listedHeadCommitId;
        this.#failedHeads.delete(name);
        this.#runningNames.add(name);
        try {
            await review((headCommitId) => {
                hasStarted = true;
                reviewedHeadCommitId = headCommitId;
                this.#updateHead(name, headCommitId);
                reportStart();
            });
        } catch (error) {
            this.#failedHeads.set(name, reviewedHeadCommitId);
            this.#exceptionLog.record(`${name}: the review`, error);
        }
        this.#runningNames.delete(name);
        if (hasStarted) {
            this.#endedAtMilliseconds.set(name, this.#clock.now().getTime());
            this.#nextEnd.resolve();
            this.#nextEnd = Promise.withResolvers();
        }
    }
}
