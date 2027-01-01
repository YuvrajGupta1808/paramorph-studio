# Database

PostgreSQL 17, the same version on one computer, in the tests and at Google. The tables are in a schema of their own named `identity`. `paramorph-identity` holds them and their migrations, and `paramorph-server` is the only program that connects. Names are `snake_case` and plural, which needs a mapping because Identity's own names differ. Tried: Identity works with other names.

## Today

No database exists, so no old data has to be moved.

## Tables

| Table | Columns | Rules |
| --- | --- | --- |
| `account_claims` | Identity's own | Stays empty. Identity expects it |
| `account_tokens` | Identity's own | Stays empty. Identity expects it |
| `accounts` | `id` (UUID), `email`, `normalized_email`, `user_name`, `normalized_user_name`, `is_email_confirmed`, `password_hash` (empty without a password), `security_stamp`, `concurrency_stamp`, `access_failed_count`, `is_lockout_enabled`, `lockout_ends_at`, `created_at` | `normalized_email` is unique. The user name is the ID as text. Identity's columns for a phone and a second step are left out |
| `credit_accounts` | `account_id`, `credits_granted`, `credits_used` | One row for each account, made in the same transaction. The database refuses `credits_used` below 0 or above `credits_granted` |
| `credit_uses` | `request_id`, `account_id`, `used_at`, `returned_at` | `request_id` is the key |
| `data_protection_keys` | Framework's own | The keys that seal cookies and links, themselves sealed with a certificate |
| `email_sends` | `id`, `account_id` (empty once the account is deleted), `kind`, `sent_at` | Counts emails for the [limits](security.md#guessing-and-flooding). Counting and adding happen in one transaction that holds a PostgreSQL advisory lock |
| `external_logins` | `provider`, `provider_key`, `account_id` | Provider and key together are the key, so one Google account opens one Paramorph account |

Every `account_id` points to `accounts`, and its row is removed with the account. So deleting an account deletes one row, and everything here goes with it. Only the rows in `email_sends` stay, without the account's ID. Otherwise a deletion would give its emails back to the day's total (tried). Without the lock, 40 requests at once got up to 30 emails past a limit of 5 (tried).

Nothing else is stored: no name, no picture, no internet address, and no key for the person's Google or GitHub account.

Each new sign-up also removes accounts that were not confirmed within 7 days and got no link in the last day, and rows in `email_sends` older than 2 days. So no timer is needed.

## Database users

| User | May | Used by |
| --- | --- | --- |
| `server_app` | Read, add, change and delete rows in these tables | The server |
| `server_migrations` | Change the tables | The release, while it runs the migrations |
| The administrator that Google makes | Everything | The owner, to raise somebody's credits |

`identity` holds the SQL file that makes the two `server_` users, the schema and the rights. The integration tests and the database on one computer use the same file. At Google the owner runs it once as the administrator. A user made the usual way at Google gets [administrator rights](https://docs.cloud.google.com/sql/docs/postgres/users).

Each copy of the server opens at most 5 connections. The smallest database allows 25, the default would be 100, and during a release four copies can run.

## Migrations

- Entity Framework Core writes them, and they are in git. A merged migration is never edited.
- The table in which Entity Framework notes them is in the schema `identity` too. In `public`, its default, `server_migrations` may not write (tried).
- A release runs them before the new version starts. When one fails, the release stops and the old version stays.
- A change that the old version cannot work with is split over two releases: first add, later remove. So the way back (REL-6) stays open.
- All access goes through Entity Framework Core, which passes values as parameters.

## What can go wrong

- The database is full or away. Sign-in and credits answer `503`. Drawing, opening and saving files on the person's computer go on.
- Two sign-ups with the same address arrive together. The database refuses the second row, and the service treats it as "exists". Without that, 80 of 120 tries ended in a server error (tried).
- The database writes a refused address into its own log (tried). The setting `log_error_verbosity = terse` stops that.
- The certificate for the keys is lost. Everybody has to sign in again, and open links stop working. Passwords and accounts are not affected.
- Somebody deletes the wrong rows. Google's daily backup brings back the state of the day before.
