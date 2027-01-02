# Owner's tasks for the sign-in

Nothing here is needed to build and test sign-in on one computer. Which task comes when, and which yes each needs, is in the [plan of `infra`](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/owner-tasks.md). This page says more about some of them.

| Task | Costs | Needed for |
| --- | --- | --- |
| Name the staff's contact address | Nothing | The login page and the out-of-credits message |
| Buy a domain | A yearly fee that depends on the name | Cookies, emails, and [Google's rules](https://developers.google.com/identity/protocols/oauth2/policies) |
| Read the privacy page and agree to it | Nothing | ACC-9, and the next task |
| Register the app at Google: name, home page, privacy page and the address to return to, and set it to "In production" | No price found in Google's pages | Google sign-in for everybody |
| Register the app at GitHub, as an OAuth app, with the address to return to | No price found in GitHub's pages | GitHub sign-in |
| Open an account at Resend for the domain | Nothing up to 100 emails a day | Links by email |
| Put the three secrets into Google's Secret Manager. Never into a chat, an issue or a file | Nothing | All three ways to sign in |

Paramorph asks Google only for the ID and the address, which [needs no review of the app](https://support.google.com/cloud/answer/13463073). It does check the name, and without that check people see only the domain.

To try Google and GitHub on one computer, they are registered once more with an address on `localhost`. Email with a password works there without any of this.

After it is online, the owner raises the credits of somebody who writes to the staff. Without a tool this is a change by hand in the database, and the README of `identity` gets the exact steps.
