// GitHub reads these query parameters on its "new App" page. Source:
// https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters
const APP_SETTINGS = {
    checks: "write",
    contents: "read",
    description: "Reviews Paramorph pull requests with Claude Code. Runs on the owner's Mac.",
    name: "Paramorph Claude reviewer",
    public: "false",
    pull_requests: "write",
    statuses: "write",
    url: "https://github.com/YuvrajGupta1808/paramorph-studio",
    webhook_active: "false",
} as const;
const NEW_APP_URL = "https://github.com/settings/apps/new";

/**
 * Builds the link that opens GitHub's "new App" page already filled in: private, no webhook,
 * write access to checks, statuses and pull requests, read access to contents.
 * @returns The link.
 */
export function appRegistrationLink(): string {
    return `${NEW_APP_URL}?${new URLSearchParams(APP_SETTINGS).toString()}`;
}
