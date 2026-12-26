import { setImmediate, setTimeout as sleepFor } from "node:timers/promises";
import type { ChangeSet } from "../../models/changeSet.ts";
import type { ReviewFindings } from "../../models/finding.ts";
import type { ClaudeReview, ClaudeReviewer } from "../../services/claude/claudeCodeReviewer.ts";
import type { PollServices } from "../../services/review/pollRepositories.ts";
import type { ReviewLedger } from "../../services/review/reviewLedger.ts";
import type { PullRequestLocker, ReviewServices } from "../../services/review/reviewPullRequest.ts";
import { StateStore } from "../../services/state/stateStore.ts";
import type { JobWorkspace, WorkspaceOpener, WorkspaceRequest } from "../../services/workspace/jobWorkspace.ts";
import type { Clock } from "../../utils/clock.ts";
import { acquireFileLock, type FileLocker, type ReleaseLock, type Sleep, waitForFileLock } from "../../utils/fileLock.ts";
import type { Logger } from "../../utils/logger.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { Terminal } from "../../utils/terminal.ts";
import { aChangeSet, aUsage } from "./builders.ts";
import { FakeGateway } from "./fakeGateway.ts";

/** A Claude that answers from a script and records every prompt. */
export class FakeClaude implements ClaudeReviewer {
    answer: Result<ClaudeReview>;
    /** Called once, while the first review runs, so a test can change something in the middle of it. */
    onFirstReview: () => Promise<unknown> = async () => undefined;
    prompts: string[] = [];

    constructor(findings: ReviewFindings = { findings: [], notJudged: [] }) {
        this.answer = succeed({ findings, usage: aUsage() });
    }

    async review(prompt: string): Promise<Result<ClaudeReview>> {
        this.prompts.push(prompt);
        if (this.prompts.length === 1) {
            await this.onFirstReview();
        }
        return this.answer;
    }
}

/** A job folder opener that hands out an in-memory change. */
export class FakeWorkspaces {
    changeSet: ChangeSet = aChangeSet();
    /** Files by "commit:path". */
    files = new Map<string, string>();
    openCount = 0;
    removedCount = 0;
    requests: WorkspaceRequest[] = [];

    readonly open: WorkspaceOpener = async (request) => {
        this.openCount += 1;
        this.requests.push(request);
        const workspace: JobWorkspace = {
            changeSet: this.changeSet,
            parentDirectory: "/job-parent",
            readFile: async (commitId, path) => succeed(this.files.get(`${commitId}:${path}`) ?? null),
            remove: async () => {
                this.removedCount += 1;
            },
        };
        return succeed(workspace);
    };
}

/** A ledger kept in memory. */
export class FakeLedger implements ReviewLedger {
    attempts = new Map<string, number>();
    limitedUntil: Date | null = null;

    async backOffUntil(until: Date): Promise<Result<void>> {
        const isLater = this.limitedUntil === null || until > this.limitedUntil;
        this.limitedUntil = isLater ? until : this.limitedUntil;
        return succeed(undefined);
    }

    async clearAttempts(failureKey: string): Promise<Result<void>> {
        this.attempts.delete(failureKey);
        return succeed(undefined);
    }

    async readAttemptCount(failureKey: string): Promise<Result<number>> {
        return succeed(this.attempts.get(failureKey) ?? 0);
    }

    async recordAttempt(failureKey: string): Promise<Result<number>> {
        const count = (this.attempts.get(failureKey) ?? 0) + 1;
        this.attempts.set(failureKey, count);
        return succeed(count);
    }
}

/** A wait that uses no time: it only lets other work run first. */
const letOthersRun = () => setImmediate();

/** A clock stopped at one moment. */
export const fixedClock: Clock = { now: () => new Date("2026-12-25T12:00:00Z") };

// Long before any file a test writes, so only a test that sets a file's time has an older one.
const LAST_START_MILLISECONDS = Date.parse("2020-01-01T11:00:00Z");

/** @returns What takes a real lock file on a machine that last started at 11:00 on 2020-01-01. */
export function createFileLocker(logger: Logger): FileLocker {
    return (lockFile) => acquireFileLock(lockFile, LAST_START_MILLISECONDS, logger);
}

/** Takes a real lock file, for a test that reads no log. */
export const takeFileLock: FileLocker = (lockFile) => createFileLocker(new RecordingLogger())(lockFile);

