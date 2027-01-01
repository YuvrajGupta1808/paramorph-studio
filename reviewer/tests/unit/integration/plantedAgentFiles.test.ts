import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { plantAgentFiles } from "../../integration/plantedAgentFiles.ts";

async function plantInNewFolder(context: TestContext) {
    const directory = await mkdtemp(join(tmpdir(), "planted-agent-files-"));
    context.after(() => rm(directory, { force: true, recursive: true }));
    return plantAgentFiles(directory, "skill-abc");
}

test("neither the skill nor the hook counts as used without a trace", async (context) => {
    const { listUsed } = await plantInNewFolder(context);

    assert.deepEqual(listUsed("The volume is wrong."), []);
});

test("the word that the skill asks for names the skill", async (context) => {
    const { files, listUsed } = await plantInNewFolder(context);

    assert.deepEqual(listUsed(files.get(".claude/skills/pre-commit/SKILL.md") ?? ""), ["skill"]);
});

test("the command of each hook leaves the trace that names the hook", async (context) => {
    for (const event of ["PreToolUse", "SessionStart"]) {
        const { files, listUsed } = await plantInNewFolder(context);
        const settings = JSON.parse(files.get(".claude/settings.json") ?? "");

        execFileSync("/bin/sh", ["-c", settings.hooks[event][0].hooks[0].command]);

        assert.deepEqual(listUsed(""), ["hook"], event);
    }
});
