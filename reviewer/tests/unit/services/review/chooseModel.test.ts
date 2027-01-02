import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ChangeSet } from "../../../../models/changeSet.ts";
import { PARAMORPH_REPOSITORIES } from "../../../../models/paramorphRepositories.ts";
import { chooseModel } from "../../../../services/review/chooseModel.ts";
import { writeClosingLine } from "../../../../services/review/closingLine.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { aChangedFile, aChangeSet, aRepository, LARGE_MODEL, SMALL_MODEL } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";

// Which of the two models a change goes to, LARGE or SMALL. The settings name the models, and two tests below pin them.
const LARGE = "the model for large changes";
const PULL_REQUEST_NUMBER = 12;
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const RULE_FILES = [
    "CLAUDE.md",
    "reviewer/models/paramorphRepositories.ts",
    "reviewer/services/install/claudeDenyRules.ts",
    "reviewer/services/review/chooseModel.ts",
    "reviewer/services/review/closingLine.ts",
    "standards/config.sh",
    "standards/dev-bible.md",
    "standards/scripts/configure-github.sh",
    "standards/scripts/lib/repos.sh",
];
const RULE_FOLDERS = ["reviewer/services/claude", "reviewer/services/workspace", "standards/ci-variables", "standards/github-settings"];
const SMALL = "the model for small changes";

/** @returns The model for a change to a pull request with these earlier reviews by the App, the oldest first. */
async function modelOf(changes: Partial<ChangeSet>, reviewBodies: string[] = [], repository = aRepository()) {
    const gateway = new FakeGateway(repository);
    gateway.postedReviews = reviewBodies.map((body) => ({ pullRequestNumber: PULL_REQUEST_NUMBER, review: { body, commitId: "a".repeat(40), event: "APPROVE" } }));
    const model = await chooseModel({ changeSet: aChangeSet(changes), pullRequestNumber: PULL_REQUEST_NUMBER }, gateway);
    assert.ok(model.isOk);
    return model.value.isForSmallChanges ? SMALL : LARGE;
}

function modelOfPath(path: string) {
    return modelOf({ changedFiles: [aChangedFile(), aChangedFile({ path })] });
}

function modelOfLine(line: string) {
    return modelOf({ diff: `diff --git a/src/volume.cs b/src/volume.cs\n@@ -1,2 +1,2 @@\n${line}\n` });
}

// The paths or lines whose change does not go to the expected model.
async function listOthers(values: string[], chooseFor: (value: string) => Promise<string>, expected: string): Promise<string[]> {
    const models = await Promise.all(values.map(chooseFor));
    return values.filter((_value, index) => models[index] !== expected);
}

for (const [description, additions, deletions, expected] of [
    ["499 changed lines", 300, 199, SMALL],
    ["500 changed lines", 300, 200, LARGE],
    ["no changed lines", 0, 0, SMALL],
] as const) {
    test(`a change with ${description} goes to ${expected}`, async () => {
        assert.equal(await modelOf({ changedFiles: [aChangedFile({ additions, deletions })] }), expected);
    });
}

test("a small change runs on claude-sonnet-5-6, and its review says it was small", async () => {
    const model = await chooseModel({ changeSet: aChangeSet(), pullRequestNumber: PULL_REQUEST_NUMBER }, new FakeGateway());

    assert.deepEqual(model, succeed({ id: "claude-sonnet-5-6", isForSmallChanges: true }));
});

test("a large change runs on claude-opus-5-6, and its review says it was large or important", async () => {
    const changeSet = aChangeSet({ changedFiles: [aChangedFile({ additions: 500 })] });

    const model = await chooseModel({ changeSet, pullRequestNumber: PULL_REQUEST_NUMBER }, new FakeGateway());

    assert.deepEqual(model, succeed({ id: "claude-opus-5-6", isForSmallChanges: false }));
});

test("the lines of all files count together", async () => {
    const changedFiles = [aChangedFile({ additions: 250, deletions: 0 }), aChangedFile({ additions: 0, deletions: 250, path: "src/area.ts" })];

    assert.equal(await modelOf({ changedFiles }), LARGE);
});

test("a diff that was cut goes to the model for large changes", async () => {
    assert.equal(await modelOf({ isDiffTruncated: true }), LARGE);
});

test("a small change to approval rules, workflows, merge rules, sign-in, security or stored data goes to the model for large changes, in any case", async () => {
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

    const inEveryCase = [...paths, ...paths.map((path) => path.toLowerCase()), ...paths.map((path) => path.toUpperCase())];

    assert.deepEqual(await listOthers(inEveryCase, modelOfPath, LARGE), []);
});

test("a plan's file does not count for the area in its name, in any case", async () => {
    const paths = [".plans/0052-example/database.md", ".plans/0052-example/security.md", ".plans/archive/0052-example/DATABASE.md", ".plans/token-refresh.md"];

    assert.deepEqual(await listOthers(paths, modelOfPath, SMALL), []);
});

