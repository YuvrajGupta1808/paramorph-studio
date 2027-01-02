import assert from "node:assert/strict";
import { test } from "node:test";
import { isReleaseOfPassedWork } from "../../../../services/review/releaseException.ts";
import { buildPullRequest, HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";

const RELEASE = buildPullRequest({ baseBranch: "main", headBranch: "develop" });

test("only develop into main from the same repo can be a release of passed work", async () => {
    const gateway = new FakeGateway();
    gateway.commitIdsByPullRequest.set(RELEASE.number, [HEAD_COMMIT]);
    gateway.passedCommits.add(HEAD_COMMIT);

    const fromFeature = await isReleaseOfPassedWork(buildPullRequest({ baseBranch: "main" }), gateway);
    const fromFork = await isReleaseOfPassedWork({ ...RELEASE, headRepository: "stranger/paramorph-core" }, gateway);
    const release = await isReleaseOfPassedWork(RELEASE, gateway);

    assert.deepEqual([fromFeature, fromFork, release].map((result) => result.isOk && result.value), [false, false, true]);
});

test("a release with more commits than GitHub lists is not traced", async () => {
    const gateway = new FakeGateway();
    gateway.commitIdsByPullRequest.set(RELEASE.number, null);

    const release = await isReleaseOfPassedWork(RELEASE, gateway);

    assert.equal(release.isOk && release.value, false);
});

test("an empty release is not passed without a look", async () => {
    const gateway = new FakeGateway();
    gateway.commitIdsByPullRequest.set(RELEASE.number, []);

    const release = await isReleaseOfPassedWork(RELEASE, gateway);

    assert.equal(release.isOk && release.value, false);
});
