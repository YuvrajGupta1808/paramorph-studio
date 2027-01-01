# Owner's tasks

Nothing here is needed to build and test sign-in on one computer. All of it is needed before sign-in works online. Each task gets exact steps when it is due.

| | Task | Costs | Needed for |
| --- | --- | --- | --- |
| 1 | Choose and buy a domain | A yearly fee that depends on the name | Cookies, emails, and [Google's rules](https://developers.google.com/identity/protocols/oauth2/policies) |
| 2 | Show Google that the domain is yours, in Search Console | Nothing | The name "Paramorph Studio" on Google's sign-in page |
| 3 | Register the app at Google: name, home page, privacy page, and the address to return to. Then set it to "In production" | Nothing found in Google's pages | Google sign-in for everybody |
| 4 | Register the app at GitHub, as an OAuth app, with the address to return to | Nothing found in GitHub's pages | GitHub sign-in |
| 5 | Open an account at Resend and enter its records for the domain | Nothing up to 100 emails a day | Links by email |
| 6 | Name the staff's contact address | Nothing | The out-of-credits message |
| 7 | Put the secrets of 3 to 5 into Google's Secret Manager. Never into a chat, an issue or a file | Nothing | All of it |
| 8 | Say how many credits an account gets | Later the AI behind them | The count. 20 is the proposal |
| 9 | Read the privacy page and agree to it | Nothing | ACC-9 and task 3 |
| 10 | Say yes to the [monthly cost](infra.md#cost-for-a-month), then to the list of what Terraform would make | About $10 to $11 a month | The database |

Paramorph asks Google only for the ID and the address, which [needs no review of the app](https://support.google.com/cloud/answer/13463073). It does check the name, and without that check people see only the domain.

For trying it out on one computer, tasks 3 and 4 are done once more with an address on `localhost`. Email with a password works there without any of them.

## After it is online

- Raise the credits of somebody who writes to the staff. Without a tool this is a change by hand in the database, and the README of `identity` gets the exact steps.
- Look at the bill once a month. The alert at $15 only warns.