test("such a name counts on a file that is no plan", async () => {
    const paths = [".plans/.claude/skills/example/SKILL.md", ".plans/0052-example/.claude/agents/example.md", ".plans/0052-example/.env", ".plans/0052-example/tokens.json", "docs/.plans/database.md", "plans/security.md", "repositories/database.md", "src/.plans-token.ts"];

    assert.deepEqual(await listOthers(paths, modelOfPath, LARGE), []);
});

test("a protected file in the plans folder still counts", async () => {
    assert.equal(await modelOfPath(".plans/0052-example/LICENSE.md"), LARGE);
});

test("each named file and folder exists, so a rename cannot drop one from the list unnoticed", () => {
    assert.deepEqual([...RULE_FILES, ...RULE_FOLDERS].filter((path) => !existsSync(join(REPOSITORY_ROOT, path))), []);
});

test("a small change to other files goes to the model for small changes, the reviewer's other code included", async () => {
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

    assert.deepEqual(await listOthers(paths, modelOfPath, SMALL), []);
});

test("of all repos, only those for sign-in and the cloud setup have every change reviewed by the model for large changes", async () => {
    const models = await Promise.all(PARAMORPH_REPOSITORIES.map((repository) => modelOf({}, [], repository)));
    const names = PARAMORPH_REPOSITORIES.filter((_repository, index) => models[index] === LARGE).map(({ name }) => name);

    assert.deepEqual(names, ["paramorph-identity", "paramorph-infra"]);
});

test("a small change that shows a deletion of stored data goes to the model for large changes, also when that line did not change", async () => {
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

    assert.deepEqual(await listOthers(lines, modelOfLine, LARGE), []);
});

test("words that only look like a deletion of stored data leave a change on the model for small changes", async () => {
    const lines = [
        "+// Drop the table name.",
        "+// Truncate long names.",
        "+await rm(temporaryDirectory);",
        "+canvas.on(\"drop\", placePart);",
        "+const shortName = truncate(name);",
        "+partsById.clear();",
        "+undelete from the list",
    ];

    assert.deepEqual(await listOthers(lines, modelOfLine, SMALL), []);
});

const LARGE_REVIEW = `## Paramorph Code Reviewer: changes requested\n\n${writeClosingLine(LARGE_MODEL)}`;
const REVIEW_WITHOUT_CLAUDE = "## Paramorph Code Reviewer: the review could not finish\n\nThis review ended without a decision.";
const REVIEW_WITHOUT_MODEL = "## Paramorph Code Reviewer: approved\n\nReviewed locally by Claude.";
const SMALL_REVIEW = `## Paramorph Code Reviewer: changes requested\n\n${writeClosingLine(SMALL_MODEL)}`;

for (const [description, reviewBodies, expected] of [
    ["ran on the model for small changes", [SMALL_REVIEW], SMALL],
    ["ran on the model for large changes, though the change is small now", [LARGE_REVIEW], LARGE],
    ["ran on that model and a later one on the other", [LARGE_REVIEW, SMALL_REVIEW], LARGE],
    ["ran on the model for small changes and a later one on the other, because the change had grown", [SMALL_REVIEW, LARGE_REVIEW], SMALL],
    ["is older than the choice of a model and names none", [REVIEW_WITHOUT_MODEL], LARGE],
    ["came after a review that Claude did not do", [REVIEW_WITHOUT_CLAUDE, SMALL_REVIEW], SMALL],
    ["has not happened yet, because Claude did not do the only review", [REVIEW_WITHOUT_CLAUDE], SMALL],
    ["ran on the model for small changes and quotes the line of the other in a finding", [`${LARGE_REVIEW}\n\n${writeClosingLine(SMALL_MODEL)}`], SMALL],
] as const) {
    test(`a small change goes to ${expected} when the first review ${description}`, async () => {
        assert.equal(await modelOf({}, [...reviewBodies]), expected);
    });
}

for (const [description, changes] of [
    ["has grown past the limit", { changedFiles: [aChangedFile({ additions: 500, deletions: 0 })] }],
    ["now touches an important file", { changedFiles: [aChangedFile({ path: ".github/workflows/ci.yml" })] }],
] as const) {
    test(`a change that ${description} goes to the model for large changes, whatever the first review ran on`, async () => {
        assert.equal(await modelOf({ ...changes, changedFiles: [...changes.changedFiles] }, [SMALL_REVIEW]), LARGE);
    });
}

test("no model is chosen when the earlier reviews of a small change cannot be read", async () => {
    const gateway = new FakeGateway();
    gateway.failures.set("listReviewBodies", { category: "unavailable", message: "GitHub is down" });

    const model = await chooseModel({ changeSet: aChangeSet(), pullRequestNumber: PULL_REQUEST_NUMBER }, gateway);

    assert.deepEqual(model, fail("unavailable", "GitHub is down"));
});

test("the earlier reviews of a large change are not read", async () => {
    const gateway = new FakeGateway();
    gateway.failures.set("listReviewBodies", { category: "unavailable", message: "GitHub is down" });

    const model = await chooseModel({ changeSet: aChangeSet({ isDiffTruncated: true }), pullRequestNumber: PULL_REQUEST_NUMBER }, gateway);

    assert.deepEqual(model, succeed(LARGE_MODEL));
});
