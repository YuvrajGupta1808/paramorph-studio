import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";

/** Pull requests whose check waits for the owner, and the repos that could not be read. */
export interface WaitingList {
    errors: string[];
    waiting: string[];
}

const WAITING_CONCLUSION = "action_required";

async function listRepository(gateway: ReviewGateway, list: WaitingList): Promise<void> {
    const pullRequests = await gateway.listOpenPullRequests();
    if (!pullRequests.isOk) {
        list.errors.push(`${gateway.repository.name}: ${pullRequests.error.message}`);
        return;
    }
    for (const pullRequest of pullRequests.value) {
        const latest = await gateway.readLatestReviewerCheck(pullRequest.headCommitId);
        if (!latest.isOk) {
            list.errors.push(`${gateway.repository.name}#${pullRequest.number}: ${latest.error.message}`);
            continue;
        }
        if (latest.value?.isCompleted === true && latest.value.conclusion === WAITING_CONCLUSION) {
            list.waiting.push(`${gateway.repository.name}#${pullRequest.number} ${pullRequest.title}\n  ${latest.value.title}: ${pullRequest.url}`);
        }
    }
}

/**
 * Lists the open pull requests whose "Claude reviewer" check waits for the owner.
 * @param repositories The repos to look in.
 * @param gatewayFor GitHub, per repo.
 * @returns One entry per waiting pull request, and one per repo or pull request that could not be read.
 */
export async function listWaiting(repositories: readonly RepositoryIdentity[], gatewayFor: (repository: RepositoryIdentity) => ReviewGateway): Promise<WaitingList> {
    const list: WaitingList = { errors: [], waiting: [] };
    for (const repository of repositories) {
        await listRepository(gatewayFor(repository), list);
    }
    return list;
}
