import assert from "node:assert/strict";
import { test } from "node:test";
import { buildClaudeArguments, ClaudeCodeReviewer, pickClaudeEnvironment } from "../../../../services/claude/claudeCodeReviewer.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";
import { aFinding, aProcessOutcome } from "../../../fakes/builders.ts";

const CAPACITY_WORDING = "API Error: Repeated 529 Overloaded errors. The API is at capacity — this is usually temporary.";
const CHANGED = new Set(["src/volume.ts"]);
const MODEL_USAGE = { "claude-opus-5-6": { cacheCreationInputTokens: 10, cacheReadInputTokens: 20, inputTokens: 5, outputTokens: 7 } };

function successOutput(structuredOutput: unknown, modelUsage: unknown = MODEL_USAGE): string {
    return JSON.stringify({
        duration_ms: 1500,
        is_error: false,
        modelUsage,
        num_turns: 3,
        structured_output: structuredOutput,
        subtype: "success",
        total_cost_usd: 0.25,
        type: "result",
    });
}

/** @returns The review of a Claude Code run that ended this way. */
function reviewRun(outcome: Partial<ProcessOutcome>) {
    const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess: async () => aProcessOutcome(outcome), timeoutMilliseconds: 1 });
    return reviewer.review("", "/", CHANGED, "max");
}

test("Claude Code gets these flags and no other, so none can load a skill, hook, plugin or setting of the repo", () => {
    const flags = buildClaudeArguments("max").filter((argument) => argument.startsWith("-"));

    assert.deepEqual(flags.toSorted(), [
        "--effort",
        "--json-schema",
        "--max-turns",
        "--model",
        "--no-session-persistence",
        "--output-format",
        "--permission-mode",
        "--restricted",
        "--safe-mode",
        "--strict-mcp-config",
        "--tools",
        "-p",
    ]);
});

test("Claude Code runs read-only, with the limits of a review", () => {
    const commandArguments = buildClaudeArguments("max");
    const valueOf = (flag: string) => commandArguments[commandArguments.indexOf(flag) + 1];
    assert.deepEqual(
        ["--tools", "--permission-mode", "--output-format", "--model", "--effort", "--max-turns"].map(valueOf),
        ["Read,Grep,Glob", "dontAsk", "json", "claude-opus-5-6", "max", "60"],
    );
});

test("Claude Code runs at the effort that the review asks for", async () => {
    const efforts = ["max", "xhigh"] as const;
    const passedEfforts: (string | undefined)[] = [];
    const runProcess = async ({ arguments: commandArguments }: ProcessRequest) => {
        passedEfforts.push(commandArguments[commandArguments.indexOf("--effort") + 1]);
        return aProcessOutcome();
    };
    const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess, timeoutMilliseconds: 1 });

    for (const effort of efforts) {
        await reviewer.review("", "/", CHANGED, effort);
    }

    assert.deepEqual(passedEfforts, efforts);
});

test("the message of a timeout names the effort", async () => {
    const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess: async () => aProcessOutcome({ isTimedOut: true }), timeoutMilliseconds: 1 });

    const review = await reviewer.review("", "/", CHANGED, "xhigh");

    assert.equal(!review.isOk && review.error.message, "Claude Code ran past its time limit at xhigh effort");
});

test("no GitHub token or API key reaches Claude Code", () => {
    const environment = pickClaudeEnvironment({ ANTHROPIC_API_KEY: "test-key-not-real", GH_TOKEN: "test-token-not-real", GITHUB_TOKEN: "x", HOME: "/Users/ada", PATH: "/usr/bin" });

    assert.deepEqual(environment, { HOME: "/Users/ada", PATH: "/usr/bin" });
});

test("the prompt goes on standard input and Claude runs in the job's parent folder", async () => {
    const requests: ProcessRequest[] = [];
    const reviewer = new ClaudeCodeReviewer({
        claudePath: "/usr/local/bin/claude",
        parentEnvironment: {},
        runProcess: async (request) => {
            requests.push(request);
            return aProcessOutcome({ standardOutput: successOutput({ findings: [], notJudged: [] }) });
        },
        timeoutMilliseconds: 1000,
    });

    const review = await reviewer.review("the prompt", "/job-parent", CHANGED, "max");

    assert.equal(review.isOk, true);
    assert.equal(requests[0]?.input, "the prompt");
    assert.equal(requests[0]?.workingDirectory, "/job-parent");
    assert.ok(!requests[0]?.arguments.includes("the prompt"));
});

