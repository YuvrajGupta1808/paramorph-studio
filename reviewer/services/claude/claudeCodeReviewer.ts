import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { ReviewFindings } from "../../models/finding.ts";
import type { ReviewModel } from "../../models/reviewModels.ts";
import { isRecord } from "../../utils/isRecord.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../utils/result.ts";
import type { ProcessOutcome, ProcessRunner } from "../../utils/runProcess.ts";
import { FINDINGS_JSON_SCHEMA, validateFindings } from "./findingsSchema.ts";

/** One finished Claude review. */
export interface ClaudeReview {
    findings: ReviewFindings;
    usage: ClaudeUsage;
}

/** Runs Claude on a prompt in a job's parent folder. Tests pass a fake. */
export interface ClaudeReviewer {
    /**
     * Runs one review.
     * @param prompt What Claude is asked, with the change in it.
     * @param parentDirectory The folder Claude runs in. It holds only the job folder.
     * @param changedPaths The files the change touches. A finding about any other file fails the whole review.
     * @param model The model Claude runs on. The usage names it.
     * @returns The findings and what the run used, or a failure when Claude did not finish or its answer is not valid.
     */
    review(prompt: string, parentDirectory: string, changedPaths: ReadonlySet<string>, model: ReviewModel): Promise<Result<ClaudeReview>>;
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
 * How long one Claude session may take. The longest review so far took 1,736 seconds, on Opus at max effort.
 * Reviews now think less, at high effort, and the limit stays wide because a pull request has no size limit.
 */
export const CLAUDE_TIMEOUT_MILLISECONDS = 50 * 60 * 1000;
// How hard Claude thinks, on every model. The reviewer and the coding sessions share one usage limit, and
// more effort uses it up sooner.
const EFFORT = "high";
// An ending whose list of errors can name an overload or a plan limit.
// Source: https://code.claude.com/docs/en/agent-sdk/typescript#sdkresultmessage
const EXECUTION_ERROR_SUBTYPE = "error_during_execution";
// The causes that a text of Claude Code or a status can name, and how the log says them.
const LIMIT_MESSAGES: Partial<Record<ErrorCategory, string>> = {
    overloaded: "Claude Code reported an overload or a short limit on requests",
    "plan-limit": "Claude Code reported a usage limit",
};
const OUTPUT_LIMIT_BYTES = 16 * 1024 * 1024;
// Claude Code's messages when Claude is at capacity or limits requests for a moment, and the API's own name for the first.
// Source: https://code.claude.com/docs/en/errors and https://platform.claude.com/docs/en/api/errors
const OVERLOAD_PATTERN = /temporarily limiting requests|request rejected \(429\)|529 overloaded|overloaded_error|experiencing high load/i;
// The API's status when it is at capacity. Source: https://code.claude.com/docs/en/errors
const OVERLOAD_STATUS = 529;
// Only what Claude Code needs to find the user's login in the Keychain and run. No GitHub
// token, no API key and nothing else from the reviewer's environment is passed on.
const PASSED_ENVIRONMENT_NAMES: readonly string[] = ["HOME", "LANG", "LOGNAME", "PATH", "TMPDIR", "USER"];
// Claude Code's limit messages, such as "You've hit your session limit" and "You've hit your org's monthly spend limit".
// Source: https://code.claude.com/docs/en/errors#usage-limits
const PLAN_LIMIT_PATTERN = /usage limit|limit reached|(?:hit|reached) your .*(?:limit|budget)|rate limit|out of (?:extra )?usage/i;
// Plan limits and short limits on requests both carry this status, so it does not say which one it was.
// Source: https://code.claude.com/docs/en/errors
const REQUEST_LIMIT_STATUS = 429;
// A review reads the diff, then opens files to check context. 60 turns covers a large change
// and still stops a run that loops.
const TURN_LIMIT = 60;
// The endings that do not say by themselves why a run failed: a failed API request ends as "success" too. Every other
// one names a cause, such as error_max_turns. Source: https://code.claude.com/docs/en/agent-sdk/agent-loop#handle-the-result
const UNEXPLAINED_SUBTYPES: readonly string[] = [EXECUTION_ERROR_SUBTYPE, "success"];

/**
 * The arguments Claude Code runs with: read-only tools, no settings, MCP servers, hooks or
 * customisations, no saved session, and a structured answer.
 * @param modelId The model Claude runs on.
 * @returns The arguments, prompt excluded: the prompt goes on standard input.
 */
export function buildClaudeArguments(modelId: string): string[] {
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
        modelId,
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
export function pickClaudeEnvironment(parentEnvironment: Readonly<Record<string, string | undefined>>): Record<string, string> {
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
    if (!isRecord(modelUsage)) {
        return totals;
    }
    for (const usage of Object.values(modelUsage as Record<string, Record<string, unknown>>)) {
        const count = (name: string) => (typeof usage[name] === "number" ? (usage[name] as number) : 0);
        totals.inputTokens += count("inputTokens") + count("cacheReadInputTokens") + count("cacheCreationInputTokens");
        totals.outputTokens += count("outputTokens");
    }
    return totals;
}

function readUsage(result: Record<string, unknown>, model: ReviewModel): ClaudeUsage {
    const readNumber = (value: unknown) => (typeof value === "number" ? value : 0);
    return {
        costUsd: readNumber(result.total_cost_usd),
        durationMilliseconds: readNumber(result.duration_ms),
        model,
        turnCount: readNumber(result.num_turns),
        ...sumModelUsage(result.modelUsage),
    };
}

// An overload comes first: its text says "not your usage limit", which the plan limit's pattern matches.
function pickCategory(text: string, apiStatus: unknown): ErrorCategory {
    if (apiStatus === OVERLOAD_STATUS || OVERLOAD_PATTERN.test(text)) {
        return "overloaded";
    }
    return PLAN_LIMIT_PATTERN.test(text) ? "plan-limit" : "unavailable";
}

interface ParsedOutput {
    /** True when the answer says why the run failed. When it does not, as for a status 429 without a known text, standard error may say more. */
    isCauseNamed: boolean;
    review: Result<ClaudeReview>;
}

function namesCause({ api_error_status: apiStatus, subtype }: Record<string, unknown>, category: ErrorCategory): boolean {
    const isStatusClear = typeof apiStatus === "number" && apiStatus !== REQUEST_LIMIT_STATUS;
    const isEndingClear = typeof subtype === "string" && !UNEXPLAINED_SUBTYPES.includes(subtype);
    return category !== "unavailable" || isStatusClear || isEndingClear;
}

// Only the ending "success" carries a text in "result". The others carry a list "errors", which is read only for
// an ending that does not name its cause by itself.
function readFailureText({ errors, result, subtype }: Record<string, unknown>): string {
    if (subtype === EXECUTION_ERROR_SUBTYPE && Array.isArray(errors)) {
        return errors.filter((text) => typeof text === "string").join("\n");
    }
    return typeof result === "string" ? result : "";
}

// api_error_status is the HTTP status of the API error that ended the run, and missing or null without one.
// Source: https://code.claude.com/docs/en/agent-sdk/typescript#sdkresultmessage
function describeEnding({ api_error_status: apiStatus, subtype }: Record<string, unknown>): string {
    if (typeof apiStatus === "number") {
        return `API status ${apiStatus}`;
    }
    // A failed API request can end as "success" too, which would read as if nothing had failed.
    if (typeof subtype !== "string" || subtype === "success") {
        return "an error but no API status";
    }
    return subtype;
}

function parseFailedRun(result: Record<string, unknown>): ParsedOutput {
    const category = pickCategory(readFailureText(result), result.api_error_status);
    const message = LIMIT_MESSAGES[category] ?? `Claude Code ended with ${describeEnding(result)}`;
    return { isCauseNamed: namesCause(result, category), review: fail(category, message) };
}

// Null for output that is empty, cut or anything else than a result.
function readResult(standardOutput: string): Record<string, unknown> | null {
    try {
        const output = JSON.parse(standardOutput) as Record<string, unknown> | null;
        return output?.type === "result" ? output : null;
    } catch {
        return null;
    }
}

function parseOutput(standardOutput: string, changedPaths: ReadonlySet<string>, model: ReviewModel): ParsedOutput {
    const result = readResult(standardOutput);
    if (result === null) {
        return { isCauseNamed: false, review: fail("invalid-output", "Claude Code printed no result that can be read") };
    }
    if (result.is_error === true || result.subtype !== "success") {
        return parseFailedRun(result);
    }
    const findings = validateFindings(result.structured_output, changedPaths);
    return { isCauseNamed: false, review: findings.isOk ? succeed({ findings: findings.value, usage: readUsage(result, model) }) : findings };
}

// Standard error counts only when Claude Code exited with a failure and its answer does not say why.
function readReview({ exitCode, standardError, standardOutput }: ProcessOutcome, changedPaths: ReadonlySet<string>, model: ReviewModel): Result<ClaudeReview> {
    const { isCauseNamed, review } = parseOutput(standardOutput, changedPaths, model);
    if (exitCode === 0 || isCauseNamed) {
        return review;
    }
    const category = pickCategory(standardError, null);
    const limitMessage = LIMIT_MESSAGES[category];
    if (limitMessage !== undefined) {
        return fail(category, limitMessage);
    }
    const failure = review.isOk ? { category: "unavailable" as const, message: "Claude Code printed an answer" } : review.error;
    // A process that a signal ended has no exit code.
    const exit = exitCode === null ? "a signal ended the process" : `the process exited with ${exitCode}`;
    return fail(failure.category, `${failure.message}; ${exit}`);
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
     * @param model The model Claude runs on. The usage names it.
     * @returns The findings and usage, or a failure: timeout, overloaded when Claude is at capacity or limits
     * requests for a moment, plan-limit for a usage limit, invalid-output for a bad answer, and unavailable for every other failed run.
     */
    async review(prompt: string, parentDirectory: string, changedPaths: ReadonlySet<string>, model: ReviewModel): Promise<Result<ClaudeReview>> {
        const outcome = await this.#options.runProcess({
            arguments: buildClaudeArguments(model.id),
            command: this.#options.claudePath,
            environment: pickClaudeEnvironment(this.#options.parentEnvironment),
            input: prompt,
            outputLimitBytes: OUTPUT_LIMIT_BYTES,
            timeoutMilliseconds: this.#options.timeoutMilliseconds,
            workingDirectory: parentDirectory,
        });
        if (outcome.isTimedOut) {
            return fail("timeout", `Claude Code ran past its time limit with ${model.id}`);
        }
        if (outcome.spawnError !== null) {
            return fail("unavailable", "Claude Code could not start");
        }
        return readReview(outcome, changedPaths, model);
    }
}
