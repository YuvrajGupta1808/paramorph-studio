import assert from "node:assert/strict";
import { test } from "node:test";
import { STANDARDS_REPOSITORY } from "../../../models/paramorphRepositories.ts";
import { fullNameOf } from "../../../models/repositoryIdentity.ts";
import { acceptCommand } from "../../../routes/acceptCommand.ts";
import { pollCommand } from "../../../routes/pollCommand.ts";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { aPullRequest, BASE_COMMIT, HEAD_COMMIT, NEW_HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { FakeClaude } from "../../fakes/fakeServices.ts";

const REPOSITORY = fullNameOf(STANDARDS_REPOSITORY);

/** A Claude whose review of the poll's pull request ends only when the test says so. */
class HeldClaude extends FakeClaude {
    readonly finished = Promise.withResolvers<void>();
    readonly started = Promise.withResolvers<void>();

    override async review(prompt: string) {
        this.started.resolve();
        await this.finished.promise;
        return super.review(prompt);
    }
}

test("review and accept work on one pull request while a poll reviews another, and refuse on the same one", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    const polled = aPullRequest({ baseRepository: REPOSITORY, headRepository: REPOSITORY });
    // A draft, so the poll leaves it to the owner.
    const other = aPullRequest({ ...polled, headCommitId: NEW_HEAD_COMMIT, isDraft: true, number: 13 });
    world.gateway.pullRequests.set(12, polled).set(13, other);
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed").set(NEW_HEAD_COMMIT, "failed");
    const claude = new HeldClaude();
    world.services.claude = claude;
    terminal.answers = ["13"];

    const polling = pollCommand.run([], context);
    await claude.started.promise;
    const onOther = [await reviewCommand.run(["studio", "13"], context), await acceptCommand.run(["studio", "13"], context)];
    const onSame = [await reviewCommand.run(["studio", "12"], context), await acceptCommand.run(["studio", "12"], context), await pollCommand.run([], context)];
    claude.finished.resolve();
    const polledExitCode = await polling;

    assert.deepEqual([onOther, onSame, polledExitCode], [[0, 0], [1, 1, 1], 0]);
    assert.equal(terminal.printed.filter((text) => text.startsWith("Not started: another reviewer run")).length, 3);
    assert.equal(world.gateway.latestCheckOn(NEW_HEAD_COMMIT)?.output.title, "Accepted by the owner");
    assert.equal(claude.prompts.length, 1);
});
