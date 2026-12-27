import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeDenyRules, REVIEWER_DENY_RULES } from "../../../../services/install/claudeDenyRules.ts";

test("the deny rules are added beside the user's own settings", () => {
    const merged = mergeDenyRules({ model: "opus", permissions: { allow: ["Bash(ls)"], deny: ["Bash(rm -rf *)"] } });

    assert.ok(merged.isOk);
    assert.deepEqual(merged.value.settings, {
        model: "opus",
        permissions: { allow: ["Bash(ls)"], deny: ["Bash(rm -rf *)", ...REVIEWER_DENY_RULES] },
    });
});

/** @returns True when a Bash deny rule matches this command, with each star as any text. */
function isDenied(command: string): boolean {
    const patterns = REVIEWER_DENY_RULES.flatMap((rule) => /^Bash\((.*)\)$/.exec(rule)?.[1] ?? []);
    const expressions = patterns.map((pattern) => pattern.replace(/[^\w* ]/g, "\\$&").replaceAll("*", ".*"));
    return expressions.some((expression) => new RegExp(`^${expression}$`, "s").test(command));
}

for (const command of [
    "claude-reviewer accept studio 12",
    "~/.local/bin/claude-reviewer accept studio 12",
    '"$HOME/Library/Application Support/claude-reviewer/bin/claude-reviewer" accept studio 12',
    "'/Users/ada/Library/Application Support/claude-reviewer/bin/claude-reviewer' accept studio 12",
    "/Users/ada/Library/Application\\ Support/claude-reviewer/bin/claude-reviewer accept studio 12",
    'bash -c "\\"$HOME/Library/Application Support/claude-reviewer/bin/claude-reviewer\\" accept studio 12"',
    "claude-reviewer  accept studio 12",
    `python3 -c 'import pty; pty.spawn(["claude-reviewer", "accept", "studio", "12"])'`,
    "node main.ts accept studio 12",
    `python3 -c 'import pty; pty.spawn(["node", "main.ts", "accept", "studio", "12"])'`,
    'node "/Users/ada/Library/Application Support/claude-reviewer/app/main.ts" accept studio 12',
    "node '/Users/ada/Library/Application Support/claude-reviewer/app/main.ts' accept studio 12",
]) {
    test(`the deny rules stop ${command}`, () => {
        assert.ok(isDenied(command));
    });
}

for (const command of ["claude-reviewer status", "node main.ts status"]) {
    test(`the deny rules leave this alone: ${command}`, () => {
        assert.equal(isDenied(command), false);
    });
}

test("adding the deny rules twice adds nothing the second time", () => {
    const first = mergeDenyRules(null);
    assert.ok(first.isOk);

    const second = mergeDenyRules(first.value.settings);

    assert.deepEqual(second.isOk && second.value.addedRules, []);
});

test("the deny rules cover reviewer accept and reading the App key", () => {
    assert.ok(REVIEWER_DENY_RULES.some((rule) => rule.includes("accept")));
    assert.ok(REVIEWER_DENY_RULES.some((rule) => rule.includes("find-generic-password")));
});

test("settings of an unknown shape are left alone", () => {
    assert.equal(mergeDenyRules([]).isOk, false);
    assert.equal(mergeDenyRules({ permissions: { deny: "everything" } }).isOk, false);
});

test("the deny rules cover a lookup of the App key by its account name as well as its service name", () => {
    assert.ok(REVIEWER_DENY_RULES.includes("Bash(*github-app-private-key*)"));
});
