import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { ReviewFindings } from "../../models/finding.ts";
import type { ProcessRunner } from "../../utils/runProcess.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../utils/result.ts";
import { FINDINGS_JSON_SCHEMA, validateFindings } from "./findingsSchema.ts";

/** One finished Claude review. */
export interface ClaudeReview {
    findings: ReviewFindings;
    usage: ClaudeUsage;
}

/** Runs Claude on a prompt in a job's parent folder. Tests pass a fake. */
export interface ClaudeReviewer {
    review(prompt: string, parentDirectory: string, changedPaths: ReadonlySet<string>): Promise<Result<ClaudeReview>>;
}

/** How Claude Code is run. */
export interface ClaudeCodeOptions {
    claudePath: string;
    /** The reviewer's own environment. Only a fixed list of names is passed on. */
    parentEnvironment: Readonly<Record<string, string | undefined>>;
    runProcess: ProcessRunner;
    timeoutMilliseconds: number;
}

/**
 * How long one Claude session may take. Dry runs at max effort took up to 21 seconds a turn. The
 * 60-turn limit at that pace is 21 minutes, so the timeout stops a run only after the turn limit
 * would have. The longest review of a real pull request took 801 seconds, measured under the old
 * limit of 15 minutes.
 */
export const CLAUDE_TIMEOUT_MILLISECONDS = 25 * 60 * 1000;
const EFFORT = "max";
const MODEL = "claude-opus-5-6";
const OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024;
// Claude Code's messages when Claude is at capacity or limits requests for a moment. Status 429 alone decides
// nothing: plan limits carry it too. Source: https://code.claude.com/docs/en/errors
const OVERLOAD_PATTERN = /temporarily limiting requests|request rejected \(429\)|529 overloaded/i;
// The API's status when it is at capacity. Source: https://code.claude.com/docs/en/errors
const OVERLOAD_STATUS = 529;
// A review reads the diff, then opens files to check context. 60 turns covers a large change
// and still stops a run that loops.
const TURN_LIMIT = 60;
// How Claude Code names a run that used all its turns.
const TURN_LIMIT_SUBTYPE = "error_max_turns";
// Only what Claude Code needs to find the user's login in the Keychain and run. No GitHub
// token, no API key and nothing else from the reviewer's environment is passed on.
const PASSED_ENVIRONMENT_NAMES: readonly string[] = ["HOME", "LANG", "LOGNAME", "PATH", "TMPDIR", "USER"];
// Claude Code's limit messages, such as "You've hit your session limit" and "You've hit your org's monthly spend limit".
// Source: https://code.claude.com/docs/en/errors#usage-limits
const PLAN_LIMIT_PATTERN = /usage limit|limit reached|(?:hit|reached) your .*(?:limit|budget)|rate limit|out of (?:extra )?usage/i;

/**
 * The arguments Claude Code runs with: read-only tools, no settings, MCP servers, hooks or
 * customisations, no saved session, and a structured answer.
 * @returns The arguments, prompt excluded: the prompt goes on standard input.
 */
export function claudeArguments(): string[] {
    return [
        "-p",
        "--restricted",
        "--safe-mode",
        "--strict-mcp-config",
        "--tools",
        "Read,Grep,Glob",
        "--permission-mode",
        "dontAsk",
        "--no-session-persistence",
        "--output-format",
        "json",
        "--json-schema",
        JSON.stringify(FINDINGS_JSON_SCHEMA),
        "--model",
        MODEL,
        "--effort",
        EFFORT,
        "--max-turns",
        String(TURN_LIMIT),
    ];
}

/**
 * Picks the environment Claude Code runs with.
 * @param parentEnvironment The reviewer's own environment.
 * @returns Only the names Claude Code needs, so no token or key reaches it.
 */
export function claudeEnvironment(parentEnvironment: Readonly<Record<string, string | undefined>>): Record<string, string> {
    const environment: Record<string, string> = {};
    for (const name of PASSED_ENVIRONMENT_NAMES) {
        const value = parentEnvironment[name];
        if (value !== undefined) {
            environment[name] = value;
        }
    }
    return environment;
}

function sumModelUsage(modelUsage: unknown): { inputTokens: number; outputTokens: number } {
    const totals = { inputTokens: 0, outputTokens: 0 };
    if (typeof modelUsage !== "object" || modelUsage === null) {
        return totals;
    }
    for (const usage of Object.values(modelUsage as Record<string, Record<string, unknown>>)) {
        const count = (name: string) => (typeof usage[name] === "number" ? (usage[name] as number) : 0);
        totals.inputTokens += count("inputTokens") + count("cacheReadInputTokens") + count("cacheCreationInputTokens");
        totals.outputTokens += count("outputTokens");
    }
    return totals;
}

