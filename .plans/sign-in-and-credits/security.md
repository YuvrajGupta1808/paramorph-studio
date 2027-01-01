# Security

The server is open to the whole internet, and its code is public. So every rule here holds also against somebody who has read it. "Tried" means the same as in [Sign-in](sign-in.md).

## Guessing and flooding

| What | Limit | Counted in |
| --- | --- | --- |
| Wrong passwords for one account | 5, then 5 minutes pause | The database, by Identity |
| Password checks for one address at the same time | 1. Three more wait, the rest get `429`, also for an unknown address ([rules](sign-in.md#sign-in-with-email)) | The server's memory |
| Sign-in tries from one visitor | 10 a minute | The server's memory |
| New accounts from one visitor, in any of the three ways | 10 an hour | The server's memory |
| Emails that one visitor causes | 10 a day | The server's memory |
| All requests from one visitor | 120 a minute | The server's memory |
| Links to one account | 3 an hour and 10 a day | The table `email_sends` |
| Links for sign-up, all together | 50 a day | The table `email_sends` |
| Links for a forgotten password, all together | 30 a day | The table `email_sends` |

- ASP.NET Core's own rate limiter does the counting in memory. Each copy of the server [counts alone](https://learn.microsoft.com/en-us/aspnet/core/performance/rate-limit?view=aspnetcore-10.0), and a copy that stops forgets. So these limits only slow somebody down. Those in the database hold, because [counting and adding are one step](database.md#tables).
- Warnings, such as "GitHub was connected", have no limit for an account. Otherwise three requested links would silence them. The remaining 20 of the 100 free emails a day are for them.
- The owner gets a message from Google Cloud when a daily limit is used up.
- At an office or a school many people can look like one visitor. The message for `429` on sign-up says to try later.

## The address of a visitor

- It comes from the last entry of `X-Forwarded-For`, which Google is expected to add. None of Google's pages that were read says so for Cloud Run, so the rollout checks it with a faked header. Earlier entries can be faked. With a load balancer it is [the second to last](https://docs.cloud.google.com/load-balancing/docs/https#x-forwarded-for_header).
- The server also reads `X-Forwarded-Proto`. Without it .NET takes the request for plain HTTP, and the sign-in fails (tried). Both need .NET's lists of known proxies to be emptied, because Google's addresses change.
- For IPv6 only the first 64 bits count. One ordinary line has all addresses behind them.

## Passwords

- At least 15 characters, as [NIST asks](https://pages.nist.gov/800-63-4/sp800-63b.html) when a password is the only check, and no rules about signs or digits. The person's own address is refused, and so is a password on a public list of common ones. The pull request names the list, its license and its size.
- Identity hashes them with PBKDF2. Its default of 100,000 rounds (tried) is raised to the [220,000 that OWASP names](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). That is a setting of Identity.
- A password is never in a log, an email or an answer.

## Nobody learns who has an account

Sign-in, sign-up and reset give the same answer for a known and an unknown address. A failed sign-in answers after 1 second at the earliest, and the two routes that send links after 2 seconds, so that the time reveals nothing either. When the email service or the database needs longer than that, a difference can show. That is accepted.

## Cookies

| Setting | Session cookie |
| --- | --- |
| Name | `__Host-paramorph-session`. A browser accepts this prefix only for a secure cookie of exactly this server |
| `HttpOnly` | On: scripts in the page cannot read it |
| `Secure` | On: only over HTTPS |
| `SameSite` | `Lax`: requests from other sites come without it |
| Ends | 14 days after the sign-in, without being extended |

- The server makes a new cookie at each sign-in and takes over nothing from before. So nobody can slip a prepared session to somebody.
- The cookie holds the account's ID and its security stamp, sealed by the framework. The server compares the stamp on every request and does not send the cookie again.
- The cookie for the anti-forgery token has the `__Host-` prefix too.
- **A known limit:** "Sign out" removes the cookie from the browser. A copy that somebody stole before would still work until it ends, or until "Sign out everywhere" or a new password. Closing this needs a session store of our own, which this plan leaves out because no home-made session code was asked for. `HttpOnly` and `Secure` make such a theft hard.

## Requests from other sites

Three checks, so that no single one carries it all:

1. `SameSite=Lax` on the cookie.
2. ASP.NET Core's anti-forgery token on every request that changes something, in the header `X-CSRF-TOKEN` or in the form. The framework's own switch lets JSON and `DELETE` requests through without it (tried). So one filter for all routes calls `ValidateRequestAsync`. This also holds before the sign-in.
3. The `Origin` of such a request has to be the app's address. Cross-origin reading is allowed for that one address only.

The start of Google and GitHub is such a request too. Otherwise a foreign page could connect its own GitHub account to somebody's account.

## Google and GitHub

- The framework protects the way there and back with `state` and PKCE.
- The addresses to return to are fixed, and registered exactly.
- Accounts are never connected only because the addresses are equal.

## People see only their own things

- Every query for an account's data uses the ID from the session.
- Routes are closed unless they are opened by name. A test goes through all routes and compares the open ones with the list in [API](api.md#routes).
- For later data such as projects, an address of somebody else's project answers `404`, the same as one that does not exist (ACC-5).

## The page itself

- `firebase.json` in `paramorph-app` sets a Content Security Policy, and forbids other sites to show the app inside their page.
- The text tool loads `opentype.js` from another address today, and the policy would block it (tried). Pull request 8 makes it a package of the app, in the same version.
- Scripts may come only from the app's own address: `script-src 'self' 'unsafe-eval'`. The second part is needed today, because the geometry engine builds functions from text. Without it the app does not start (tried). Foreign scripts and scripts written into the page stay blocked.
- A stricter policy needs a new build of the engine. That is a pull request of its own and not part of this plan.
- No plugin can be loaded once sign-in is online ([README](README.md#before-the-public-can-sign-up)).

## Secrets, logs and updates

- Secrets are only in Secret Manager, and on one computer in an ignored `.env`. A leaked one is replaced at its provider.
- The server's log holds account IDs, the kind of event and the result. It holds no address, password, token, cookie or body.
- Logged for each account: sign-in, failed sign-in, pause, new password, connected or removed way in, sign-out everywhere, deletion.
- Google writes a log of all requests by itself, with the visitor's internet address and the full web address. The setup leaves out the two addresses to which Google and GitHub return, because they hold a code. The rest is kept 30 days, and the privacy page says so.
- An email tells the person about a new password and a connected or removed way in.
- [Updates](infra.md#the-shared-ci) come through Dependabot.

## What stays open

- Robots can sign up with real mailboxes. The limits slow them down. A puzzle at sign-up, such as a captcha, comes only when it happens.
- Somebody with many internet addresses can use up the day's emails. Google and GitHub still work then.
- There is no second step at sign-in. Google and GitHub accounts can have their own.
- Somebody who controls a person's mailbox can set a new password. That is so wherever a reset goes by email.
