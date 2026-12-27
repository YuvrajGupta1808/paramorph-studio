import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewThread, ThreadComment } from "../../models/reviewThread.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { type ListedThread, parseThreadCommentPage, parseThreadPage } from "./githubParsers.ts";
import { readAllPages } from "./readAllPages.ts";

/** Sends one query to GitHub's GraphQL API and returns the answer's body. */
export type QuerySender = (query: string, variables: Record<string, unknown>) => Promise<Result<unknown>>;

const COMMENT_FIELDS = "nodes { author { login } body } pageInfo { endCursor hasNextPage }";
// Both queries ask for 100 elements a page, GitHub's maximum.
const MORE_COMMENTS_QUERY = `query($cursor: String!, $threadId: ID!) {
    node(id: $threadId) {
        ... on PullRequestReviewThread { comments(first: 100, after: $cursor) { ${COMMENT_FIELDS} } }
    }
}`;
const THREADS_QUERY = `query($cursor: String, $name: String!, $number: Int!, $owner: String!) {
    repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
            reviewThreads(first: 100, after: $cursor) {
                nodes { comments(first: 100) { ${COMMENT_FIELDS} } id isResolved }
                pageInfo { endCursor hasNextPage }
            }
        }
    }
}`;

function readComments(sendQuery: QuerySender, { firstComments, id }: ListedThread): Promise<Result<ThreadComment[]>> {
    return readAllPages(async (cursor) => {
        // The first page came with the thread.
        if (cursor === null) {
            return succeed(firstComments);
        }
        const answer = await sendQuery(MORE_COMMENTS_QUERY, { cursor, threadId: id });
        return answer.isOk ? parseThreadCommentPage(answer.value) : answer;
    }, "a review thread");
}

/**
 * Reads every review thread of a pull request with every comment in it, resolved ones too.
 * @param sendQuery Asks GitHub's GraphQL API, the only one that says whether a thread is resolved.
 * @param repository The pull request's repo.
 * @param pullRequestNumber The pull request.
 * @returns The threads, oldest first, or a failure when a page cannot be read or a list is longer than the page limit.
 */
export async function readReviewThreads(sendQuery: QuerySender, { name, owner }: RepositoryIdentity, pullRequestNumber: number): Promise<Result<ReviewThread[]>> {
    const listedThreads = await readAllPages(async (cursor) => {
        const answer = await sendQuery(THREADS_QUERY, { cursor, name, number: pullRequestNumber, owner });
        return answer.isOk ? parseThreadPage(answer.value) : answer;
    }, "the list of review threads");
    if (!listedThreads.isOk) {
        return listedThreads;
    }
    const threads: ReviewThread[] = [];
    for (const listedThread of listedThreads.value) {
        const comments = await readComments(sendQuery, listedThread);
        if (!comments.isOk) {
            return comments;
        }
        threads.push({ comments: comments.value, isResolved: listedThread.isResolved });
    }
    return succeed(threads);
}
