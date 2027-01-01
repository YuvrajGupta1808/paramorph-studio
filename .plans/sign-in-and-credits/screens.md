# Screens

They are built in `paramorph-app`, with the colors, buttons and fields that the app has today. The pictures are mock-ups: the real app of 2026-12-25 with the planned parts drawn on top. The blue sign is a stand-in. The screens use the app's own sign (BASE-9). The chat in them is an example of Paramorph's own AI, which does not exist yet.

## Login

![Login page](pictures/1-login.png)

- It covers the left side, and the drawing stays open behind it.
- "Sign in" in the top bar opens it.
- A failed try says: "That did not work. Check your email and password. New here? Open the link in our email first. After 5 wrong passwords, sign-in with a password pauses for 5 minutes."
- After the sign-in the page closes and the person is back in the drawing.
- The staff's address is at the bottom. The picture does not show it.

## Sign up

![Sign up](pictures/2-sign-up.png)

- It asks for the address only. "Send me the link" always leads to "Check your email".
- The link opens a new tab with "Choose a password". It needs at least 15 characters and no special signs, and a password manager can fill it in.
- Then the new tab says "You are signed in. Your drawing is in the other tab." The first tab notices the sign-in by itself, through the `BroadcastChannel` that the small window uses too. Reloading it would lose the drawing.
- The privacy page is linked here.

## The credit count

![The credit count in the app](pictures/3-credits.png)

- The top bar shows the credits that are left. This part is built with this plan.
- The AI panel on the right, with the total and the price of a request, is built with the AI plan.
- Until then the panel that the app has today stays as it is. It gets the line "Uses your own key, not your credits".
- When the server does not answer, the top bar shows "Offline" and no number.

## Out of credits

![Out of credits](pictures/4-out-of-credits.png)

- The count turns orange. A click on it opens the message: what happened, what still works, and whom to contact.
- The AI panel of the AI plan shows the same message, as in the picture.
- "Write an email" opens the person's email program with the staff's address.
- Everything else in the app stays as it is.

## The small screens

![Check your email, choose a password, forgotten password, account exists](pictures/5-other-sign-in-screens.png)

- "Choose a password" is the same page after a sign-up and after a forgotten password. It names the address, so nobody can be sent the link of another account without seeing it.
- "You already have an account" appears when Google or GitHub gives an address that is known. It names the ways in that the [closing page](api.md#the-closing-page-of-the-small-window) passes on.
- "Sign in again" appears when somebody connects or removes a way in, or deletes the account, more than 10 minutes after the sign-in.

## Account

The round sign in the top bar opens a small menu: the email address, the ways to sign in with "Connect" or "Remove", "Sign out", "Sign out everywhere" and "Delete account". It uses the app's existing menu style and has no picture here.

## The privacy page

A plain page at `https://<domain>/privacy.html`, linked from the home page and the sign-up. It names everything in the [tables](database.md#tables), Google, GitHub and the email service, what Google's own logs keep and how long, and how to delete the account.

## The app's code

- A new package `packages/account` holds the screens and one client for the API. The other packages do not know the server. The package gets its row in `packages/README.md`, and its texts go into `packages/i18n`.
- Every call has a time limit of 10 seconds, and of 15 seconds for the two that send an email, because the server may try twice. Only reading the state is tried again, twice.
- The server's address comes in when the app is built, as `PARAMORPH_API_URL`. Without it the app shows no sign-in at all and works as today. So the code can be merged before anything is online, and a person who runs the app alone is not asked to sign in.
- The CSRF token stays in memory. The app stores nothing about the account in the browser.

## For every screen

- It works with the keyboard alone, and each field has a label that a screen reader reads.
- A message is text, not only a color.
- It works in the light and the dark theme, and from a width of 360 pixels.

## What can go wrong

- A person closes the small window of Google or GitHub. The login page waits at most 5 minutes and can be used again at once.
- The session ends during work. The next request to the server shows the login page, and the drawing stays.
