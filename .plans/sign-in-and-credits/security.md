# Security

The server is open to the whole internet, and its code is public. So every rule here holds also against somebody who has read it.

## Guessing and flooding

| What | Limit | Counted by |
| --- | --- | --- |
| Wrong passwords for one account | 5, then 5 minutes pause | Identity, in the database |
| Sign-in tries from one internet address | 10 a minute | The server's memory |
| Sign-ups, new links and resets from one internet address | 5 an hour | The server's memory |
| Emails to one account | 3 an hour | The table `email_sends` |
| Emails in all | 90 a day | The table `email_sends` |
| All requests from one internet address | 120 a minute | The server's memory |

- ASP.NET Core's own rate limiter does the counting in memory. Each copy of the server [counts alone](https://learn.microsoft.com/en-us/aspnet/core/performance/rate-limit?view=aspnetcore-10.0), so with two copies the limit can double.
- The visitor's address comes from the last entry of `X-Forwarded-For`, which Google is expected to add. None of Google's pages that were read says so for Cloud Run. With a load balancer it is [the second to last](https://docs.cloud.google.com/load-balancing/docs/https#x-forwarded-for_header). Earlier entries can be faked. Step 5 of the rollout checks this with a faked header.
- When the 90 emails are used up, the three routes that send emails answer `503` to everybody, and the screen points to Google and GitHub.
- A pause could be used to keep somebody out. Google, GitHub and a password reset still get that person in.

## Passwords

- At least 15 characters, as [NIST asks](https://pages.nist.gov/800-63-4/sp800-63b.html) when a password is the only check, and no rules about signs or digits. Common passwords and the person's own address are refused.
- Identity hashes them with PBKDF2. Its default of 100,000 rounds (tried) is raised to the [220,000 that OWASP names](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). That is a setting of Identity.
- A password is never in a log, an email or an answer.

## Nobody learns who has an account

Sign-in, sign-up and reset give the same answer for a known and an unknown address. The three routes that may send an email answer after 2 seconds at the earliest, so that the time reveals nothing either. When the email service needs longer than that, a difference can show. That is accepted.

## Cookies

| Setting | Session cookie |
| --- | --- |
| Name | `__Host-paramorph-session`. A browser accepts this prefix only for a secure cookie of exactly this server |
| `HttpOnly` | On: scripts in the page cannot read it |
| `Secure` | On: only over HTTPS |
| `SameSite` | `Lax`: requests from other sites come without it |
| Ends | 14 days after the sign-in, without being extended |

- The server makes a new cookie at each sign-in and takes over nothing from before. So nobody can slip a prepared session to somebody.
- The cookie holds the account's ID and its security stamp, sealed by the framework. The server compares the stamp on every request.
- **A known limit:** "Sign out" removes the cookie from the browser. A copy that somebody stole before would still work until it ends, or until "Sign out everywhere" or a new password. Closing this needs a session store of our own, which this plan leaves out because no home-made session code was asked for. `HttpOnly` and `Secure` make such a theft hard.

## Requests from other sites

Three checks, so that no single one carries it all:

1. `SameSite=Lax` on the cookie.
2. ASP.NET Core's anti-forgery token on every request that changes something, in the header `X-CSRF-TOKEN` or in the form. This also holds before the sign-in. The token changes with the sign-in, so the app asks for a new one.
3. The `Origin` of such a request has to be the app's address. Cross-origin reading is allowed for that one address only.

The start of Google and GitHub is such a request too. Otherwise a foreign page could connect its own GitHub account to somebody's account.

## Google and GitHub

- The framework protects the way there and back with `state` and PKCE.
- The addresses to return to are fixed, and registered exactly.
- Accounts are never connected only because the addresses are equal, and the way in of a stranger [never survives](sign-in.md#google-and-github) in an account whose address was not confirmed.

## People see only their own things

- Every query for an account's data uses the ID from the session.
- Routes are closed unless they are opened by name. A test goes through all routes and compares the open ones with the list in [API](api.md#routes).
- For later data such as projects, an address of somebody else's project answers `404`, the same as one that does not exist (ACC-5).

## The page itself

- The app gets a Content Security Policy that allows scripts only from its own address. The geometry engine needs `wasm-unsafe-eval`. Whether the rest of the app runs under it is tried in step 6.
- The app cannot be shown inside another site's page.
- No plugin can be loaded once sign-in is online ([README](README.md#before-the-public-can-sign-up)).

## Secrets, logs and updates

- Secrets are only in Secret Manager, and on one computer in an ignored `.env`. A leaked one is replaced at its provider.
- The log holds account IDs, the kind of event and the result. It holds no address, password, token, cookie or body.
- Logged for each account: sign-in, failed sign-in, pause, new password, connected or removed way in, sign-out everywhere.
- An email tells the person about a new password and a connected or removed way in.
- Dependabot and the nightly check cover the .NET packages and Terraform.

## What stays open

- Robots can sign up with real mailboxes. The limits slow them down. A puzzle at sign-up, such as a captcha, comes only when it happens.
- There is no second step at sign-in. Google and GitHub accounts can have their own.
- Somebody who controls a person's mailbox can set a new password. That is so wherever a reset goes by email.
