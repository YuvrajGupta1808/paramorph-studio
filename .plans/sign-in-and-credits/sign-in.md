# Sign-in

ASP.NET Core Identity stores the accounts, hashes the passwords, makes the links in emails and issues the cookie. `paramorph-identity` adds the routes and the rules below, and no password or session code of its own.

Facts marked "tried" come from small test programs with the .NET 10 packages and PostgreSQL 14 on 2027-01-01.

## Today

No sign-in exists. `identity` and `server` hold no code, and the app has no accounts.

## Why not the ready-made routes

Identity brings a set of routes, [`MapIdentityApi`](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/identity-api-authorization?view=aspnetcore-10.0). It has none for Google, GitHub or signing out, and its sign-up passes on the error for an address that is taken. So `identity` has thin routes of its own, which call Identity's `UserManager` and `SignInManager`.

## Parts

| Part | What it is |
| --- | --- |
| `AccountRoutes`, `ExternalSignInRoutes`, `SessionRoutes` | Read the request, call one service, shape the answer |
| `AccountDeletionService` | Deletes an account |
| `CreditRepository`, `EmailSendRepository` | The only code of ours that talks to the database. Accounts go through Identity's own store |
| `ExternalSignInService` | Decides what happens after Google or GitHub |
| `PasswordLinkService` | Sign up and forgotten password: sends the link and sets the password |
| `SignInService` | Email and password, sign out |
| `IAccountEmailSender` | Sends the emails: the email service online, the log on one computer, a fake in tests |

## Sign up with email

1. The person types an address. The server stores the account without a password and not confirmed.
2. The server sends a link that works for 3 hours and once.
3. The link opens the page "Choose a password", which names the address.
4. Saving the password confirms the address and signs the person in.

It is Identity's link for a new password. Tried: it sets a first password too, works once, and a second request does not harm the first link.

The password comes last for a reason. If it came first, a stranger could sign up with somebody else's address and wait for that person to click the link. The stranger's password would then open the account.

The page shows "Check your email" in every case, so it tells nobody which addresses have an account. When the address already has one, the email says so and how it signs in.

- An address counts only if .NET's `MailAddress` reads it and finds nothing but the address in it. Identity's own rule refuses real addresses such as `o'brien@example.com` (tried), so the internal user name is the account's ID.
- Only addresses of plain ASCII characters count, also those from Google and GitHub. Identity turns `ſ` into `S`, so `maſſey@example.com` and `massey@example.com` would be one account (tried).
- A link always goes to the address that is stored in the account, never to the typed one.
- Two sign-ups at the same moment make one account, and both get the same answer.
- An account that is not confirmed is deleted after 7 days, but not within a day of its last link.

## Sign in with email

Every failed try gets the same answer: wrong password, unknown address, not confirmed, or paused. Tried: Identity answers `NotAllowed` for an address that is not confirmed before it looks at the password. Passing that on would reveal the account.

After 5 wrong passwords the password sign-in pauses for 5 minutes. Both are the [defaults of Identity](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/identity-configuration?view=aspnetcore-10.0). Alone they do not hold against many tries at the same moment: with 50 at once, at least 136 passwords were checked before the pause (tried). So the service checks one password at a time for each address, with .NET's `PartitionedRateLimiter`. Tried: then exactly 5 are checked, and at most 10 with two copies of the server.

Three rules make that hold:

- The key is the address after Identity's normalizing. With the address as typed, upper and lower case got around it, and 50 of 50 were checked (tried).
- The account is read from the database only after the turn has come. When it was read before, 50 of 50 were checked too (tried).
- Every turn lasts 0.5 seconds, also for an address that is unknown, not confirmed or paused. Three more may wait, and the rest get `429`. Otherwise the waiting line shows who has an account (tried).

## Forgotten password

The page always answers "If this address has an account, we send a link". The link opens the same page as at sign-up.

