import assert from "node:assert/strict";
import { test } from "node:test";
import { appRegistrationLink } from "../../../../services/install/appRegistrationLink.ts";

test("the App link fills in a private App with no webhook and only the rights the reviewer needs", () => {
    const link = new URL(appRegistrationLink());

    assert.equal(`${link.origin}${link.pathname}`, "https://github.com/settings/apps/new");
    const settings = Object.fromEntries(link.searchParams);
    assert.deepEqual(
        { checks: settings.checks, contents: settings.contents, public: settings.public, pull_requests: settings.pull_requests, statuses: settings.statuses, webhook_active: settings.webhook_active },
        { checks: "write", contents: "read", public: "false", pull_requests: "write", statuses: "write", webhook_active: "false" },
    );
});
