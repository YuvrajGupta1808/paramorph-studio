import type { Clock } from "../../utils/clock.ts";
import type { Logger } from "../../utils/logger.ts";
import { maskSecrets, maskSecretsInName } from "../../utils/maskSecrets.ts";
import { MILLISECONDS_PER_SECOND } from "../../utils/timeUnits.ts";
import { POLL_INTERVAL_SECONDS } from "../install/launchAgent.ts";

/** A pull request that a poll takes. */
export interface PooledPullRequest {
    headCommitId: string;
    /** For example paramorph-core#12. */
    name: string;
}

/** Does one review. It calls reportStart once it knows that the review is needed. */
export type PooledReview = (reportStart: () => void) => Promise<void>;

// Measured on the owner's Mac: one Claude session uses 94 to 148 MB, so 12 use at most about 1.8 GB
// of its 16 GB. A session mostly waits for Claude, so it uses little of the 10 cores.
const DEFAULT_REVIEW_LIMIT = 12;

// How V8 names the reviewer's own files in a stack.
const REVIEWER_URL = new URL("../../", import.meta.url).href;

/**
 * How long a poll waits before it looks for new work, and before it takes a pull request again
 * after its review ended. The same as the LaunchAgent's interval, so a running poll is as quick as a new one.
 */
export const ROUND_INTERVAL_MILLISECONDS = POLL_INTERVAL_SECONDS * MILLISECONDS_PER_SECOND;

// How V8 starts each line of a stack that names a place in the code.
const STACK_FRAME_PREFIX = "    at ";

// An error thrown inside Node has Node's own frames first, and those do not say where the reviewer went wrong.
function findRevealingFrame(stack: string): string | undefined {
    const frames = stack.split("\n").filter((line) => line.startsWith(STACK_FRAME_PREFIX));
    return (frames.find((frame) => frame.includes(REVIEWER_URL)) ?? frames[0])?.trim();
}

// Such an exception is a bug, and one stack frame says where it is. The log holds one line per event.
// The message can quote what the code was working on, so it is masked.
function describeException(error: unknown): string {
    if (!(error instanceof Error)) {
        return "unknown";
    }
    const frame = findRevealingFrame(error.stack ?? "");
    const message = maskSecrets(error.message);
    const description = frame === undefined ? message : `${message} (${maskSecretsInName(frame)})`;
    return description.replaceAll(/\s*\n\s*/g, " ");
}

/** Holds the reviews that run at the same time in one poll. */
export class ReviewPool {
    #clock: Clock;
    #endedAtMilliseconds = new Map<string, number>();
    // The head commit whose review ended in an exception, by the pull request's name.
    #failedHeads = new Map<string, string>();
    #hasFailed = false;
    #logger: Logger;
    #nextEnd = Promise.withResolvers<void>();
    #reviewLimit: number;
    #runningNames = new Set<string>();

    /**
     * @param clock Tells when a review ended.
     * @param logger Records each exception.
     * @param reviewLimit How many reviews may run at the same time.
     */
    constructor(clock: Clock, logger: Logger, reviewLimit: number = DEFAULT_REVIEW_LIMIT) {
        this.#clock = clock;
        this.#logger = logger;
        this.#reviewLimit = reviewLimit;
    }

    /** True when a review or a part of a round ended in an exception, which is a bug. */
    get hasFailed(): boolean {
        return this.#hasFailed;
    }

    /** True while one more review may start. */
    get hasFreePlace(): boolean {
        return this.runningCount < this.#reviewLimit;
    }

    /** The pull requests that stay out after an exception, until they get a new head commit. */
    get leftOutNames(): string[] {
        return [...this.#failedHeads.keys()];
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
     * Logs an exception with its place in the code, and sets hasFailed.
     * @param event What ended, for example "the start of reviews".
     * @param exception What was thrown.
     */
    recordException(event: string, exception: unknown): void {
        this.#hasFailed = true;
        this.#logger.error(`${event} ended in an exception: ${describeException(exception)}`);
    }

    /**
     * Lists the pull requests that may start now, in the order in which they should.
     * @param candidates The pull requests a poll takes.
     * @returns Those that do not run, did not end just now and did not throw at the same head commit. The
     * ones this poll has not reviewed come first, then the one whose review ended longest ago.
     */
    selectStartable<Candidate extends PooledPullRequest>(candidates: readonly Candidate[]): Candidate[] {
        const latestEndMilliseconds = this.#clock.now().getTime() - ROUND_INTERVAL_MILLISECONDS;
        const endMillisecondsOf = ({ name }: Candidate) => this.#endedAtMilliseconds.get(name) ?? 0;
        return candidates
            .filter(({ headCommitId, name }) => !this.#runningNames.has(name) && this.#failedHeads.get(name) !== headCommitId)
            .filter((candidate) => endMillisecondsOf(candidate) <= latestEndMilliseconds)
            .toSorted((first, second) => endMillisecondsOf(first) - endMillisecondsOf(second));
    }

    /**
     * Starts a review without waiting for its end. A review that throws is logged and sets hasFailed.
     * @param pullRequest The pull request.
     * @param review The review.
     * @returns Once the review has started, or has ended without a start: none was needed, the pull
     * request or its check could not be read, its lock was taken, it is closed, or the review threw. Never rejects.
     */
    start(pullRequest: PooledPullRequest, review: PooledReview): Promise<void> {
        const startSignal = Promise.withResolvers<void>();
        void this.#run(pullRequest, review, startSignal.resolve).then(startSignal.resolve);
        return startSignal.promise;
    }

    async #run({ headCommitId, name }: PooledPullRequest, review: PooledReview, reportStart: () => void): Promise<void> {
        let hasStarted = false;
        this.#failedHeads.delete(name);
        this.#runningNames.add(name);
        try {
            await review(() => {
                hasStarted = true;
                reportStart();
            });
        } catch (error) {
            this.#failedHeads.set(name, headCommitId);
            this.recordException(`${name}: the review`, error);
        }
        this.#runningNames.delete(name);
        if (hasStarted) {
            this.#endedAtMilliseconds.set(name, this.#clock.now().getTime());
            this.#nextEnd.resolve();
            this.#nextEnd = Promise.withResolvers();
        }
    }
}