- A new password confirms the address, ends a pause, signs the person out everywhere else and signs in here. So it also helps while somebody keeps the account paused.
- An account that so far only used Google or GitHub gets a link too. Otherwise a lost Google account would lock the person out.
- The page then lists the connected ways in, so a strange one is noticed.

## Google and GitHub

Google comes from Microsoft's package `Microsoft.AspNetCore.Authentication.Google`. GitHub comes from `AspNet.Security.OAuth.GitHub`, which is from the community, in its version for .NET 10.

- An account is tied to the fixed ID that [Google (`sub`)](https://developers.google.com/identity/openid-connect/openid-connect) or [GitHub (`id`)](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/best-practices-for-creating-an-oauth-app) gives the person, never to the address, which can change.
- Only a confirmed address counts. The GitHub package takes the primary address [without looking at `verified`](https://github.com/aspnet-contrib/AspNet.Security.OAuth.Providers/blob/dev/src/AspNet.Security.OAuth.GitHub/GitHubAuthenticationHandler.cs), so the service reads GitHub's list of addresses itself. Google's `email_verified` is read as well.
- Google is asked for `openid` and `email` only, without the name and picture that its package also asks for (tried). GitHub is asked for `user:email` only. PKCE, a protection for the way back, is off in the GitHub package (tried) and is switched on.
- The keys that Google and GitHub hand out for a person are used once and not stored. Each call to them has a time limit of 10 seconds.

It opens in a small window. The drawing stays open behind it, because leaving the page would lose unsaved work (ACC-7). The window ends on a page of the app that passes on one of the [fixed results](api.md#the-closing-page-of-the-small-window) and closes.

| Google or GitHub returns | What happens |
| --- | --- |
| an ID that is known | Signed in, also while the password is paused. Tried: Identity blocks this as well, so the service ends the pause first |
| a new ID with a new address | A new account, confirmed at once |
| a new ID with the address of an account that is not confirmed | That account is confirmed, and the person is signed in. It has no password yet |
| a new ID with the address of a confirmed account | Not signed in. The screen says how the account signs in, and that Google or GitHub can be connected after that |
| no confirmed address | Not signed in, with a message |

## Connecting and removing a way in

The app never connects accounts by itself because two addresses are equal. A person signs in first, then presses "Connect Google" or "Connect GitHub" under Account. Identity checks that the person who started it is the one who comes back.

- A Google or GitHub account that already opens another Paramorph account is not connected, and a message says so.
- A way in can be removed there too, except the last one. Identity then signs out every browser (tried), so the service signs this one in again with the same end date.
- Connecting, removing and deleting the account need a sign-in of the last 10 minutes. Somebody at an unlocked computer cannot do it. The time of the sign-in is the cookie's end date minus 14 days. The cookie's `IssuedUtc` is no use, because each comparison of the stamp sets it to now (tried).
- An email tells the person about each connected or removed way in.

## Signing out

- "Sign out" removes the cookie from this browser. By default .NET sends the cookie again with each answer once the stamp is compared, and a slow answer then undoes the sign-out (tried). The service switches that off.
- "Sign out everywhere" changes the account's security stamp. The server compares it on every request, so all other browsers are out with their next request. The default would be 30 minutes (tried).
- A session ends 14 days after the sign-in, also when it is used daily. Safari may end it after 7 days, which is not tried.

## Deleting the account

Under Account, after a question whether the person is sure. It removes the account and everything in the [tables](database.md#tables) that belongs to it, and signs out everywhere. Projects are added to this by the plan that saves them.

## What can go wrong

- The email service is down. The server tries twice, 5 seconds each, and writes the failure to the log with the account's ID. The page offers "Send it again". Google and GitHub still work.
- Google or GitHub is down. The small window shows a message, and the other ways still work.
- The browser blocks the small window. The app says so and asks to allow it.
- Google refuses to sign people in inside the browser of another app, and LinkedIn may open links in one. The login page then says "Open this page in your own browser". This is checked by hand.
- Somebody loses access to the mailbox and every way in. Only the staff can help, and without tools that means the owner. The staff's address is therefore on the login page too.
