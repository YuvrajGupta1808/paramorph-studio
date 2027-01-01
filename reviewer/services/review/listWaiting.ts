import type { PostedReview } from "../../models/postedReview.ts";
import type { PullRequest } from "../../models/pullRequest.ts";
import { formatPullRequestName, type RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { readReviewHeadline } from "./reviewHeading.ts";

/** What waits for the owner, and the repos or pull requests that could not be read. */
export interface WaitingList {
    errors: string[];
    /** Approved pull requests that an open review thread keeps from merging. */
    heldByThreads: string[];
    /** Pull requests that the reviewer leaves to the owner. */
    waiting: string[];
}

function describe(gateway: ReviewGateway, pullRequest: PullRequest, detail: string): string {
    return `${formatPullRequestName(gateway.repository, pullRequest.number)} ${pullRequest.title}\n  ${detail}: ${pullRequest.url}`;
}

async function sortPullRequest(gateway: ReviewGateway, pullRequest: PullRequest, review: PostedReview, list: WaitingList): Promise<void> {
    if (review.state === "CHANGES_REQUESTED") {
        return;
    }
    const threads = await gateway.listReviewThreads(pullRequest.number);
    if (!threads.isOk) {
        list.errors.push(`${formatPullRequestName(gateway.repository, pullRequest.number)}: ${threads.error.message}`);
    }
    const openThreadCount = threads.isOk ? threads.value.filter((thread) => !thread.isResolved).length : 0;
    const openThreads = `${openThreadCount} open comment thread(s)`;
    if (review.state === "COMMENTED") {
        // It waits for the owner whether or not its threads can be read.
        const headline = readReviewHeadline(review.body);
        list.waiting.push(describe(gateway, pullRequest, openThreadCount > 0 ? `${headline}, with ${openThreads}` : headline));
        return;
    }
    if (openThreadCount > 0) {
        list.heldByThreads.push(describe(gateway, pullRequest, `Approved, held by ${openThreads}`));
    }
}

async function listRepository(gateway: ReviewGateway, list: WaitingList): Promise<void> {
    const pullRequests = await gateway.listOpenPullRequests();
    if (!pullRequests.isOk) {
        list.errors.push(`${gateway.repository.name}: ${pullRequests.error.message}`);
        return;
    }
    for (const pullRequest of pullRequests.value) {
        const latestReview = await gateway.readLatestReview(pullRequest.number, pullRequest.headCommitId);
        if (!latestReview.isOk) {
            list.errors.push(`${formatPullRequestName(gateway.repository, pullRequest.number)}: ${latestReview.error.message}`);
            continue;
        }
        if (latestReview.value !== null) {
            await sortPullRequest(gateway, pullRequest, latestReview.value, list);
        }
    }
}

/**
 * Lists what waits for the owner: open pull requests whose newest commit the reviewer leaves to
 * them, and approved ones that an open comment thread keeps from merging.
 * @param repositories The repos to look in.
 * @param createGateway GitHub, per repo.
 * @returns Both lists, and one entry per repo or pull request that could not be read.
 */
export async function listWaiting(repositories: readonly RepositoryIdentity[], createGateway: (repository: RepositoryIdentity) => ReviewGateway): Promise<WaitingList> {
    const list: WaitingList = { errors: [], heldByThreads: [], waiting: [] };
    for (const repository of repositories) {
        await listRepository(createGateway(repository), list);
    }
    return list;
}
