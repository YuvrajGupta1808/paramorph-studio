import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { waitingCommand } from "../../../routes/waitingCommand.ts";
import { formatCheckMarker } from "../../../services/review/checkMarker.ts";
import { aFinding, aPullRequest, BASE_COMMIT, HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";
import { FakeClaude } from "../../fakes/fakeServices.ts";

const CONTROL_PATTERN = /\p{C}/u;
// Moves the cursor up a line and erases it: enough to hide the line above from the owner.
const HIDING_CODES = "\u001b[1A\u001b[2K";

test("waiting prints pull request titles with control codes shown as plain marks", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest({ title: `fix: tidy${HIDING_CODES}` }));
    const output = { summary: "", title: `Waiting for the owner\r` };
    await world.gateway.createFinishedCheck({ commitId: HEAD_COMMIT, conclusion: "action_required", detailsUrl: "", externalId: formatCheckMarker({ baseCommitId: BASE_COMMIT, isAccepted: false }), output });

    await waitingCommand.run([], context);

    const printed = terminal.printed.join("\n");
    assert.match(printed, /fix: tidy/);
    assert.ok(printed.split("\n").every((line) => !CONTROL_PATTERN.test(line)));
});

test("review prints its report with control codes shown as plain marks", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest());
    world.gateway.branchHeads.set("develop", BASE_COMMIT);
    world.gateway.pipelineStates.set(HEAD_COMMIT, "passed");
    world.services.claude = new FakeClaude({ findings: [aFinding({ evidence: `return 1;${HIDING_CODES}` })], notJudged: [] });

    await reviewCommand.run(["core", "12", "--dry-run"], context);

    const printed = terminal.printed.join("\n");
    assert.match(printed, /return 1;/);
    assert.ok(printed.split("\n").every((line) => !CONTROL_PATTERN.test(line)));
});