test("usage adds up every model's tokens", async () => {
    const review = await reviewRun({ standardOutput: successOutput({ findings: [], notJudged: [] }) });

    assert.deepEqual(review.isOk && review.value.usage, { costUsd: 0.25, durationMilliseconds: 1500, effort: "max", inputTokens: 35, outputTokens: 7, turnCount: 3 });
});

test("a list of token counts in place of an object counts no tokens", async () => {
    const review = await reviewRun({ standardOutput: successOutput({ findings: [], notJudged: [] }, Object.values(MODEL_USAGE)) });

    assert.deepEqual(review.isOk && [review.value.usage.inputTokens, review.value.usage.outputTokens], [0, 0]);
});

test("a timeout, a plan limit and a failed run are failures, never findings", async () => {
    const outcomes = [
        aProcessOutcome({ isTimedOut: true }),
        aProcessOutcome({ standardOutput: JSON.stringify({ is_error: true, result: "Claude AI usage limit reached", subtype: "success", type: "result" }) }),
        aProcessOutcome({ standardOutput: JSON.stringify({ is_error: false, result: "", subtype: "error_max_turns", type: "result" }) }),
        aProcessOutcome({ standardOutput: "not json" }),
    ];
    const categories: string[] = [];

    for (const outcome of outcomes) {
        const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess: async () => outcome, timeoutMilliseconds: 1 });
        const review = await reviewer.review("", "/", CHANGED, "max");
        categories.push(review.isOk ? "ok" : review.error.category);
    }

    assert.deepEqual(categories, ["timeout", "plan-limit", "unavailable", "invalid-output"]);
});

test("an answer that names a file outside the change is rejected", async () => {
    const answer = { findings: [aFinding({ file: "/etc/hosts" })], notJudged: [] };

    const review = await reviewRun({ standardOutput: successOutput(answer) });

    assert.equal(review.isOk, false);
});

test("a run that printed an answer and then crashed or was killed never counts", async () => {
    const answer = successOutput({ findings: [], notJudged: [] });
    const categories: string[] = [];

    for (const exitCode of [1, 137, null]) {
        const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess: async () => aProcessOutcome({ exitCode, standardOutput: answer }), timeoutMilliseconds: 1 });
        const review = await reviewer.review("", "/", CHANGED, "max");
        categories.push(review.isOk ? "ok" : review.error.category);
    }

    assert.deepEqual(categories, ["unavailable", "unavailable", "unavailable"]);
});

test("each of Claude Code's limit messages pauses the review instead of failing it", async () => {
    const messages = [
        "You've hit your session limit · resets 3pm",
        "You’ve hit your weekly limit",
        "You've reached your Opus limit",
        "Claude AI usage limit reached|1767000000",
        "You've hit your org's monthly spend limit",
        "You’ve hit your channel’s monthly spend limit",
        "You've hit your team's shared budget",
    ];
    const categories: string[] = [];

    for (const message of messages) {
        const output = JSON.stringify({ is_error: true, result: message, subtype: "success", type: "result" });
        const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess: async () => aProcessOutcome({ exitCode: 1, standardOutput: output }), timeoutMilliseconds: 1 });
        const review = await reviewer.review("", "/", CHANGED, "max");
        categories.push(review.isOk ? "ok" : review.error.category);
    }

    assert.deepEqual(categories, messages.map(() => "plan-limit"));
});

/** @returns How a failed Claude Code run is classed, and its message. */
async function classifyFailure(result: string, apiStatus: number | null, standardError = "", subtype = "success") {
    const standardOutput = JSON.stringify({ api_error_status: apiStatus, is_error: true, result, subtype, type: "result" });
    const review = await reviewRun({ exitCode: 1, standardError, standardOutput });
    return review.isOk ? { category: "ok", message: "" } : review.error;
}

const SHORT_LIMIT = "API Error: Server is temporarily limiting requests (not your usage limit)";

// Texts as Claude Code prints them. Source: https://code.claude.com/docs/en/errors
for (const [name, result, apiStatus, category] of [
    ["a plan limit with status 429", "You've hit your session limit · resets 3pm (America/New_York)", 429, "plan-limit"],
    ["a rejected request", "API Error: Request rejected (429) · Number of request tokens has exceeded your rate limit", 429, "overloaded"],
    ["a server error", "API Error: 500 Internal server error. This is a server-side issue, usually temporary.", 500, "unavailable"],
    ["a short limit with the server's text", `${SHORT_LIMIT} · This request would exceed the rate limit for your organization`, 429, "overloaded"],
    ["a short limit", SHORT_LIMIT, 429, "overloaded"],
    ["status 529", CAPACITY_WORDING, 529, "overloaded"],
    ["usage credits for a long context", "API Error: Usage credits required for 1M context · turn on usage credits, or use --model to switch to standard context", 429, "unavailable"],
] as const) {
    test(`${name} is classed as ${category}`, async () => {
        const error = await classifyFailure(result, apiStatus);

        assert.equal(error.category, category);
    });
}

