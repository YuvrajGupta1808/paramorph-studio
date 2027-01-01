# API

All routes are in `paramorph-identity` and run inside `paramorph-server`. The app calls them at `https://api.<domain>`. No caller exists yet, so nothing breaks.

## Rules for every route

- A route needs a signed-in person unless the table says "Everybody". A new route without a setting is closed.
- The account always comes from the session. No route takes an account ID to say whose data it returns.
- A request that changes something needs the CSRF token and has to come from the app's own address ([Security](security.md#requests-from-other-sites)).
- Bodies are JSON of at most 16 KB, except the two that open the small window and send a form. Unknown fields, an address over 254 characters and a password over 128 characters are refused with `400`.
- Errors use the standard form `application/problem+json` with a fixed `code`. They never hold an exception, a query or a path.
- Too many requests: `429` with `Retry-After`.

## Routes

| Method and path | Who | Does | Answers |
| --- | --- | --- | --- |
| `POST /api/accounts` | Everybody | Sign up with `email` and `password` | `202`, `400` for a password that is too short or too common |
| `POST /api/email-confirmation-links` | Everybody | Sends the link again to `email` | `202` |
| `POST /api/email-confirmations` | Everybody | Confirms with `accountId`, `token` and `password`, and signs in | `204` and the cookie, `400` `link-not-valid` |
| `POST /api/external-logins` | Signed in | Form: connects `provider` in the small window | `302` to Google or GitHub |
| `DELETE /api/external-logins/{provider}` | Signed in | Removes this way in | `204`, `409` `last-way-in` |
| `POST /api/external-sign-ins` | Everybody | Form: signs in with `provider` in the small window | `302` to Google or GitHub |
| `GET /api/external-sign-ins/result` | Everybody | The step after Google or GitHub | `302` to the app's closing page |
| `POST /api/password-reset-links` | Everybody | Sends a link to `email` | `202` |
| `POST /api/password-resets` | Everybody | Sets a new password with `accountId`, `token` and `password` | `204`, `400` `link-not-valid` |
| `POST /api/sessions` | Everybody | Signs in with `email` and `password` | `204` and the cookie, `401` `sign-in-failed` |
| `DELETE /api/sessions` | Signed in | Signs out everywhere | `204` |
| `GET /api/sessions/current`, `DELETE /api/sessions/current` | Everybody | Reads the state, or signs out here | `200` as below, `204` |

The three routes with `202` answer the same for every address. When the day's emails are used up, they answer `503` `email-paused` to everybody.

Google and GitHub return to `/api/external-sign-ins/google/callback` and `/api/external-sign-ins/github/callback`. The framework answers these two. `/health` tells Google Cloud that the program runs, and says nothing else.

`provider` is `github` or `google`. Anything else is `400`.

## The state of the session

The app asks for it at the start, and again after each sign-in and sign-out.

```json
{
    "account": {
        "creditsGranted": 20,
        "creditsLeft": 18,
        "email": "ada@example.invalid",
        "signInMethods": ["google", "password"]
    },
    "csrfToken": "test-token-not-real",
    "staffContactEmail": "staff@example.invalid"
}
```

Without a sign-in, `account` and `staffContactEmail` are `null`. This is a `200` and not an error, because drawing without an account is normal.

## The closing page of the small window

The server sends the window to `https://<app>/signed-in.html#result=<result>`. The result is one of `connected`, `failed`, `link-needed`, `no-verified-email` or `signed-in`. `link-needed` also names the ways in of that account, which is safe because the person has just proved that the address is theirs. The page passes the result to the open app through a `BroadcastChannel`, which reaches only pages of the same address.

The address of the app comes from a setting and never from the request, so nobody can send a person elsewhere.

## Links in emails

They open the app, as `https://<app>/#confirm-email?...` and `https://<app>/#reset-password?...`. A browser does not send the part after `#` to any server, so the token is in no log.
