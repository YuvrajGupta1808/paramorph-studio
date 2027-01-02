import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { LaunchAgentControl, renderLaunchAgent } from "../../../../services/install/launchAgent.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";
import { buildProcessOutcome } from "../../../fakes/builders.ts";

const DEFINITION = {
    entryFile: "/Users/ada/Library/Application Support/claude-reviewer/app/main.ts",
    label: "com.paramorph.claude-reviewer",
    logFile: "/Users/ada/Library/Logs/claude-reviewer/poll.log",
    nodePath: "/opt/homebrew/opt/node@24/bin/node",
    path: "/Users/ada/.local/bin:/usr/bin:/bin",
    workingDirectory: "/Users/ada/Library/Application Support/claude-reviewer/app",
};

test("the LaunchAgent runs the installed copy's poll every two minutes", () => {
    const plist = renderLaunchAgent(DEFINITION);

    assert.match(plist, /<key>StartInterval<\/key>\s*<integer>120<\/integer>/);
    assert.match(plist, /<string>\/opt\/homebrew\/opt\/node@24\/bin\/node<\/string>\s*<string>\/Users\/ada\/Library\/Application Support\/claude-reviewer\/app\/main\.ts<\/string>\s*<string>poll<\/string>/);
});

test("the LaunchAgent escapes paths for XML", () => {
    const plist = renderLaunchAgent({ ...DEFINITION, logFile: "/tmp/a&b<c>.log" });

    assert.match(plist, /\/tmp\/a&amp;b&lt;c&gt;\.log/);
});

/**
 * Installs the LaunchAgent with a launchctl that answers as told.
 * @param exitCodes The exit codes of each launchctl command, in order. The last one repeats, and a command that is not named gives 0.
 * @param broken A command that gives no exit code, and how its process ended.
 * @returns The result, the launchctl commands in order, and each wait between them.
 */
async function installWith(t: TestContext, exitCodes: Record<string, number[]>, broken: { command?: string; ending?: Partial<ProcessOutcome> } = {}) {
    const root = await mkdtemp(join(tmpdir(), "reviewer-launch-agent-test-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    const commands: string[] = [];
    const waits: number[] = [];
    const runProcess = async ({ arguments: [command = ""] }: ProcessRequest) => {
        commands.push(command);
        if (command === broken.command) {
            return buildProcessOutcome({ exitCode: null, ...broken.ending });
        }
        const codes = exitCodes[command] ?? [0];
        return buildProcessOutcome({ exitCode: (codes.length > 1 ? codes.shift() : codes[0]) ?? 0 });
    };
    const control = new LaunchAgentControl(runProcess, 501, async (milliseconds) => waits.push(milliseconds));
    const outcome = await control.install(join(root, "agent.plist"), { ...DEFINITION, logFile: join(root, "logs", "poll.log") });
    return { commands, outcome, waits };
}

for (const exitCode of [0, 3, 5, 113]) {
    test(`installing loads the new job at once when bootout gives ${exitCode}`, async (t) => {
        const { commands, outcome, waits } = await installWith(t, { bootout: [exitCode] });

        assert.deepEqual({ commands, outcome, waits }, { commands: ["bootout", "bootstrap"], outcome: succeed(undefined), waits: [] });
    });
}

test("installing waits for an old job that is still stopping before it loads the new one", async (t) => {
    const { commands, outcome, waits } = await installWith(t, { bootout: [36], print: [0, 0, 113] });

    assert.deepEqual({ commands, outcome, waits }, { commands: ["bootout", "print", "print", "print", "bootstrap"], outcome: succeed(undefined), waits: [500, 500, 500] });
});

test("installing gives up after 30 seconds on an old job that does not stop, and loads nothing", async (t) => {
    const { commands, outcome, waits } = await installWith(t, { bootout: [36], print: [0] });

    assert.deepEqual(outcome, fail("timeout", "the old LaunchAgent is still stopping. Run setup again in a minute"));
    assert.deepEqual([commands.includes("bootstrap"), waits.reduce((sum, wait) => sum + wait, 0)], [false, 30_000]);
});

test("a refused bootout is a failure and loads nothing", async (t) => {
    const { commands, outcome } = await installWith(t, { bootout: [1] });

    assert.deepEqual({ commands, outcome }, { commands: ["bootout"], outcome: fail("rejected", "launchctl bootout failed with exit code 1") });
});

test("a refused bootstrap is a failure", async (t) => {
    const { outcome } = await installWith(t, { bootstrap: [5] });

    assert.deepEqual(outcome, fail("rejected", "launchctl bootstrap failed with exit code 5"));
});

for (const [command, commands] of [
    ["bootout", ["bootout"]],
    ["print", ["bootout", "print"]],
    ["bootstrap", ["bootout", "print", "bootstrap"]],
] as const) {
    test(`installing stops with the reason when launchctl ${command} does not answer in time`, async (t) => {
        const run = await installWith(t, { bootout: [36], print: [113] }, { command, ending: { isTimedOut: true } });

        assert.deepEqual([run.commands, run.outcome], [commands, fail("timeout", `launchctl ${command} did not answer within 30 seconds`)]);
    });
}

for (const [situation, ending, message] of [
    ["does not start", { spawnError: "ENOENT" }, "launchctl bootout did not start: ENOENT"],
    ["is ended by a signal", {}, "a signal ended launchctl bootout"],
] as const) {
    test(`installing stops with the reason when launchctl ${situation}`, async (t) => {
        const { outcome } = await installWith(t, {}, { command: "bootout", ending });

        assert.deepEqual(outcome, fail("unavailable", message));
    });
}
