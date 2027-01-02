import assert from "node:assert/strict";
import { test } from "node:test";
import { type Page, readAllPages } from "../../../../services/github/readAllPages.ts";
import { fail, type Result, succeed } from "../../../../utils/result.ts";

/** A list with one element a page, numbered from 1. A page past the last one is never asked for. */
function buildList(pageCount: number) {
    const askedPages: (string | null)[] = [];
    const readPage = async (nextPage: string | null): Promise<Result<Page<number>>> => {
        askedPages.push(nextPage);
        const pageNumber = Number(nextPage ?? 1);
        return succeed({ elements: [pageNumber], nextPage: pageNumber < pageCount ? String(pageNumber + 1) : null });
    };
    return { askedPages, readPage };
}

test("the elements of every page come back in order, and each page is asked for by the one before", async () => {
    const { askedPages, readPage } = buildList(3);

    const elements = await readAllPages(readPage, "the list");

    assert.deepEqual({ askedPages, elements }, { askedPages: [null, "2", "3"], elements: succeed([1, 2, 3]) });
});

test("an empty list is read with one page", async () => {
    const elements = await readAllPages(async () => succeed({ elements: [], nextPage: null }), "the list");

    assert.deepEqual(elements, succeed([]));
});

test("a page that cannot be read fails the whole list, not only its own part", async () => {
    const failure = fail("unavailable", "GitHub is down");

    const elements = await readAllPages(async (nextPage) => nextPage === null ? succeed({ elements: [1], nextPage: "2" }) : failure, "the list");

    assert.deepEqual(elements, failure);
});

test("a list of 30 pages is read whole", async () => {
    const elements = await readAllPages(buildList(30).readPage, "the list");

    assert.equal(elements.isOk && elements.value.length, 30);
});

test("a list of 31 pages is a failure that names the list, and page 31 is not asked for", async () => {
    const { askedPages, readPage } = buildList(31);

    const elements = await readAllPages(readPage, "the list");

    assert.deepEqual([elements, askedPages.length], [fail("invalid-output", "the list has more than 30 pages"), 30]);
});
