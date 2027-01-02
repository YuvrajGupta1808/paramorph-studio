// GitHub reads these query parameters on its "new App" page. Source:
// https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters
const APP_SETTINGS = {
    checks: "read",
    contents: "read",
    description: "Reviews Paramorph pull requests with Claude Code. Runs on the owner's Mac.",
    // merge-approved.sh counts only reviews by the login that GitHub derives from this name.
    name: "Paramorph Code Reviewer",
    public: "false",
    pull_requests: "write",
    url: "https://github.com/YuvrajGupta1808/paramorph-studio",
    webhook_active: "false",
} as const;
const NEW_APP_URL = "https://github.com/settings/apps/new";

/**
 * Builds the link that opens GitHub's "new App" page already filled in: private, no webhook,
 * write access to pull requests, read access to checks and contents.
 * @returns The link.
 */
export function buildAppRegistrationLink(): string {
    return `${NEW_APP_URL}?${new URLSearchParams(APP_SETTINGS).toString()}`;
}
