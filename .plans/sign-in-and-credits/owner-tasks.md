# Owner's tasks

Nothing here is needed to build and test sign-in on one computer. All of it is needed before sign-in works online. Each task gets exact steps when it is due, and the order is that of the [rollout](infra.md#order-of-the-rollout).

| | Task | Costs | Needed for |
| --- | --- | --- | --- |
| 1 | Say yes to the [monthly cost](infra.md#cost-for-a-month) | About $10 to $11 a month | The database |
| 2 | Name the staff's contact address, and say how many credits an account gets | Nothing now, later the AI behind the credits | The count and the out-of-credits message |
| 3 | Choose and buy a domain | A yearly fee that depends on the name | Cookies, emails, and [Google's rules](https://developers.google.com/identity/protocols/oauth2/policies) |
| 4 | Have a Google Cloud project with a payment method | Nothing by itself | Everything that runs at Google |
| 5 | Read the privacy page and agree to it | Nothing | ACC-9 and task 9 |
| 6 | Look at the list of what Terraform would make, and say yes | See task 1 | The database and the server |
| 7 | Run one SQL file in Cloud SQL Studio, which makes the two users of the database | Nothing | The server and its tables |
| 8 | Enter the DNS records for the app, the server and the emails at the seller of the domain | Nothing | The web addresses and the emails |
| 9 | Show Google in Search Console that the domain is yours. Then register the app: name, home page, privacy page and the address to return to, and set it to "In production" | No price found in Google's pages | Google sign-in for everybody |
| 10 | Register the app at GitHub, as an OAuth app, with the address to return to | No price found in GitHub's pages | GitHub sign-in |
| 11 | Open an account at Resend for the domain | Nothing up to 100 emails a day | Links by email |
| 12 | Put the secrets of 9, 10 and 11 into Google's Secret Manager. Never into a chat, an issue or a file | Nothing | All three ways to sign in |
| 13 | Try each way to sign in, before others see it | Nothing | The last step of the rollout |

Paramorph asks Google only for the ID and the address, which [needs no review of the app](https://support.google.com/cloud/answer/13463073). It does check the name, and without that check people see only the domain.

To try Google and GitHub on one computer, they are registered once more with an address on `localhost`. Email with a password works there without any of this.

## After it is online

- Raise the credits of somebody who writes to the staff. Without a tool this is a change by hand in the database, and the README of `identity` gets the exact steps.
- Look at the bill once a month. The alert at $15 only warns.