test("a failed run names its API status", async () => {
    const error = await classifyFailure("API Error: 500 Internal server error.", 500);

    assert.equal(error.message, "Claude Code ended with API status 500");
});

for (const [situation, status] of [["no API status", {}], ["an API status of null", { api_error_status: null }]] as const) {
    test(`a failed run with ${situation} names its subtype`, async () => {
        const review = await reviewRun({ standardOutput: JSON.stringify({ ...status, is_error: true, result: "", subtype: "error_max_turns", type: "result" }) });

        assert.equal(review.isOk || review.error.message, "Claude Code ended with error_max_turns");
    });
}

for (const [situation, ending] of [
    ['the ending "success"', { subtype: "success" }],
    ["no ending", {}],
    ["an ending of null", { subtype: null }],
    ["an ending that is no text", { subtype: { name: "error" } }],
] as const) {
    test(`a failed run with ${situation} and no API status says that it has none`, async () => {
        const review = await reviewRun({ standardOutput: JSON.stringify({ ...ending, is_error: true, result: "", type: "result" }) });

        assert.equal(review.isOk || review.error.message, "Claude Code ended with an error but no API status");
    });
}

for (const [situation, outcome] of [
    ["printed nothing", { standardOutput: "" }],
    ["printed JSON that the size limit cut", { isOutputTruncated: true, standardOutput: successOutput({ findings: [], notJudged: [] }).slice(0, -1) }],
    ["printed only null", { standardOutput: "null" }],
    ["printed JSON that is no result", { standardOutput: '{"type":"assistant"}' }],
] as const) {
    test(`a run that ${situation} says that its result could not be read`, async () => {
        const review = await reviewRun(outcome);

        assert.deepEqual(review, { error: { category: "invalid-output", message: "Claude Code printed no result that can be read" }, isOk: false });
    });
}

for (const [ending, exitCode, message] of [
    ["exited with a failure", 1, "Claude Code printed no result that can be read; the process exited with 1"],
    ["was ended by a signal", null, "Claude Code printed no result that can be read; a signal ended the process"],
] as const) {
    test(`a run that ${ending} before it printed anything says so`, async () => {
        const review = await reviewRun({ exitCode, standardOutput: "" });

        assert.deepEqual(review, { error: { category: "invalid-output", message }, isOk: false });
    });
}

test("a failed run that names no cause says how its process ended", async () => {
    const error = await classifyFailure("API Error: Connection error.", null);

    assert.equal(error.message, "Claude Code ended with an error but no API status; the process exited with 1");
});

test("a run that printed an answer and then failed names its exit code", async () => {
    const review = await reviewRun({ exitCode: 137, standardOutput: successOutput({ findings: [], notJudged: [] }) });

    assert.equal(review.isOk || review.error.message, "Claude Code printed an answer; the process exited with 137");
});

test("a run that printed an answer and was then ended by a signal says so", async () => {
    const review = await reviewRun({ exitCode: null, standardOutput: successOutput({ findings: [], notJudged: [] }) });

    assert.equal(review.isOk || review.error.message, "Claude Code printed an answer; a signal ended the process");
});

test("a result that is a list and no text is classed as unavailable", async () => {
    const review = await reviewRun({ standardOutput: JSON.stringify({ is_error: true, result: ["Claude AI usage limit reached"], subtype: "success", type: "result" }) });

    assert.equal(review.isOk || review.error.category, "unavailable");
});

for (const [name, text, category, message] of [
    ["a plan limit", "Claude AI usage limit reached", "plan-limit", "Claude Code reported a usage limit"],
    // Its text matches the pattern for plan limits too.
    ["a short limit", SHORT_LIMIT, "overloaded", "Claude Code reported an overload or a short limit on requests"],
] as const) {
    test(`${name} on standard error is classed as ${category}`, async () => {
        const error = await classifyFailure("", null, text);

        assert.equal(error.category, category);
    });

    test(`the message of ${name} on standard error names it`, async () => {
        const error = await classifyFailure("", null, text);

        assert.equal(error.message, message);
    });

    for (const apiStatus of [null, 429]) {
        test(`the message of ${name} in the answer names it (API status: ${apiStatus})`, async () => {
            const error = await classifyFailure(text, apiStatus);

            assert.equal(error.message, message);
        });
    }

    test(`${name} on standard error is classed as ${category} when Claude Code printed no answer`, async () => {
        const review = await reviewRun({ exitCode: 1, standardError: text, standardOutput: "" });

        assert.equal(review.isOk || review.error.category, category);
    });
}

