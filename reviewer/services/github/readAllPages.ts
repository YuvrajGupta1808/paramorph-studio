import { fail, type Result, succeed } from "../../utils/result.ts";

/** One page of a list on GitHub. */
export interface Page<Element> {
    elements: Element[];
    /** What asks for the next page, or null on the last one. */
    nextPage: string | null;
}

// Enough for GitHub's maximum of 3,000 files. Comments and threads have no maximum, so a longer list of them fails.
const PAGE_LIMIT = 30;
/** How many elements to ask for in one page. It is GitHub's maximum, in REST and in GraphQL. */
export const PAGE_SIZE = 100;

/**
 * Reads a list page by page, up to a fixed page limit.
 * @param readPage Reads one page: the first one for null, else the one that nextPage of the page before asks for.
 * @param listName What the failure calls the list.
 * @returns Every element of every page, or a failure: the first one, or pages left past the limit.
 */
export async function readAllPages<Element>(readPage: (nextPage: string | null) => Promise<Result<Page<Element>>>, listName: string): Promise<Result<Element[]>> {
    const elements: Element[] = [];
    let nextPage: string | null = null;
    for (let pageCount = 0; pageCount < PAGE_LIMIT; pageCount += 1) {
        const page: Result<Page<Element>> = await readPage(nextPage);
        if (!page.isOk) {
            return page;
        }
        elements.push(...page.value.elements);
        nextPage = page.value.nextPage;
        if (nextPage === null) {
            return succeed(elements);
        }
    }
    return fail("invalid-output", `${listName} has more than ${PAGE_LIMIT} pages`);
}
