# Database

PostgreSQL, in a schema of its own named `identity`. `paramorph-identity` holds the tables and their migrations, and `paramorph-server` is the only program that connects. Names are `snake_case` and plural, which needs a mapping because Identity's own names differ.

## Today

No database exists, so no old data has to be moved.

## Tables

| Table | Columns | Rules |
| --- | --- | --- |
| `account_claims` | Identity's own | Stays empty. Identity expects it |
| `account_tokens` | Identity's own | Stays empty. Identity expects it |
| `accounts` | `id` (UUID), `email`, `normalized_email`, `user_name`, `normalized_user_name`, `is_email_confirmed`, `password_hash` (empty for Google or GitHub only), `security_stamp`, `concurrency_stamp`, `access_failed_count`, `is_lockout_enabled`, `lockout_ends_at`, `created_at` | `normalized_email` is unique. The user name is the address. Identity's columns for a phone and a second step are left out |
| `credit_accounts` | `account_id`, `credits_granted`, `credits_used` | One row for each account, made in the same transaction. The database refuses `credits_used` below 0 or above `credits_granted` |
| `credit_uses` | `request_id`, `account_id`, `used_at`, `returned_at` | `request_id` is the key |
| `data_protection_keys` | Framework's own | The keys that seal cookies and links, themselves sealed with a certificate |
| `email_sends` | `id`, `account_id`, `kind`, `sent_at` | Counts emails for the [limits](security.md#guessing-and-flooding). Rows older than 2 days are removed when a new one is written |
| `external_logins` | `provider`, `provider_key`, `account_id` | Provider and key together are the key, so one Google account opens one Paramorph account |

Every `account_id` points to `accounts` and is removed with it. ACC-8 then deletes one row, and everything here goes with it.

Nothing else is stored: no name, no picture, no internet address, and no key for the person's Google or GitHub account.

## Two database users

| User | May |
| --- | --- |
| `server_app` | Read, add, change and delete rows in these tables |
| `server_migrations` | Change the tables. Used only while a release runs the migrations |

## Migrations

- Entity Framework Core writes them, and they are in git. A merged migration is never edited.
- A release runs them before the new version starts. When one fails, the release stops and the old version stays.
- A change that the old version cannot work with is split over two releases: first add, later remove. So the way back (REL-6) stays open.
- All access goes through Entity Framework Core, which passes values as parameters.

## What can go wrong

- The database is full or away. Sign-in and AI answer `503`. Drawing, opening and saving files on the person's computer go on.
- The certificate for the keys is lost. Everybody has to sign in again, and open links stop working. Passwords and accounts are not affected.
- Somebody deletes the wrong rows. Google's daily backup brings back the state of the day before.