/** @returns A store on a real file with a real lock. */
export function aStateStore(stateFile: string, lockFile: string, sleep: Sleep = letOthersRun): StateStore {
    return new StateStore(stateFile, fixedClock, () => waitForFileLock(() => takeFileLock(lockFile), sleep));
}

// Far longer than any poll in a test runs, so it never decides a test that passes.
const POLL_TIME_LIMIT_MILLISECONDS = 2_000;

// More reads than any poll in a test needs.
const STATE_READ_LIMIT = 100;

/**
 * Limits how often a poll reads the state, so a poll without an end fails its test and does not hang it.
 * @param loadState Reads the state.
 * @returns The same reader, which throws after too many reads.
 */
export function limitStateReads(loadState: PollServices["loadState"]): PollServices["loadState"] {
    let readCount = 0;
    return async () => {
        readCount += 1;
        if (readCount > STATE_READ_LIMIT) {
            throw new Error("the poll does not end");
        }
        return loadState();
    };
}

/**
 * Limits how long a test waits for a poll, so a poll that waits forever fails its test and does not hang it.
 * @param polling The running poll.
 * @returns What the poll returns. It throws when the time is over.
 */
export function limitWait<Report>(polling: Promise<Report>): Promise<Report> {
    const timer = new AbortController();
    const timeLimit = sleepFor(POLL_TIME_LIMIT_MILLISECONDS, undefined, { signal: timer.signal }).then(() => {
        throw new Error("the poll does not end");
    });
    return Promise.race([polling, timeLimit]).finally(() => timer.abort());
}

/** A lock that is always free. */
export const takeAnyLock = async (): Promise<Result<ReleaseLock>> => succeed(async () => undefined);

/** @returns A pull request lock that is always free, and a list of each take and release. */
export function aRecordingLock() {
    const events: string[] = [];
    const lockPullRequest: PullRequestLocker = async (pullRequestNumber) => {
        events.push(`take ${pullRequestNumber}`);
        return succeed(async () => void events.push(`release ${pullRequestNumber}`));
    };
    return { events, lockPullRequest };
}

/** @returns Locks kept in memory. A second take of the same one fails until the first is released. */
export function createLocks() {
    const held = new Set<number>();
    return async (pullRequestNumber: number): Promise<Result<ReleaseLock>> => {
        if (held.has(pullRequestNumber)) {
            return fail("held", "another run has the lock");
        }
        held.add(pullRequestNumber);
        return succeed(async () => void held.delete(pullRequestNumber));
    };
}

/** A logger that keeps its lines. */
export class RecordingLogger implements Logger {
    lines: string[] = [];

    error(message: string): void {
        this.lines.push(`error ${message}`);
    }

    info(message: string): void {
        this.lines.push(`info ${message}`);
    }
}

/** A terminal that answers from a script. */
export class ScriptedTerminal implements Terminal {
    answers: string[];
    isTerminalInteractive: boolean;
    printed: string[] = [];
    questions: string[] = [];

    constructor(isTerminalInteractive: boolean, answers: string[] = []) {
        this.isTerminalInteractive = isTerminalInteractive;
        this.answers = answers;
    }

    async ask(question: string): Promise<string> {
        this.questions.push(question);
        return this.answers.shift() ?? "";
    }

    isInteractive(): boolean {
        return this.isTerminalInteractive;
    }

    print(text: string): void {
        this.printed.push(text);
    }
}

/** Every fake a review uses, wired together. */
export interface FakeReviewWorld {
    claude: FakeClaude;
    gateway: FakeGateway;
    ledger: FakeLedger;
    logger: RecordingLogger;
    services: ReviewServices;
    workspaces: FakeWorkspaces;
}

/** @returns A world with a fresh fake of each part. */
export function aReviewWorld(gateway: FakeGateway = new FakeGateway()): FakeReviewWorld {
    const claude = new FakeClaude();
    const ledger = new FakeLedger();
    const logger = new RecordingLogger();
    const workspaces = new FakeWorkspaces();
    const services: ReviewServices = {
        claude,
        clock: fixedClock,
        createFence: () => "FENCE0123",
        gateway,
        ledger,
        logger,
        openWorkspace: workspaces.open,
    };
    return { claude, gateway, ledger, logger, services, workspaces };
}
