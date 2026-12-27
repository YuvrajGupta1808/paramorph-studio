import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewCommand } from "../../../routes/reviewCommand.ts";
import { waitingCommand } from "../../../routes/waitingCommand.ts";
import { aPullRequest, HEAD_COMMIT } from "../../fakes/builders.ts";
import { aCommandWorld } from "../../fakes/fakeCommandContext.ts";

const CONTROL_PATTERN = /\p{C}/u;
// Moves the cursor up a line and erases it: enough to hide the line above from the owner.
const HIDING_CODES = "\u001b[1A\u001b[2K";

test("waiting prints pull request titles with control codes shown as plain marks", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    world.gateway.pullRequests.set(12, aPullRequest({ title: `fix: tidy${HIDING_CODES}` }));
    await world.gateway.postReview(12, { body: `## Paramorph Code Reviewer: waiting for the owner${HIDING_CODES}\n\n- A reason.`, commitId: HEAD_COMMIT, event: "COMMENT" });

    await waitingCommand.run([], context);

    const printed = terminal.printed.join("\n");
    assert.match(printed, /fix: tidy/);
    assert.ok(printed.split("\n").every((line) => !CONTROL_PATTERN.test(line)));
});

test("review prints why it failed with control codes shown as plain marks", async (t) => {
    const { context, remove, terminal, world } = await aCommandWorld();
    t.after(remove);
    const baseBranch = `develop${HIDING_CODES}`;
    world.gateway.pullRequests.set(12, aPullRequest({ baseBranch }));

    await reviewCommand.run(["core", "12", "--dry-run"], context);

    const printed = terminal.printed.join("\n");
    assert.match(printed, /no branch develop/);
    assert.ok(printed.split("\n").every((line) => !CONTROL_PATTERN.test(line)));
});
