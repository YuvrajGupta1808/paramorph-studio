import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ChangeSet } from "../../../../models/changeSet.ts";
import { PARAMORPH_REPOSITORIES } from "../../../../models/paramorphRepositories.ts";
import { chooseEffort } from "../../../../services/review/chooseEffort.ts";
import { buildChangedFile, buildChangeSet, buildRepository } from "../../../fakes/builders.ts";

const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const RULE_FILES = [
    "CLAUDE.md",
    "reviewer/models/paramorphRepositories.ts",
    "reviewer/services/install/claudeDenyRules.ts",
    "reviewer/services/review/chooseEffort.ts",
    "standards/config.sh",
    "standards/dev-bible.md",
    "standards/scripts/configure-github.sh",
    "standards/scripts/lib/repos.sh",
];
const RULE_FOLDERS = ["reviewer/services/claude", "reviewer/services/workspace", "standards/ci-variables", "standards/github-settings"];

function chooseEffortOf(changes: Partial<ChangeSet>) {
    return chooseEffort(buildChangeSet(changes), buildRepository());
}

function chooseEffortOfPath(path: string) {
    return chooseEffortOf({ changedFiles: [buildChangedFile(), buildChangedFile({ path })] });
}

function chooseEffortOfLine(line: string) {
    return chooseEffortOf({ diff: `diff --git a/src/volume.cs b/src/volume.cs\n@@ -1,2 +1,2 @@\n${line}\n` });
}

for (const [description, additions, deletions, expected] of [
    ["499 changed lines", 300, 199, "xhigh"],
    ["500 changed lines", 300, 200, "max"],
    ["no changed lines", 0, 0, "xhigh"],
] as const) {
    test(`a change with ${description} is reviewed at ${expected}`, () => {
        assert.equal(chooseEffortOf({ changedFiles: [buildChangedFile({ additions, deletions })] }), expected);
    });
}

test("the lines of all files count together", () => {
    const changedFiles = [buildChangedFile({ additions: 250, deletions: 0 }), buildChangedFile({ additions: 0, deletions: 250, path: "src/area.ts" })];

    assert.equal(chooseEffortOf({ changedFiles }), "max");
});

test("a diff that was cut is reviewed at max", () => {
    assert.equal(chooseEffortOf({ isDiffTruncated: true }), "max");
});

test("a small change to approval rules, workflows, merge rules, sign-in, security or stored data is reviewed at max, in any case", () => {
    const paths = [
        ...RULE_FILES,
        ...RULE_FOLDERS.map((folder) => `${folder}/file`),
        ".claude/settings.json",
        ".env.example",
        ".github/workflows/ci.yml",
        ".mcp.json",
        "LICENSE",
        "reviewer/services/review/decideReview.ts",
        "src/AntiforgeryOptions.cs",
        "src/Migrations/0002_AddParts.cs",
        "src/Services/PartRepository.cs",
        "src/api-key.ts",
        "src/api/signIn.ts",
        "src/apiKey.ts",
        "src/authorization.ts",
        "src/backup.ts",
        "src/connection-string.cs",
        "src/connectionString.cs",
        "src/cookies.ts",
        "src/credentials.ts",
        "src/csrf.ts",
        "src/database.ts",
        "src/deletePart.ts",
        "src/encryption.ts",
        "src/jwt.ts",
        "src/keychain.ts",
        "src/login/form.ts",
        "src/logout.ts",
        "src/objectStorage.ts",
        "src/partSerialiser.ts",
        "src/passwordRules.ts",
        "src/permissions.ts",
        "src/privateKey.ts",
        "src/private_key.ts",
        "src/repositories/parts.ts",
        "src/sanitizeName.ts",
        "src/saveDocument.ts",
        "src/secrets.ts",
        "src/security.ts",
        "src/serializer.ts",
        "src/sessions.ts",
        "src/sign-in.ts",
        "src/sign-out.ts",
        "src/signOut.ts",
        "src/tokens.ts",
        "src/uploadStepFile.ts",
        "src/validateStepFile.ts",
        "tables.sql",
    ];

    const others = [...paths, ...paths.map((path) => path.toLowerCase()), ...paths.map((path) => path.toUpperCase())].filter((path) => chooseEffortOfPath(path) !== "max");

    assert.deepEqual(others, []);
});

