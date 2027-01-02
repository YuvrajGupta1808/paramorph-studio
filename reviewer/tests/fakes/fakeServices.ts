import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import type { ChangeSet } from "../../models/changeSet.ts";
import type { ReviewFindings } from "../../models/finding.ts";
import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { ReviewModel } from "../../models/reviewModels.ts";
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

/** A Claude that answers from a script and records every prompt and model. */
export class FakeClaude implements ClaudeReviewer {
    answer: Result<ClaudeReview>;
    models: ReviewModel[] = [];
    /** Called once, while the first review runs, so a test can change something in the middle of it. */
    onFirstReview: () => Promise<unknown> = async () => undefined;
    prompts: string[] = [];

    constructor(findings: ReviewFindings = { findings: [], notJudged: [] }) {
        this.answer = succeed({ findings, usage: aUsage() });
    }

    async review(prompt: string, _parentDirectory: string, _changedPaths: ReadonlySet<string>, model: ReviewModel): Promise<Result<ClaudeReview>> {
        this.models.push(model);
        this.prompts.push(prompt);
        if (this.prompts.length === 1) {
            await this.onFirstReview();
        }
        // The real one names in its usage the model it ran on.
        return this.answer.isOk ? succeed({ ...this.answer.value, usage: { ...this.answer.value.usage, model } }) : this.answer;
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

    async clearFailures(failureKey: string): Promise<Result<void>> {
        this.attempts.delete(failureKey);
        return succeed(undefined);
    }

    async readFailureCount(failureKey: string): Promise<Result<number>> {
        return succeed(this.attempts.get(failureKey) ?? 0);
    }

    async recordFailure(failureKey: string): Promise<Result<number>> {
        const count = (this.attempts.get(failureKey) ?? 0) + 1;
        this.attempts.set(failureKey, count);
        return succeed(count);
    }
}

/** A wait that only lets other work run first. For a lock that stays taken while the test waits. */
export const letOthersRun: Sleep = () => setImmediate();

/**
 * Makes a wait without a timer that ends once nobody holds a lock. The number of tries to take a lock is limited, and its
 * holder writes to a real disk, so a wait that ended sooner could use up all of them during one slow write.
 * @param lockFile Where the lock lives.
 * @returns The wait. It never ends while the lock stays taken.
 */
export function waitUntilFree(lockFile: string): Sleep {
    return async () => {
        while (existsSync(lockFile)) {
            await setImmediate();
        }
    };
}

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

/**
 * Opens a store on a real file with a real lock.
 * @param stateFile Where the state lives.
 * @param lockFile Where its lock lives.
 * @param sleep Waits between two tries to take the lock.
 * @returns The store.
 */
export function aStateStore(stateFile: string, lockFile: string, sleep: Sleep = waitUntilFree(lockFile)): StateStore {
    return new StateStore(stateFile, fixedClock, () => waitForFileLock(() => takeFileLock(lockFile), sleep));
}

// More waits than any poll in a test needs.
const WAIT_LIMIT = 100;

// Without the limit, a poll without an end would hang its test. The time limit of `npm test` cannot stop such a
// poll: with these fakes it never lets a timer run. The wait throws at once instead of rejecting, because the poll
// takes whatever ends first and would never see a late rejection.
function limitWaits(sleep: PollServices["sleep"]): PollServices["sleep"] {
    let waitCount = 0;
    return (milliseconds, signal) => {
        waitCount += 1;
        if (waitCount > WAIT_LIMIT) {
            throw new Error("the poll does not end");
        }
        return sleep(milliseconds, signal);
    };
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

/** A wait for a poll whose reviews all end by themselves, so that no round has to start by time. */
export const waitForever = () => new Promise(() => undefined);

/**
 * Wires a poll over the world's repo.
 * @param world The fakes that the poll and its reviews use.
 * @param state What the poll reads as its state. A wait for Claude in the world's ledger comes first.
 * @param overrides What a test sets differently.
 * @returns The poll's services. A poll that waits too often for its next round throws.
 */
export function aPollServices(world: FakeReviewWorld, state: ReviewerState, overrides: Partial<PollServices> = {}): PollServices {
    return {
        clock: world.services.clock,
        createGateway: () => world.gateway,
        createPullRequestLocker: () => takeAnyLock,
        createReviewServices: () => world.services,
        loadState: async () => succeed({ ...state, limitedUntil: world.ledger.limitedUntil?.toISOString() ?? state.limitedUntil }),
        logger: world.logger,
        recordRound: async () => succeed(undefined),
        repositories: [world.gateway.repository],
        ...overrides,
        sleep: limitWaits(overrides.sleep ?? waitForever),
    };
}
