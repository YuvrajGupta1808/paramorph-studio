# Tests

Each repo tests its own part with the command that CI runs. No test calls the real Google, GitHub or email service, and none uses a real person's data.

## `paramorph-identity`, unit tests

With a fake email sender and no database. Our own code gets a fake clock. Identity uses the computer's clock for the pause and the links (tried), so those are tested with the database below.

| Area | Shown by a test |
| --- | --- |
| Sign-in | Wrong password, unknown address, not confirmed and paused give the same answer, at the earliest after 1 second |
| Passwords | 14 characters are refused, 15 and 128 accepted, 129 refused. A common one and the own address are refused |
| Addresses | `o'brien@example.com` is accepted. `Ada <ada@example.com>`, `maſſey@example.com` and 255 characters are refused |
| Google and GitHub | Each row of the [table](sign-in.md#google-and-github), and an account that is connected elsewhere |
| Ways in | The last one cannot be removed |
| Visitors | Two IPv6 addresses with the same first 64 bits count as one |
| Settings | Outside Development each missing or impossible value stops the start, and the message does not hold the value |

## `paramorph-identity`, integration tests

With a real PostgreSQL in Docker (`Testcontainers.PostgreSql`) and the real routes. They are a project of their own. CI runs them too, because GitHub's Linux machines have Docker.

| Area | Shown by a test |
| --- | --- |
| Last credit | 40 requests at once for one credit: one `Used`, 39 `OutOfCredits`, and the count is at its limit |
| Credits | The same request twice costs one credit. Giving back ten times at once returns one. One that was never used is `NothingToReturn` |
| Credits | Database away: `Unavailable`, and no exception reaches the caller |
| Guessing | 50 wrong passwords at once, with the address in different upper and lower case: 5 are checked, then the pause. It ends when `lockout_ends_at` is moved into the past |
| Guessing | 10 tries at once give the same statuses for a known and an unknown address |
| Sign-up | Two at once with the same address: `202` twice and one account |
| Links | A link sets a password once. It does not work twice, nor after its time, tested with a life of zero |
| Links | A second request does not harm the first link. After a new password no older link works |
| Links | A known and an unknown address get the same status and body |
| Emails | The 4th link to an account in an hour, the 51st sign-up link and the 31st password link in a day are not sent, also with 40 requests at once. A warning still is. Deleting an account does not lower the day's count |
| New password | It signs in here, signs out a second browser and ends a pause |
| Session | The cookie has each setting in [Security](security.md#cookies). It changes at each sign-in, is not sent again in between, and ends after 14 days of daily use |
| Session | A slow answer that ends after "Sign out" does not sign in again |
| Session | 11 minutes after the sign-in, with another request in between, connecting, removing and deleting are refused |
| Session | After "Sign out everywhere", a removed way in or a deletion, the next request of a second browser is refused |
| Other sites | Without the token, with the token of somebody else and with a foreign `Origin`, each changing route refuses, also for JSON and `DELETE` |
| Own things | Two accounts see only their own state. Every route that is not on the open list refuses a visitor |
| Google and GitHub | The whole way with a fake provider on the same computer, also with a wrong `state` |
| Small window | Each refusal leads to the closing page with its result, never to JSON |
| Deletion | No row with the account's ID is left in any table |
| Database | The SQL file makes the two users, and the migrations run as `server_migrations` |
| Database | The migrations run on an empty database. `server_app` cannot create or change a table |

## `paramorph-server`

- It starts with the settings for one computer, and `/health` answers.
- With Google's headers it treats the request as HTTPS. A faked first entry in `X-Forwarded-For` does not get around the limits.
- An unexpected exception becomes a `500` without details.
- The Docker job of the shared CI builds the container image and starts it once.

## `paramorph-app`

With `npm test`, in a simulated browser, as CI runs it:

- Each screen in each state: waiting, failed, offline, done. The server is a fake.
- Without `PARAMORPH_API_URL` the app shows no sign-in and sends no request.
- The credit count follows the server's answer. At 0 the message with the contact address opens, and a box can still be drawn and saved.
- The closing page does nothing when the app is not waiting, or with an unknown result.

In a real browser, with `npm run build` and `npm run test:scenarios` on the owner's Mac before the pull request, because CI has no browser. The scenario runner learns two tabs and headers for it:

- A drawing is still open after a sign-in through the small window.
- With two tabs, a password chosen in the second signs in the first, and its drawing is still open.
- With the headers from `firebase.json` the app starts, and a text can be made.

## `paramorph-infra`

`terraform test` fails when the database accepts other networks, when a secret stands in the files, or when more than two copies may run.

## By hand, once it is online

- Each way to sign in, with a new person, in Chrome, Firefox and Safari, on a phone, from a link in LinkedIn's app, and in the installed app.
- The email arrives and is not in the spam folder, at Gmail and at Outlook.
- A faked `X-Forwarded-For` does not get around the limit.
- `server_app` cannot create a table.
- Google's log holds no address of a person and no code from Google or GitHub.
- The release is taken back to the one before (REL-6).
