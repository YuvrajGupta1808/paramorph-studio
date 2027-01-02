import assert from "node:assert/strict";
import { test } from "node:test";
import type { RepositoryIdentity } from "../../../../models/repositoryIdentity.ts";
import { findStandardsCopies } from "../../../../services/review/standardsCopy.ts";
import { fail, succeed } from "../../../../utils/result.ts";
import { buildChangedFile, buildRepository } from "../../../fakes/builders.ts";

const DEV_BIBLE = "# Paramorph Dev Bible\n\n- Rule one.\n";
const END = "<!-- paramorph-standards:end -->";
const START = "<!-- paramorph-standards:start -->";

function buildAgentFile(notes: string, bible: string): string {
    return `${notes}\n${START}\n${bible}${END}\n`;
}

function findCopiesOf(paths: string[], head: Record<string, string>, base: Record<string, string>, standards: Record<string, string>, repository: RepositoryIdentity = buildRepository()) {
    return findStandardsCopies({
        changedFiles: paths.map((path) => buildChangedFile({ path })),
        readHeadFile: async (path) => succeed(head[path] ?? null),
        readMergeBaseFile: async (path) => succeed(base[path] ?? null),
        readStandardsFile: async (path) => succeed(standards[path] ?? null),
        repository,
    });
}

test("CLAUDE.md is a copy when its block is the Dev Bible and its notes are unchanged", async () => {
    const copies = await findCopiesOf(["CLAUDE.md"], { "CLAUDE.md": buildAgentFile("# core\n", DEV_BIBLE) }, { "CLAUDE.md": buildAgentFile("# core\n", "old\n") }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], ["CLAUDE.md"]);
});

test("CLAUDE.md is not a copy when its notes changed too", async () => {
    const copies = await findCopiesOf(["CLAUDE.md"], { "CLAUDE.md": buildAgentFile("# core\nNew note.\n", DEV_BIBLE) }, { "CLAUDE.md": buildAgentFile("# core\n", DEV_BIBLE) }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("a non-fork file is compared with sync-to-non-forks when sync-to-all-repos lacks it", async () => {
    const copies = await findCopiesOf([".editorconfig"], { ".editorconfig": "root = true\n" }, {}, { "standards/sync-to-non-forks/.editorconfig": "root = true\n" });

    assert.deepEqual(copies.isOk && [...copies.value], [".editorconfig"]);
});

test("the fork is never compared with sync-to-non-forks", async () => {
    const copies = await findCopiesOf([".editorconfig"], { ".editorconfig": "root = true\n" }, {}, { "standards/sync-to-non-forks/.editorconfig": "root = true\n" }, buildRepository({ isFork: true }));

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("the parent's own workflow files are never copies", async () => {
    const copies = await findCopiesOf([".github/workflows/ci.yml"], { ".github/workflows/ci.yml": "name: CI\n" }, {}, { "standards/sync-to-all-repos/.github/workflows/ci.yml": "name: CI\n" }, buildRepository({ isParent: true }));

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("CLAUDE.md without the managed block is not a copy", async () => {
    // Without the markers, a split at "no marker" would see the whole Bible as the block.
    const unmarked = `${DEV_BIBLE}Repo note.`;

    const copies = await findCopiesOf(["CLAUDE.md"], { "CLAUDE.md": unmarked }, { "CLAUDE.md": unmarked }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("a file too large to read is not a copy, and does not fail the review", async () => {
    const tooLarge = fail("invalid-input", "the file is larger than the reviewer reads");

    const copies = await findStandardsCopies({
        changedFiles: [buildChangedFile({ path: "fixtures/large-part.step" }), buildChangedFile({ path: ".github/SECURITY.md" }), buildChangedFile({ path: "CLAUDE.md" })],
        readHeadFile: async () => tooLarge,
        readMergeBaseFile: async () => succeed(null),
        readStandardsFile: async (path) => succeed(path.endsWith("SECURITY.md") || path.endsWith("dev-bible.md") ? "# text\n" : null),
        repository: buildRepository(),
    });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

test("CLAUDE.md is not a copy when its block differs from the Dev Bible", async () => {
    const edited = buildAgentFile("# core\n", `${DEV_BIBLE}- A rule of my own.\n`);

    const copies = await findCopiesOf(["CLAUDE.md"], { "CLAUDE.md": edited }, { "CLAUDE.md": buildAgentFile("# core\n", DEV_BIBLE) }, { "standards/dev-bible.md": DEV_BIBLE });

    assert.deepEqual(copies.isOk && [...copies.value], []);
});

for (const [path, unreadable] of [["CLAUDE.md", "readHeadFile"], ["CLAUDE.md", "readMergeBaseFile"], ["CLAUDE.md", "readStandardsFile"], [".editorconfig", "readStandardsFile"], [".editorconfig", "readHeadFile"]] as const) {
    test(`a ${path} that ${unreadable} cannot read is a failure, never a copy`, async () => {
        const failToRead = async () => fail("unavailable", "no answer");

        const copies = await findStandardsCopies({
            changedFiles: [buildChangedFile({ path })],
            readHeadFile: async () => succeed("text\n"),
            readMergeBaseFile: async () => succeed("text\n"),
            readStandardsFile: async () => succeed("text\n"),
            repository: buildRepository(),
            [unreadable]: failToRead,
        });

        assert.equal(copies.isOk, false);
    });
}
