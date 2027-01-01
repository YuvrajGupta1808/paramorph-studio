import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAppRegistrationLink } from "../../../../services/install/appRegistrationLink.ts";

test("the App link fills in a private App with no webhook and only the rights the reviewer needs", () => {
    const link = new URL(buildAppRegistrationLink());

    assert.equal(`${link.origin}${link.pathname}`, "https://github.com/settings/apps/new");
    const settings = Object.fromEntries(link.searchParams);
    assert.deepEqual(
        { checks: settings.checks, contents: settings.contents, public: settings.public, pull_requests: settings.pull_requests, webhook_active: settings.webhook_active },
        { checks: "read", contents: "read", public: "false", pull_requests: "write", webhook_active: "false" },
    );
    assert.equal(settings.statuses, undefined);
});

test("the App link fills in the name whose reviews the merge script counts", () => {
    const link = new URL(buildAppRegistrationLink());

    assert.equal(link.searchParams.get("name"), "Paramorph Code Reviewer");
});