function readUsage(result: Record<string, unknown>): ClaudeUsage {
    const number = (value: unknown) => (typeof value === "number" ? value : 0);
    return {
        costUsd: number(result.total_cost_usd),
        durationMilliseconds: number(result.duration_ms),
        turnCount: number(result.num_turns),
        ...sumModelUsage(result.modelUsage),
    };
}

// An overload comes first: its text says "not your usage limit", which the plan limit's pattern matches.
function categoryOf(text: string, apiStatus: unknown): ErrorCategory {
    if (apiStatus === OVERLOAD_STATUS || OVERLOAD_PATTERN.test(text)) {
        return "overloaded";
    }
    return PLAN_LIMIT_PATTERN.test(text) ? "plan-limit" : "unavailable";
}

interface ParsedOutput {
    /** True when the answer says why the run failed. Standard error may say more when it does not. */
    isCauseNamed: boolean;
    review: Result<ClaudeReview>;
}

function parseFailedRun(result: Record<string, unknown>): ParsedOutput {
    const { api_error_status: apiStatus, subtype } = result;
    const category = categoryOf(typeof result.result === "string" ? result.result : "", apiStatus);
    // An API error can carry the subtype "success", so its status says more.
    const reason = typeof apiStatus === "number" ? `API status ${apiStatus}` : String(subtype);
    return { isCauseNamed: category !== "unavailable" || subtype === TURN_LIMIT_SUBTYPE, review: fail(category, `Claude Code ended with ${reason}`) };
}

function parseOutput(standardOutput: string, changedPaths: ReadonlySet<string>): ParsedOutput {
    let result: Record<string, unknown>;
    try {
        result = JSON.parse(standardOutput) as Record<string, unknown>;
    } catch {
        return { isCauseNamed: false, review: fail("invalid-output", "Claude Code did not print JSON") };
    }
    if (result.is_error === true || result.subtype !== "success") {
        return parseFailedRun(result);
    }
    const findings = validateFindings(result.structured_output, changedPaths);
    return { isCauseNamed: false, review: findings.isOk ? succeed({ findings: findings.value, usage: readUsage(result) }) : findings };
}

/**
 * Reads Claude Code's JSON result and checks the answer.
 * @param standardOutput What Claude Code printed.
 * @param changedPaths Every path in the change.
 * @returns The findings and usage, or a failure: overloaded for API status 529 or a short limit on requests,
 * plan-limit for a usage limit, invalid-output for a bad answer, and unavailable for every other failed run.
 */
export function parseClaudeOutput(standardOutput: string, changedPaths: ReadonlySet<string>): Result<ClaudeReview> {
    return parseOutput(standardOutput, changedPaths).review;
}

/** Runs the real Claude Code CLI with the user's own login. */
export class ClaudeCodeReviewer implements ClaudeReviewer {
    #options: ClaudeCodeOptions;

    /** @param options The CLI path, the environment to pick from, the process runner and the time limit. */
    constructor(options: ClaudeCodeOptions) {
        this.#options = options;
    }

    /**
     * Runs one review.
     * @param prompt The prompt, sent on standard input.
     * @param parentDirectory The folder that holds only the job folder. Claude runs here.
     * @param changedPaths Every path in the change.
     * @returns The findings, or a timeout, overloaded, plan-limit, unavailable or invalid-output failure.
     */
    async review(prompt: string, parentDirectory: string, changedPaths: ReadonlySet<string>): Promise<Result<ClaudeReview>> {
        const outcome = await this.#options.runProcess({
            arguments: claudeArguments(),
            command: this.#options.claudePath,
            environment: claudeEnvironment(this.#options.parentEnvironment),
            input: prompt,
            outputLimitBytes: OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: this.#options.timeoutMilliseconds,
            workingDirectory: parentDirectory,
        });
        if (outcome.isTimedOut) {
            return fail("timeout", "Claude Code ran past its time limit");
        }
        if (outcome.spawnError !== null) {
            return fail("unavailable", "Claude Code could not start");
        }
        const { isCauseNamed, review } = parseOutput(outcome.standardOutput, changedPaths);
        if (outcome.exitCode === 0 || isCauseNamed) {
            return review;
        }
        const category = categoryOf(outcome.standardError, null);
        if (category !== "unavailable") {
            return fail(category, category === "overloaded" ? "Claude Code reported a short limit on requests" : "Claude Code reported a usage limit");
        }
        return review.isOk ? fail("unavailable", `Claude Code printed an answer but exited with ${String(outcome.exitCode)}`) : review;
    }
}
