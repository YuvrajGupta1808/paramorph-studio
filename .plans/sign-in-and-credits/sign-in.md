# Sign-in

ASP.NET Core Identity stores the accounts, hashes the passwords, makes the links in emails and issues the cookie. `paramorph-identity` adds the routes and the rules below, and no password or session code of its own.

Facts about .NET marked "tried" come from a small test program with the .NET 10 packages on 2027-01-01.

## Today

No sign-in exists. `identity` and `server` hold no code, and the app has no accounts.

## Why not the ready-made routes

Identity brings a set of routes, [`MapIdentityApi`](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/identity-api-authorization?view=aspnetcore-10.0). It has none for Google, GitHub or signing out, and its sign-up passes on the error for an address that is taken. So `identity` has thin routes of its own, which call Identity's `UserManager` and `SignInManager`.

## Parts

| Part | What it is |
| --- | --- |
| `AccountRoutes`, `ExternalSignInRoutes`, `SessionRoutes` | Read the request, call one service, shape the answer |
| `EmailSignUpService` | Sign up and confirm the address |
| `ExternalSignInService` | Decides what happens after Google or GitHub |
| `PasswordResetService` | Forgotten password |
| `SignInService` | Email and password, sign out |
| `IAccountEmailSender` | Sends the emails. In tests a fake, on one computer a writer to the log, online the email service |

## Sign up with email

1. The person types an address and a password of at least 15 characters.
2. The server stores the account as not confirmed and sends a link that works for 3 hours.
3. The link opens the app, which asks for the password once more.
4. When link and password fit, the address counts as confirmed and the person is signed in.

Step 3 stops an attack. Somebody could sign up with another person's address and wait until that person clicks the link. Without the password the link does nothing.

| The address already | What happens |
| --- | --- |
| has an account that is not confirmed | The new password replaces the old one, which makes older links useless. A new link is sent |
| has a confirmed account | Nothing changes. The email says that the account exists, and how it signs in |

The page shows "Check your email" in every case, so it tells nobody which addresses have an account.

## Sign in with email

The answer to every failed try is the same: wrong password, unknown address, address not confirmed, or paused. Tried: Identity answers `NotAllowed` for an address that is not confirmed before it looks at the password. Passing that on would reveal the account, so the service returns one result for all of them. It also runs the password check against a fixed value when Identity stops early, so that each case takes equally long.

After 5 wrong passwords the password sign-in pauses for 5 minutes. Both are the [defaults of Identity](https://learn.microsoft.com/en-us/aspnet/core/security/authentication/identity-configuration?view=aspnetcore-10.0).

## Forgotten password

The page always answers "If this address has an account, we send a link". The link works for 3 hours and once.

- A new password signs the person out everywhere, confirms the address and ends a pause. Tried: Identity does the first by itself but leaves the pause, so the service ends it.
- An account that only uses Google or GitHub gets an email that says so, and no link.

## Google and GitHub

Google comes from Microsoft's package `Microsoft.AspNetCore.Authentication.Google`. GitHub comes from `AspNet.Security.OAuth.GitHub`, which is from the community, in its version for .NET 10.

- An account is tied to the fixed ID that [Google (`sub`)](https://developers.google.com/identity/openid-connect/openid-connect) or [GitHub (`id`)](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/best-practices-for-creating-an-oauth-app) gives the person, never to the address, which can change.
- Only a confirmed address counts. The GitHub package takes the primary address [without looking at `verified`](https://github.com/aspnet-contrib/AspNet.Security.OAuth.Providers/blob/dev/src/AspNet.Security.OAuth.GitHub/GitHubAuthenticationHandler.cs), so the service reads GitHub's list of addresses itself. Google's `email_verified` is read as well. Without a confirmed address, the sign-in ends with a message.
- Google is asked for `openid` and `email` only, without the name and picture that its package also asks for (tried). GitHub is asked for `user:email` only. PKCE, a protection for the way back, is off in the GitHub package (tried) and is switched on.
- The keys that Google and GitHub hand out for a person are used once and not stored.

It opens in a small window. The drawing stays open behind it, because leaving the page would lose unsaved work (ACC-7). The small window ends on a page of the app that passes on one of four fixed results and closes.

| Google or GitHub returns | What happens |
| --- | --- |
| an ID that is known | Signed in, also while the password is paused. Tried: Identity blocks this as well, so the service ends the pause first |
| a new ID with a new address | A new account, confirmed at once |
| a new ID with the address of an account that is not confirmed | That account is confirmed, its password is removed, and the person is signed in |
| a new ID with the address of a confirmed account | Not signed in. The screen says how the account signs in, and that Google or GitHub can be connected after that |

## Connecting a second way in

The app never connects accounts by itself because two addresses are equal. A person signs in first, then presses "Connect Google" or "Connect GitHub" under Account. This is the only way to connect, and Identity checks that the person who started it is the one who comes back. An email tells the owner of the account.

A way in can be removed there too, except the last one.

## Signing out

- "Sign out" removes the cookie from this browser.
- "Sign out everywhere" changes the account's security stamp. The server compares it on every request, so all other browsers are out with their next request. The default would be 30 minutes (tried).
- A session ends 14 days after the sign-in, also when it is used daily.

## What can go wrong

- The email service is down. The server tries twice, 5 seconds each, and writes the failure to the log with the account's ID. The page offers "Send it again". Google and GitHub still work.
- Google or GitHub is down. The small window shows a message, and the other ways still work.
- The browser blocks the small window. The app says so and asks to allow it.
- Somebody loses access to the mailbox and the password. Only the staff can help, and without tools that means the owner.
