# Tests

Each repo tests its own part with the command that CI runs. No test calls the real Google, GitHub or email service, and none uses a real person's data.

## `paramorph-identity`, unit tests

With a fake clock, a fake email sender and no database.

| Area | Shown by a test |
| --- | --- |
| Sign-in | Wrong password, unknown address, not confirmed and paused give the same answer, and each runs the password check once |
| Sign-in | The 5th wrong password starts the pause. It ends after 5 minutes |
| Passwords | 14 characters are refused, 15 and 128 accepted, 129 refused. A common one and the own address are refused |
| Google and GitHub | Each row of the [table](sign-in.md#google-and-github), and an address that is missing or not confirmed |
| Ways in | The last one cannot be removed |
| Emails | The 4th email to an account in an hour and the 91st in a day are not sent |
| Settings | A missing or impossible value stops the start, and the message does not hold the value |

## `paramorph-identity`, integration tests

With a real PostgreSQL in Docker (`Testcontainers.PostgreSql`) and the real routes. They are a project of their own. CI runs them too, because GitHub's Linux machines have Docker.

| Area | Shown by a test |
| --- | --- |
| Last credit | 40 requests at once for one credit: one `Used`, 39 `OutOfCredits`, and the count is at its limit |
| Credits | The same request twice costs one credit. Giving back ten times at once returns one. Giving back one that was never used changes nothing |
| Credits | Database away: `Unavailable`, and no exception reaches the caller |
| Sign-up | A link alone does not confirm. A link of an older sign-up does not work. A link does not work twice, nor after 3 hours |
| Sign-up | A known and an unknown address get the same status and body, at the earliest after 2 seconds of the fake clock |
| Reset | It signs out a second browser and ends a pause. Google-only accounts get no link |
| Session | The cookie has each setting in [Security](security.md#cookies). It changes at each sign-in. It ends after 14 days of daily use |
| Session | After "Sign out everywhere" the next request of a second browser is refused |
| Other sites | Without the token, with the token of somebody else and with a foreign `Origin`, each changing route refuses |
| Own things | Two accounts see only their own state. Every route that is not on the open list refuses a visitor |
| Google and GitHub | The whole way with a fake provider on the same computer, also with a wrong `state` |
| Database | The migrations run on an empty database. `server_app` cannot change a table |

## `paramorph-server`

- It starts with the example settings, and `/health` answers.
- The limits for one internet address work, and a faked first entry in `X-Forwarded-For` does not get around them.
- An unexpected exception becomes a `500` without details.

## `paramorph-app`

- Each screen in each state: waiting, failed, offline, done. The server is a fake.
- Without `PARAMORPH_API_URL` the app shows no sign-in and sends no request.
- The credit count follows the server's answer. At 0 the message with the contact address shows, and a box can still be drawn and saved.
- A drawing is still open after a sign-in through the small window.

## `paramorph-infra`

The checks named in [Infra](infra.md#how-it-is-tested). One test fails when the database accepts other networks, when a secret stands in the files, or when more than two copies may run.

## By hand, once it is online

- Each way to sign in, with a new person, in Chrome, Firefox and Safari, and on a phone.
- The email arrives and is not in the spam folder, at Gmail and at Outlook.
- A faked `X-Forwarded-For` does not get around the limit.
- The release is taken back to the one before (REL-6).
