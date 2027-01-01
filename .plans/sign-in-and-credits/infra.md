# Infra

`paramorph-infra` describes the setup at Google in Terraform files. Writing and checking them costs nothing. Nothing is switched on before a separate yes of the owner.

## Today

No Google Cloud setup exists in the repo, and Paramorph is not online.

## What runs

| Part | Product | Why this one |
| --- | --- | --- |
| The app's files | Firebase Hosting, at `<domain>` | Gives out files without a program of our own |
| The server | Cloud Run, at `api.<domain>`, 0 to 2 copies | Stops when nobody uses it. Two copies at most also limit the cost |
| The database | Cloud SQL for PostgreSQL, edition Enterprise, smallest size, 10 GB, daily backup | Google runs and updates it. The other edition does not have this size |
| Secrets | Secret Manager | The server reads them at the start. None is in git or in the Terraform files |
| The server's releases | Artifact Registry, the newest 5 | Needed to go back to an older one (REL-6) |
| Emails | Resend, not a Google product | Google Cloud has no service for single emails |

All of it is in the region `us-central1`.

## Why the server has its own address

- Firebase Hosting can pass requests on to the server, but it [removes every cookie except one named `__session`](https://firebase.google.com/docs/hosting/manage-cache). Signing in with Google or GitHub needs several.
- With `<domain>` and `api.<domain>` the browser treats both as one site, so the safe cookie setting `SameSite=Lax` works (tried in Chrome).
- The free addresses of Google, such as `web.app` and `run.app`, are [listed as shared](https://publicsuffix.org/list/public_suffix_list.dat). A browser treats two of them as different sites. So sign-in online needs a domain of our own.

## Cost for a month

Google's list prices for `us-central1`, read on 2027-01-01. Prices for an hour are multiplied by 730.

| Part | Price | For a month |
| --- | --- | --- |
| [Cloud SQL](https://cloud.google.com/sql/pricing), `db-f1-micro` | $0.0105 an hour | $7.67 |
| Its storage, 10 GB | about $0.17 a GB | $1.70 |
| Its backups, estimated at 5 GB | about $0.08 a GB | $0.40 |
| [Cloud Run](https://cloud.google.com/run/pricing) | Free up to 180,000 processor seconds and 2 million requests | $0 |
| [Firebase Hosting](https://firebase.google.com/pricing) | Free up to 360 MB a day, then $0.15 a GB | $0 to $1 |
| [Secret Manager](https://cloud.google.com/secret-manager/pricing) | 6 free, then $0.06 each | $0 to $0.10 |
| [Artifact Registry](https://cloud.google.com/artifact-registry/pricing) | 0.5 GB free, then $0.10 a GB | $0 to $0.20 |
| [Resend](https://resend.com/pricing) | Free up to 3,000 emails a month and 100 a day, then $20 a month | $0 |
| **Total** | | **about $10 to $11** |

The domain comes on top, once a year. Its price depends on the name and is not checked here. Paramorph's own AI is not in this table.

The app is about 6 MB to download, measured with gzip on the build of 2026-12-25. So about 60 first visits a day are free, and 1,000 more cost about $0.90.

Two limits come with this low price:

- Google says [not to use its two smallest database sizes for production](https://docs.cloud.google.com/sql/docs/postgres/instance-settings). The next size has one processor and 3.75 GB of memory and costs about $49.31 instead of $7.67.
- Connecting `api.<domain>` straight to Cloud Run is a [preview that Google does not recommend for production](https://docs.cloud.google.com/run/docs/mapping-custom-domains). The recommended way is a [load balancer](https://cloud.google.com/load-balancing/pricing) for about $18.25 more a month. That change also closes the server's direct `run.app` address and changes the trusted header in [Security](security.md#the-address-of-a-visitor).

For a first version with few visitors both are acceptable, because drawing does not need the server. With both upgrades the total is about $70 to $71.

## Settings of the server

Names only. The values of secrets are never in git. `.env.example` holds fake values.

| Name | Secret | What it is |
| --- | --- | --- |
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
| `PARAMORPH_KEY_CERTIFICATE` | Yes | Seals the keys for cookies and links |
| `PARAMORPH_STAFF_CONTACT_EMAIL` | No | The address in the out-of-credits message |

They are read once at the start. When one is missing or cannot be right, the server does not start and names the setting, not its value.

## On one computer

Only with `ASPNETCORE_ENVIRONMENT=Development`, the server also starts without the settings for emails, Google, GitHub and the certificate. Emails then go to the log, and a way in without settings is not offered. Anywhere else each of them is required, so the log never holds a link online.

The database is PostgreSQL in Docker. The app and the server both run on `https://localhost`. With the app on `http`, Chrome does not send the cookie (tried).

## The shared CI

Pull request 2 changes `reusable-ci.yml` in `paramorph-studio`, which every repo uses from `main`:

- The .NET job also checks out submodules. Without them `server` cannot be built.
- A new job for Terraform runs `terraform fmt -check`, `terraform validate` and `terraform test`, and counts for `ci / passed`. Today a repo with only Terraform files would be green without any check.
- A new job for repos with a `Dockerfile` builds the container image and starts it once. It counts for `ci / passed` too.
- `dependabot.yml` also covers NuGet, Terraform, Docker and submodules. Today it covers only GitHub's actions. The file is the same in every repo, so the sync has to run in all of them. The pull request shows what Dependabot does in a repo that has none of these files.

The nightly check for known holes reads NuGet and npm packages. Terraform providers are not in it.

## Rights

- The server's own account at Google may open the database and read its own secrets. The migration job has a second account with its own secret.
- GitHub Actions signs in to Google for a release without a stored key (Workload Identity Federation), and only from `main`.
- The database has no open address for other networks. Cloud Run reaches it through [Google's own connection](https://docs.cloud.google.com/sql/docs/postgres/connect-run).
- Terraform passes the database passwords on without writing them into its state file.

## Order of the rollout

1. The owner says yes to the cost, buys the domain, and opens the Google Cloud project with a payment method.
2. A budget alert at $15 a month, which only warns, and a closed storage bucket for Terraform's state file.
3. The app without sign-in and the privacy page go to `<domain>`. Google wants to see both in step 5.
4. Database, secrets, and the service for the server with Google's sample image. The setup makes the database passwords and the certificate itself. The owner runs the SQL file for the two [database users](database.md#database-users) in Cloud SQL Studio.
5. The DNS record for `api.<domain>`, then Resend, Google and GitHub. The owner puts those three secrets into Secret Manager.
6. The first release runs the migrations and puts our server in place of the sample image. Before step 5 it could not start, because settings would be missing.
7. The checks by hand from [Tests](tests.md#by-hand-once-it-is-online), with an app that only the owner knows.
8. The app is built with the server's address, and the sign-in appears.

Before step 4 the owner sees the output of `terraform plan`, which lists everything that would be made.

The way back: build the app without the server's address, and the sign-in is gone while drawing goes on. The server goes back to its last release. The database stays.

## How it is tested

The Terraform job in CI works with fake providers, so without an account at Google. [Tests](tests.md#paramorph-infra) names what has to fail.

## What can go wrong

- The first visitor after a quiet time waits some seconds until the server has started. The app opens at once, only the sign-in state comes later.
- More visitors than expected. At most two copies run, and the rest wait or get an error. Drawing goes on.
- Somebody leaves the setup and forgets the database. It costs money also without visitors, so the README of `infra` says how to switch it all off.
