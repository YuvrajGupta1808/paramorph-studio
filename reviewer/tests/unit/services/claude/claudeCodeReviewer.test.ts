import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaudeCodeReviewer, claudeArguments, claudeEnvironment, parseClaudeOutput } from "../../../../services/claude/claudeCodeReviewer.ts";
import type { ProcessRequest } from "../../../../utils/runProcess.ts";
import { aProcessOutcome } from "../../../fakes/builders.ts";

const CHANGED = new Set(["src/volume.ts"]);

function successOutput(structuredOutput: unknown): string {
    return JSON.stringify({
        duration_ms: 1500,
        is_error: false,
        modelUsage: { "claude-opus-5-6": { cacheCreationInputTokens: 10, cacheReadInputTokens: 20, inputTokens: 5, outputTokens: 7 } },
        num_turns: 3,
        structured_output: structuredOutput,
        subtype: "success",
        total_cost_usd: 0.25,
        type: "result",
    });
}

test("Claude Code runs restricted, in safe mode, read-only, with no MCP servers and no saved session", () => {
    const commandArguments = claudeArguments();

    for (const flag of ["-p", "--restricted", "--safe-mode", "--strict-mcp-config", "--no-session-persistence"]) {
        assert.ok(commandArguments.includes(flag), flag);
    }
    const valueOf = (flag: string) => commandArguments[commandArguments.indexOf(flag) + 1];
    assert.deepEqual(
        ["--tools", "--permission-mode", "--output-format", "--model", "--effort", "--max-turns"].map(valueOf),
        ["Read,Grep,Glob", "dontAsk", "json", "claude-opus-5-6", "max", "60"],
    );
});

test("no GitHub token or API key reaches Claude Code", () => {
    const environment = claudeEnvironment({ ANTHROPIC_API_KEY: "test-key-not-real", GH_TOKEN: "test-token-not-real", GITHUB_TOKEN: "x", HOME: "/Users/ada", PATH: "/usr/bin" });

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

    const review = await reviewer.review("the prompt", "/job-parent", CHANGED);

    assert.equal(review.isOk, true);
    assert.equal(requests[0]?.input, "the prompt");
    assert.equal(requests[0]?.workingDirectory, "/job-parent");
    assert.ok(!requests[0]?.arguments.includes("the prompt"));
});

test("usage adds up every model's tokens", () => {
    const review = parseClaudeOutput(successOutput({ findings: [], notJudged: [] }), CHANGED);

    assert.deepEqual(review.isOk && review.value.usage, { costUsd: 0.25, durationMilliseconds: 1500, inputTokens: 35, outputTokens: 7, turnCount: 3 });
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
        const review = await reviewer.review("", "/", CHANGED);
        categories.push(review.isOk ? "ok" : review.error.category);
    }

    assert.deepEqual(categories, ["timeout", "plan-limit", "unavailable", "invalid-output"]);
});

test("an answer that names a file outside the change is rejected", () => {
    const answer = { findings: [{ evidence: "x", file: "/etc/hosts", line: 1, rule: "r", severity: "blocking" }], notJudged: [] };

    const review = parseClaudeOutput(successOutput(answer), CHANGED);

    assert.equal(review.isOk, false);
});

test("a run that printed an answer and then crashed or was killed never counts", async () => {
    const answer = successOutput({ findings: [], notJudged: [] });
    const categories: string[] = [];

    for (const exitCode of [1, 137, null]) {
        const reviewer = new ClaudeCodeReviewer({ claudePath: "/claude", parentEnvironment: {}, runProcess: async () => aProcessOutcome({ exitCode, standardOutput: answer }), timeoutMilliseconds: 1 });
        const review = await reviewer.review("", "/", CHANGED);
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
        const review = await reviewer.review("", "/", CHANGED);
        categories.push(review.isOk ? "ok" : review.error.category);
    }

    assert.deepEqual(categories, messages.map(() => "plan-limit"));
});
