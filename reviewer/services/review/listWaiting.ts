import type { PullRequest } from "../../models/pullRequest.ts";
import { pullRequestNameOf, type RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewerCheck } from "../../models/reviewerCheck.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";

/** What waits for the owner, and the repos or pull requests that could not be read. */
export interface WaitingList {
    errors: string[];
    /** Approved pull requests that an open review thread keeps from merging. */
    heldByThreads: string[];
    /** Pull requests whose check waits for the owner. */
    waiting: string[];
}

const APPROVED_CONCLUSION = "success";
const WAITING_CONCLUSION = "action_required";

function describe(gateway: ReviewGateway, pullRequest: PullRequest, detail: string): string {
    return `${pullRequestNameOf(gateway.repository, pullRequest.number)} ${pullRequest.title}\n  ${detail}: ${pullRequest.url}`;
}

async function sortPullRequest(gateway: ReviewGateway, pullRequest: PullRequest, check: ReviewerCheck, list: WaitingList): Promise<void> {
    if (!check.isCompleted) {
        return;
    }
    if (check.conclusion === WAITING_CONCLUSION) {
        list.waiting.push(describe(gateway, pullRequest, check.title));
        return;
    }
    if (check.conclusion !== APPROVED_CONCLUSION) {
        return;
    }
    const openThreads = await gateway.countOpenThreads(pullRequest.number);
    if (!openThreads.isOk) {
        list.errors.push(`${pullRequestNameOf(gateway.repository, pullRequest.number)}: ${openThreads.error.message}`);
        return;
    }
    if (openThreads.value > 0) {
        list.heldByThreads.push(describe(gateway, pullRequest, `Approved, held by ${openThreads.value} open comment thread(s)`));
    }
}

async function listRepository(gateway: ReviewGateway, list: WaitingList): Promise<void> {
    const pullRequests = await gateway.listOpenPullRequests();
    if (!pullRequests.isOk) {
        list.errors.push(`${gateway.repository.name}: ${pullRequests.error.message}`);
        return;
    }
    for (const pullRequest of pullRequests.value) {
        const latest = await gateway.readLatestReviewerCheck(pullRequest.headCommitId);
        if (!latest.isOk) {
            list.errors.push(`${pullRequestNameOf(gateway.repository, pullRequest.number)}: ${latest.error.message}`);
            continue;
        }
        if (latest.value !== null) {
            await sortPullRequest(gateway, pullRequest, latest.value, list);
        }
    }
}

/**
 * Lists what waits for the owner: open pull requests whose "Claude reviewer" check waits for
 * them, and approved ones that an open comment thread keeps from merging.
 * @param repositories The repos to look in.
 * @param gatewayFor GitHub, per repo.
 * @returns Both lists, and one entry per repo or pull request that could not be read.
 */
export async function listWaiting(repositories: readonly RepositoryIdentity[], gatewayFor: (repository: RepositoryIdentity) => ReviewGateway): Promise<WaitingList> {
    const list: WaitingList = { errors: [], heldByThreads: [], waiting: [] };
    for (const repository of repositories) {
        await listRepository(gatewayFor(repository), list);
    }
    return list;
}
