# API

All routes are in `paramorph-identity` and run inside `paramorph-server`. The app calls them at `https://api.<domain>`. No caller exists yet, so nothing breaks.

## Rules for every route

- A route needs a signed-in person unless the table says "Everybody". A new route without a setting is closed.
- The account always comes from the session. No route takes an account ID.
- A request that changes something needs the CSRF token and has to come from the app's own address ([Security](security.md#requests-from-other-sites)). Otherwise it gets `403` `request-not-trusted`. The app then reads the state again and tries once more, because a sign-in in another tab makes the old token invalid.
- Bodies are JSON of at most 16 KB, except the two that open the small window and send a form. Unknown fields, an address over 254 characters and a password over 128 characters are refused with `400`.
- The two routes that open the small window never answer with JSON, because the app cannot read that window. Each refusal is a `302` to the [closing page](#the-closing-page-of-the-small-window), also for a missing token, too many requests and a database that is away.
- Errors of all other routes use the standard form `application/problem+json` with a fixed `code`. They never hold an exception, a query or a path.
- Too many requests: `429` with `Retry-After`. The database is away: `503`.

## Routes

| Method and path | Who | Does | Answers |
| --- | --- | --- | --- |
| `POST /api/accounts` | Everybody | Sign up: sends a link to `email` | `202` |
| `DELETE /api/accounts/current` | Signed in | Deletes the account | `204`, `403` `sign-in-again` |
| `POST /api/external-logins` | Signed in | Form: connects `provider` in the small window | `302` to Google or GitHub, or to the closing page |
| `DELETE /api/external-logins/{provider}` | Signed in | Removes this way in | `204`, `403` `sign-in-again`, `409` `last-way-in` |
| `POST /api/external-sign-ins` | Everybody | Form: signs in with `provider` in the small window | `302` to Google or GitHub, or to the closing page |
| `GET /api/external-sign-ins/result` | Everybody | The step after Google or GitHub | `302` to the app's closing page |
| `POST /api/password-reset-links` | Everybody | Forgotten password: sends a link to `email` | `202` |
| `POST /api/password-resets` | Everybody | Sets the first or a new password with `email`, `token` and `password`, and signs in | `204` and the cookie, `400` `link-not-valid` or `password-not-allowed` |
| `POST /api/sessions` | Everybody | Signs in with `email` and `password` | `204` and the cookie, `401` `sign-in-failed` |
| `DELETE /api/sessions` | Signed in | Signs out everywhere | `204` |
| `GET /api/sessions/current` | Everybody | Reads the state | `200` as below |
| `DELETE /api/sessions/current` | Everybody | Signs out here | `204` |

The two routes with `202` answer the same for every address. That also holds when an account has had its emails for the hour. When the day's emails of this kind are used up, they answer `503` `email-paused` to everybody.

Google and GitHub return to `/api/external-sign-ins/google/callback` and `/api/external-sign-ins/github/callback`. The framework answers these two. `/health` tells Google Cloud that the program runs, and says nothing else.

`provider` is `github` or `google`. Anything else is `400`, and in the small window `failed`.

## The state of the session

The app asks for it at the start, after each sign-in and sign-out, and when its tab comes back to the front.

```json
{
    "account": {
        "creditsGranted": 20,
        "creditsLeft": 18,
        "email": "ada@example.invalid",
        "signInMethods": ["google", "password"]
    },
    "creditsForNewAccount": 20,
    "csrfToken": "test-token-not-real",
    "staffContactEmail": "staff@example.invalid"
}
```

Without a sign-in, `account` is `null`. This is a `200` and not an error, because drawing without an account is normal.

## The closing page of the small window

The server sends the window to `https://<domain>/signed-in.html#result=<result>`. The page passes the result to the open app through a `BroadcastChannel`, which reaches only pages of the same address.

| Result | Meaning |
| --- | --- |
| `already-used` | This Google or GitHub account opens another Paramorph account |
| `connected` | The new way in is connected |
| `failed` | Cancelled, or Google or GitHub did not answer |
| `link-needed` | The address has an account. Its ways in are named, because Google or GitHub vouches for the address |
| `no-verified-email` | No confirmed address came back |
| `request-not-trusted` | The CSRF token is old. The app reads the state again and asks the person to press the button once more |
| `sign-in-again` | The sign-in is older than 10 minutes |
| `signed-in` | Done |
| `too-many-requests` | A limit is reached |
| `unavailable` | The database is away |

With `link-needed` the address is `#result=link-needed&methods=google,password`. The app accepts only `github`, `google` and `password` there.

Anybody can make a link to this page. So the app accepts only these results, only while it waits for one, and then asks the server for the state. The address of the app comes from a setting and never from the request.

## Links in emails

They open the app, as `https://<domain>/#choose-password?...` with the address and the token. A browser does not send the part after `#` to any server, and the app removes it from the address bar after reading it. The email service keeps the emails it sent for some time, and with them the links. They work once and for 3 hours, and its counting of clicks stays off.
