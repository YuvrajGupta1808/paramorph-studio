import assert from "node:assert/strict";
import { test } from "node:test";
import { renderLaunchAgent } from "../../../../services/install/launchAgent.ts";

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