for (const [place, result, standardError] of [["on standard error", "", CAPACITY_WORDING], ["in the answer", CAPACITY_WORDING, ""]] as const) {
    test(`the wording of status 529 ${place} is classed as overloaded without the status itself`, async () => {
        const error = await classifyFailure(result, null, standardError);

        assert.equal(error.category, "overloaded");
    });
}

test("a plan limit in the answer wins over a short limit on standard error", async () => {
    const error = await classifyFailure("You've hit your session limit · resets 3pm (America/New_York)", 429, SHORT_LIMIT);

    assert.equal(error.category, "plan-limit");
});

for (const [status, category] of [[401, "unavailable"], [429, "overloaded"], [500, "unavailable"]] as const) {
    test(`status ${status} without a known text and a short limit on standard error is classed as ${category}`, async () => {
        const error = await classifyFailure("API Error", status, SHORT_LIMIT);

        assert.equal(error.category, category);
    });
}

for (const subtype of ["error_max_structured_output_retries", "error_max_turns"]) {
    test(`a run that ended with ${subtype} is no overload, whatever standard error says`, async () => {
        const error = await classifyFailure("", null, SHORT_LIMIT, subtype);

        assert.equal(error.category, "unavailable");
    });
}

test("a run that an error interrupted is an overload when standard error says so", async () => {
    const error = await classifyFailure("", null, SHORT_LIMIT, "error_during_execution");

    assert.equal(error.category, "overloaded");
});

test("an overload in the answer wins over a plan limit on standard error", async () => {
    const error = await classifyFailure("API Error: Overloaded", 529, "rate limit");

    assert.equal(error.category, "overloaded");
});

/** @returns How a run is classed that failed with these errors in its answer. */
async function classifyErrors(errors: unknown, standardError = "", subtype = "error_during_execution") {
    const standardOutput = JSON.stringify({ errors, is_error: true, subtype, type: "result" });
    const review = await reviewRun({ exitCode: 1, standardError, standardOutput });
    return review.isOk ? "ok" : review.error.category;
}

for (const [name, text, category] of [
    ["a plan limit", "You've hit your session limit · resets 3pm (America/New_York)", "plan-limit"],
    ["an overload", CAPACITY_WORDING, "overloaded"],
    // The API's own text. Source: https://platform.claude.com/docs/en/api/errors
    ["an overload with only its API name", '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', "overloaded"],
    ["high load on one model", "Opus is experiencing high load, please use /model to switch to Sonnet", "overloaded"],
] as const) {
    test(`${name} in the answer's list of errors is classed as ${category}`, async () => {
        const errorCategory = await classifyErrors(["The run was interrupted", text]);

        assert.equal(errorCategory, category);
    });
}

test("a plan limit in the answer's list of errors wins over a short limit on standard error", async () => {
    const errorCategory = await classifyErrors(["You've hit your weekly limit"], SHORT_LIMIT);

    assert.equal(errorCategory, "plan-limit");
});

for (const [situation, ending] of [["no ending", {}], ["an ending of null", { subtype: null }]] as const) {
    test(`a short limit on standard error counts when the answer has ${situation}`, async () => {
        const review = await reviewRun({ exitCode: 1, standardError: SHORT_LIMIT, standardOutput: JSON.stringify({ ...ending, is_error: true, type: "result" }) });

        assert.equal(review.isOk || review.error.category, "overloaded");
    });
}

test("a short limit on standard error counts when the answer's list of errors is empty", async () => {
    const errorCategory = await classifyErrors([], SHORT_LIMIT);

    assert.equal(errorCategory, "overloaded");
});

test("a run that ended with error_max_turns is no overload, whatever its list of errors says", async () => {
    const errorCategory = await classifyErrors([CAPACITY_WORDING], "", "error_max_turns");

    assert.equal(errorCategory, "unavailable");
});

for (const [name, errors] of [
    ["a list of errors that holds no text", [null, 529, [CAPACITY_WORDING]]],
    ["a limit that only two errors read together would name", ["You've reached your last file", "The time limit passed"]],
    ["errors that are no list", { message: CAPACITY_WORDING }],
] as const) {
    test(`${name} is classed as unavailable`, async () => {
        const errorCategory = await classifyErrors(errors);

        assert.equal(errorCategory, "unavailable");
    });
}
