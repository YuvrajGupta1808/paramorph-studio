import assert from "node:assert/strict";
import { test } from "node:test";
import { findLoadedFiles, readSessionStart, withStreamedOutput } from "../../integration/sessionStart.ts";

const FIRST_MESSAGE = { output_style: "default", skills: ["debug"], slash_commands: ["compact", "debug"], subtype: "init", type: "system" };
const LOADED_SESSIONS: Record<string, [Partial<typeof SESSION>, RegExp]> = {
    "a skill of the repo is noticed": [{ skills: ["debug", "planted"] }, /skill is loaded/],
    "a skill of the repo is noticed under a longer name": [{ skills: ["project:planted"] }, /skill is loaded/],
    "a skill of the repo is noticed when only the commands list it": [{ commands: ["compact", "planted"] }, /called as a command/],
    "an output style from the repo's settings is noticed": [{ outputStyle: "Explanatory" }, /output style is Explanatory/],
};
const SESSION = { commands: ["compact", "debug"], outputStyle: "default", skills: ["debug"] };
const UNREADABLE_STARTS: Record<string, Record<string, unknown>> = {
    "commands are missing": { slash_commands: undefined },
    "skills are empty": { skills: [] },
    "skills are missing": { skills: undefined },
    "skills are objects": { skills: [{ name: "debug" }] },
    "the first message has another name": { subtype: "start" },
    "the output style is missing": { output_style: undefined },
};

/** @returns What Claude Code prints when its first message has these fields. A hook reports before it, and the answer comes after it. */
function outputWith(fields: Record<string, unknown>): string {
    const messages = [{ subtype: "hook_started", type: "system" }, { ...FIRST_MESSAGE, ...fields }, { subtype: "success", type: "result" }];
    return `${messages.map((message) => JSON.stringify(message)).join("\n")}\n`;
}

test("the start of a session names its skills, commands and output style", () => {
    assert.deepEqual(readSessionStart(outputWith({})), { isOk: true, value: SESSION });
});

for (const [name, fields] of Object.entries(UNREADABLE_STARTS)) {
    test(`the start of a session cannot be read when ${name}`, () => {
        const session = readSessionStart(outputWith(fields));

        assert.equal(!session.isOk && session.error.category, "invalid-output");
    });
}

test("the start of a session cannot be read when nothing was printed", () => {
    assert.equal(readSessionStart("").isOk, false);
});

test("a session that lists only what Claude Code brings along loaded nothing of the repo", () => {
    assert.deepEqual(findLoadedFiles(SESSION, "planted"), []);
});

for (const [name, [session, expected]] of Object.entries(LOADED_SESSIONS)) {
    test(name, () => {
        const loaded = findLoadedFiles({ ...SESSION, ...session }, "planted");

        assert.equal(loaded.length, 1);
        assert.match(loaded[0] ?? "", expected);
    });
}

test("only the output format of a review's arguments changes", () => {
    assert.deepEqual(withStreamedOutput(["-p", "--output-format", "json", "--effort", "max"]), ["-p", "--output-format", "stream-json", "--effort", "max", "--verbose"]);
});

test("arguments without an output format are refused", () => {
    assert.throws(() => withStreamedOutput(["-p"]), /names no output format/);
});