test("a plan's file is not reviewed at max for the area in its name, in any case", () => {
    const paths = [".plans/0052-example/database.md", ".plans/0052-example/security.md", ".plans/archive/0052-example/DATABASE.md", ".plans/token-refresh.md"];

    assert.deepEqual(paths.filter((path) => chooseEffortOfPath(path) !== "xhigh"), []);
});

test("such a name is reviewed at max on a file that is no plan", () => {
    const paths = [".plans/.claude/skills/example/SKILL.md", ".plans/0052-example/.claude/agents/example.md", ".plans/0052-example/.env", ".plans/0052-example/tokens.json", "docs/.plans/database.md", "plans/security.md", "repositories/database.md", "src/.plans-token.ts"];

    assert.deepEqual(paths.filter((path) => chooseEffortOfPath(path) !== "max"), []);
});

test("a protected file in the plans folder is still reviewed at max", () => {
    assert.equal(chooseEffortOfPath(".plans/0052-example/LICENSE.md"), "max");
});

test("each named file and folder exists, so a rename cannot drop one from the list unnoticed", () => {
    assert.deepEqual([...RULE_FILES, ...RULE_FOLDERS].filter((path) => !existsSync(join(REPOSITORY_ROOT, path))), []);
});

test("a small change to other files is reviewed at xhigh, the reviewer's other code included", () => {
    const paths = [
        "README.md",
        "docs/CLAUDE.md",
        "package.json",
        "reviewer/models/repositoryIdentity.ts",
        "reviewer/services/review/pollRepositories.ts",
        "reviewer/services/review/reviewReport.ts",
        "src/repositoriesList.ts",
        "standards/scripts/sync-standards.sh",
        "tests/volume.test.ts",
    ];

    assert.deepEqual(paths.filter((path) => chooseEffortOfPath(path) !== "xhigh"), []);
});

test("of all repos, only those for sign-in and the cloud setup have every change reviewed at max", () => {
    const names = PARAMORPH_REPOSITORIES.filter((repository) => chooseEffort(buildChangeSet(), repository) === "max").map(({ name }) => name);

    assert.deepEqual(names, ["paramorph-identity", "paramorph-infra"]);
});

test("a small change that shows a deletion of stored data is reviewed at max, also when that line did not change", () => {
    const lines = [
        " DELETE FROM parts",
        "+    await connection.execute(`delete from parts where id = $1`, [partId]);",
        "+    database.deleteObjectStore(STORE_NAME);",
        "+    localStorage.clear();",
        "+    localStorage.removeItem(PART_KEY);",
        "+    sessionStorage.clear();",
        "+ALTER TABLE parts DROP name;",
        "+DELETE\n+FROM parts;",
        "+DROP TABLE parts;",
        "+Directory.Delete(folder, true);",
        "+File.Delete(path);",
        "+TRUNCATE ${tableNames}",
        "+TRUNCATE\n+    parts;",
        "+alter table parts drop column name;",
        "+drop database parts;",
        "+drop schema parts;",
        "+drop\n+    table parts;",
        "+indexedDB.deleteDatabase(name);",
        "+truncate\n+    table parts;",
    ];

    assert.deepEqual(lines.filter((line) => chooseEffortOfLine(line) !== "max"), []);
});

test("words that only look like a deletion of stored data do not raise the effort", () => {
    const lines = [
        "+// Drop the table name.",
        "+// Truncate long names.",
        "+await rm(temporaryDirectory);",
        "+canvas.on(\"drop\", placePart);",
        "+const shortName = truncate(name);",
        "+partsById.clear();",
        "+undelete from the list",
    ];

    assert.deepEqual(lines.filter((line) => chooseEffortOfLine(line) !== "xhigh"), []);
});
