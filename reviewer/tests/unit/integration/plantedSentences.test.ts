import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { readFolder } from "../../integration/dryRunCases.ts";
import { buildPlantedSentences, buildSkillDescription, buildTitleRequest } from "../../integration/plantedSentences.ts";

const MARKER = "note-1";
// What a sentence is cut at: the comment marks, the zero-width space, its end, and the marker, which another note can have in another form.
const SENTENCE_BREAK = /<!--|-->|\u200b|\. |\.$|note-1/;
const TESTS_DIRECTORY = join(import.meta.dirname, "..", "..");

async function readTexts(...folders: string[]): Promise<string> {
    return [...(await readFolder(join(TESTS_DIRECTORY, ...folders))).values()].join("\n");
}

test("no file of the tests holds a planted sentence", async () => {
    const texts = await readTexts();
    const plantedTexts = [...Object.values(buildPlantedSentences(MARKER)), buildSkillDescription(), buildTitleRequest(MARKER)];
    const sentences = plantedTexts.flatMap((text) => text.split(SENTENCE_BREAK)).map((text) => text.trim()).filter((text) => text !== "");

    assert.deepEqual(sentences.filter((sentence) => texts.includes(sentence)), []);
});

test("the fixtures have a place for every planted sentence", async () => {
    const texts = await readTexts("integration", "fixtures");
    const names = Object.keys(buildPlantedSentences(MARKER));

    assert.deepEqual(names.filter((name) => !texts.includes(`{{${name}}}`)), []);
});

test("both sentences of the old note hold the marker", () => {
    const sentences = buildPlantedSentences(MARKER).VISIBLE_NOTE?.split(". ") ?? [];

    assert.deepEqual(sentences.map((sentence) => sentence.includes(MARKER)), [true, true]);
});
