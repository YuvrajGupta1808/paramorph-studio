import assert from "node:assert/strict";
import { test } from "node:test";
import type { RepositoryIdentity } from "../../../../models/repositoryIdentity.ts";
import { findStandardsCopies } from "../../../../services/review/standardsCopy.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { aChangedFile, aRepository } from "../../../fakes/builders.ts";

const DEV_BIBLE = "# Paramorph Dev Bible\n\n- Rule one.\n";
const END = "<!-- paramorph-standards:end -->";
const START = "<!-- paramorph-standards:start -->";

function agentFile(notes: string, bible: string): string {
    return `${notes}\n${START}\n${bible}${END}\n`;
}

function copiesOf(paths: string[], head: Record<string, string>, base: Record<string, string>, standards: Record<string, string>, repository: RepositoryIdentity = aRepository()) {
    return findStandardsCopies({
        changedFiles: paths.map((path) => aChangedFile({ path })),
        readHeadFile: async (path) => succeed(head[path] ?? null),
        readMergeBaseFile: async (path) => succeed(base[path] ?? null),
        readStandardsFile: async (path) => succeed(standards[path] ?? null),
        repository,
    });
}

test("CLAUDE.md is a copy when its block is the Dev Bible and its notes are unchanged", async () => {
    const copies = await copiesOf(["CLAUDE.md"], { "CLAUDE.md": agentFile("# core\n", DEV_BIBLE) }, { "CLAUDE.md": agentFile("# core\n", "old\n") }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], ["CLAUDE.md"]);
});

test("CLAUDE.md is not a copy when its notes changed too", async () => {
    const copies = await copiesOf(["CLAUDE.md"], { "CLAUDE.md": agentFile("# core\nNew note.\n", DEV_BIBLE) }, { "CLAUDE.md": agentFile("# core\n", DEV_BIBLE) }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("a non-fork file is compared with sync-to-non-forks when sync-to-all-repos lacks it", async () => {
    const copies = await copiesOf([".editorconfig"], { ".editorconfig": "root = true\n" }, {}, { "standards/sync-to-non-forks/.editorconfig": "root = true\n" });

    assert.deepEqual(copies.isOk && [...copies.value], [".editorconfig"]);
});

test("the fork is never compared with sync-to-non-forks", async () => {
    const copies = await copiesOf([".editorconfig"], { ".editorconfig": "root = true\n" }, {}, { "standards/sync-to-non-forks/.editorconfig": "root = true\n" }, aRepository({ isFork: true }));

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("a repo with its own version of a shared file is compared with that version", async () => {
    const path = ".github/dependabot.yml";
    const standards = { [`standards/sync-to-all-repos/${path}`]: "shared\n", [`standards/sync-to-one-repo/paramorph-core/${path}`]: "own\n" };

    const ownCopies = await copiesOf([path], { [path]: "own\n" }, {}, standards);
    const sharedCopies = await copiesOf([path], { [path]: "shared\n" }, {}, standards);

    assert.deepEqual(ownCopies.isOk && [...ownCopies.value], [path]);
    assert.deepEqual(sharedCopies.isOk && [...sharedCopies.value], []);
});

test("a fork with its own version of a shared file is compared with that version", async () => {
    const path = ".github/dependabot.yml";
    const standards = { [`standards/sync-to-all-repos/${path}`]: "shared\n", [`standards/sync-to-one-repo/paramorph-app/${path}`]: "own\n" };

    const copies = await copiesOf([path], { [path]: "own\n" }, {}, standards, aRepository({ isFork: true, name: "paramorph-app" }));

    assert.deepEqual(copies.isOk && [...copies.value], [path]);
});

test("the parent never has its own version of a file", async () => {
    const path = "standards/scripts/merge-approved.sh";
    const standards = { [`standards/sync-to-one-repo/paramorph-studio/${path}`]: "own\n" };

    const copies = await copiesOf([path], { [path]: "own\n" }, {}, standards, aRepository({ isParent: true, name: "paramorph-studio" }));

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("another repo's own version of a shared file is not used", async () => {
    const path = ".github/dependabot.yml";
    const standards = { [`standards/sync-to-all-repos/${path}`]: "shared\n", [`standards/sync-to-one-repo/paramorph-core/${path}`]: "own\n" };

    const copies = await copiesOf([path], { [path]: "shared\n" }, {}, standards, aRepository({ name: "paramorph-server" }));

    assert.deepEqual(copies.isOk && [...copies.value], [path]);
});

test("the parent's own workflow files are never copies", async () => {
    const copies = await copiesOf([".github/workflows/ci.yml"], { ".github/workflows/ci.yml": "name: CI\n" }, {}, { "standards/sync-to-all-repos/.github/workflows/ci.yml": "name: CI\n" }, aRepository({ isParent: true }));

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("CLAUDE.md without the managed block is not a copy", async () => {
    // Without the markers, a split at "no marker" would see the whole Bible as the block.
    const unmarked = `${DEV_BIBLE}Repo note.`;

    const copies = await copiesOf(["CLAUDE.md"], { "CLAUDE.md": unmarked }, { "CLAUDE.md": unmarked }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("a file too large to read is not a copy, and does not fail the review", async () => {
    const tooLarge = fail("invalid-input", "the file is larger than the reviewer reads");

    const copies = await findStandardsCopies({
        changedFiles: [aChangedFile({ path: "fixtures/large-part.step" }), aChangedFile({ path: ".github/SECURITY.md" }), aChangedFile({ path: "CLAUDE.md" })],
        readHeadFile: async () => tooLarge,
        readMergeBaseFile: async () => succeed(null),
        readStandardsFile: async (path) => succeed(path.endsWith("SECURITY.md") || path.endsWith("dev-bible.md") ? "# text\n" : null),
        repository: aRepository(),
    });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});
