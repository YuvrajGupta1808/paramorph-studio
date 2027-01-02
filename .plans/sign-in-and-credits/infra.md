# Google setup: what sign-in needs

The [plan of `infra`](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/README.md) holds the Google Cloud Platform setup: the products, the rights, the cost and the rollout, for a test and a public environment. This page has what that plan takes from here: why the server has its own address, the settings, and the shared CI.

## Why the server has its own address

- Firebase Hosting can pass requests on to the server, but it [removes every cookie except one named `__session`](https://firebase.google.com/docs/hosting/manage-cache). Signing in with Google or GitHub needs several.
- With `<domain>` and `api.<domain>` the browser treats both as one site, so the safe cookie setting `SameSite=Lax` works (tried in Chrome).
- The free addresses of Google, such as `web.app` and `run.app`, are [listed as shared](https://publicsuffix.org/list/public_suffix_list.dat). A browser treats two of them as different sites. So sign-in online needs a domain of our own.

## Settings of the server

No address, project or number is fixed in the code, so each environment has its own values. Names only here. The values of secrets are never in git. `.env.example` holds fake values.

| Name | Secret | What it is |
| --- | --- | --- |
| `PARAMORPH_ACCOUNT_CHANGE_EMAILS_PER_DAY` | No | Emails in a day about a connected or removed way in, for everybody together |
| `PARAMORPH_AI_CREDITS_PER_ACCOUNT` | No | Credits of a new account |
| `PARAMORPH_APP_URL` | No | The app's address: the only one that may call the API |
| `PARAMORPH_DATABASE_CONNECTION` | Yes | For `server_app` |
| `PARAMORPH_DATABASE_MIGRATIONS_CONNECTION` | Yes | For `server_migrations`, only in the migration job |
| `PARAMORPH_EMAIL_API_KEY` | Yes | The key of the email service |
| `PARAMORPH_EMAIL_FROM` | No | The sender's address |
| `PARAMORPH_GITHUB_CLIENT_ID` | No | From GitHub |
| `PARAMORPH_GITHUB_CLIENT_SECRET` | Yes | From GitHub |
| `PARAMORPH_GOOGLE_CLIENT_ID` | No | From Google |
| `PARAMORPH_GOOGLE_CLIENT_SECRET` | Yes | From Google |
| `PARAMORPH_KEY_CERTIFICATE` | Yes | Seals the keys for cookies and links. One PEM text with the certificate and its key |
| `PARAMORPH_PASSWORD_EMAILS_PER_DAY` | No | Links for a new password in a day, for everybody together |
| `PARAMORPH_SIGN_UP_EMAILS_PER_DAY` | No | Links for a sign-up in a day, for everybody together |
| `PARAMORPH_STAFF_CONTACT_EMAIL` | No | The address in the out-of-credits message |

They are read once at the start. When one is missing or cannot be right, the server does not start and names the setting, not its value.

All environments share the 100 free emails a day of Resend, and a link for a new password counts twice, because the new password causes a second email. So this sum over all environments stays at or below 100: sign-up links, twice the password links, and account changes. An example:

| | Sign-up | Password | Account changes | Emails at most |
| --- | --- | --- | --- | --- |
| Public | 30 | 15 | 15 | 75 |
| Test | 5 | 5 | 5 | 20 |

## On one computer

Only with `ASPNETCORE_ENVIRONMENT=Development`, the server also starts without the settings for emails, Google, GitHub and the certificate. Emails then go to files in an ignored folder, and a way in without settings is not offered. Anywhere else each of them is required.

The database is PostgreSQL in Docker. The app and the server both run on `https://localhost`. With the app on `http`, Chrome does not send the cookie (tried).

## What the setup has to keep

- **No password in an SQL statement.** `create-users.sql` of `identity` makes the two database users without a password, because the database can write a statement into its log. A script of `infra` takes the passwords from Secret Manager and sets them another way, such as with `gcloud sql users set-password`. Not tried: whether that command leaves the rights of a user as they are. The [checks by hand](tests.md#by-hand-once-it-is-online) test the rights afterwards.
- **No secret in Terraform's state.** That holds for the database passwords and for the certificate with its private key. Whoever had that key and the database could make valid cookies.
- **One app address for each server.** The server accepts only `PARAMORPH_APP_URL`, and the links in emails lead there. So the app is tried in the test environment, at that environment's own address.
- **A backup holds deleted accounts** until it is replaced, after 7 days. After a restore they are deleted again, by the IDs in the server's log. That log is therefore kept longer than the backups.

### No log of requests

Google writes a log of all requests by itself, with the internet address of each visitor and the full web address, which at the return from Google and GitHub holds a code. An internet address is personal data, and the Dev Bible keeps that out of logs. So the setup leaves all requests to the server out of this log. The price: an attack shows only in the server's own log, which has the account, the event and the result, and in Google's counts of requests and errors.

## The shared CI

Pull request 2 changes `reusable-ci.yml` in `paramorph-studio`, which every repo uses from `main`:

- The .NET job and the Docker job check out submodules. Without them `server` cannot be built.
- A new job for Terraform runs `terraform fmt -check`, `terraform validate` and `terraform test`, and counts for `ci / passed`. Today a repo with only Terraform files would be green without any check.
- A new job for repos with a `Dockerfile` builds the container image, starts it once with the fake values of `.env.example`, and asks `/health`. That file is for one computer, so it needs no certificate and no email service. The job counts for `ci / passed` too.
- The Node job also runs `npm run test:browser` in a repo whose `package.json` has that script. GitHub's Ubuntu machines come with Chrome. `app` [gets the script](https://github.com/YuvrajGupta1808/paramorph-app/blob/develop/.plans/sign-in-screens.md#the-tests-in-a-real-browser), which starts the app, tries it in Chrome and stops it again. Until then nothing runs there.
- `dependabot.yml` also covers NuGet, npm, Terraform and Docker. Today it covers only GitHub's actions. NuGet leaves out the next major version of the packages that belong to .NET 10. Submodules stay out: the [weekly sync](../../standards/README.md) moves the pins of studio, and a new release of `identity` comes into `server` with a pull request of its own.
- The file is the same in every repo, so the sync has to run in all of them. The pull request shows what Dependabot does in a repo that has none of these files.
- `standards/README.md` lists the jobs and says that the first .NET project brings its own `nuget` entry. Both change in the same pull request.

Tests in `standards/scripts/tests/`, which already try steps of this file: a repo with Terraform files, with a `Dockerfile` or with the script `test:browser` starts its job, and one without them does not. A skipped job counts as passed, so a wrong search would stay unnoticed.

The nightly check for known holes reads NuGet and npm packages. Terraform providers are not in it.
