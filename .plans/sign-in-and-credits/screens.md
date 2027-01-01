# Screens

They are built in `paramorph-app`, with the colors, buttons and fields that the app has today. The pictures are mock-ups: the real app of 2026-12-25 with the planned parts drawn on top. The blue sign is a stand-in until Paramorph has its own (BASE-9). The chat in them is an example, because the AI does not exist yet.

## Login

![Login page](pictures/1-login.png)

- It covers the left side, and the drawing stays open behind it.
- "Sign in" in the top bar opens it, and so does the AI panel of a visitor.
- A failed try says: "That did not work. Check your email and password. New here? Open the link in our email first. After 5 wrong passwords, sign-in with a password pauses for 5 minutes."
- After the sign-in the page closes and the person is back in the drawing.

## Sign up

![Sign up](pictures/2-sign-up.png)

- The password needs at least 15 characters and no special signs. A password manager can fill it in.
- "Create account" always leads to "Check your email".
- The privacy page is linked here.

## The credit count

![The credit count in the app](pictures/3-credits.png)

- The top bar shows the credits that are left. The AI panel shows them with the total.
- The button to send says what it costs.
- Until the AI exists, the app shows only the count in the top bar. The panel with the send button comes with the AI plan.
- When the server does not answer, the top bar shows "Offline" and no number.

## Out of credits

![Out of credits](pictures/4-out-of-credits.png)

- The count turns orange, and the AI panel says what happened, what still works, and whom to contact.
- "Write an email" opens the person's email program with the staff's address.
- Everything else in the app stays as it is.

## The small screens

![Confirm the email, forgotten password, account exists](pictures/5-other-sign-in-screens.png)

- Confirm: the link in the email opens "Type your password to finish".
- Forgotten password: the link opens a page for the new password, then the login page.
- Account exists: appears when Google or GitHub gives an address that already has an account.

## Account

The round sign in the top bar opens a small menu: the email address, the ways to sign in with "Connect" or "Remove", "Sign out" and "Sign out everywhere". It uses the app's existing menu style and has no picture here.

## The app's code

- A new package `packages/account` holds the screens and one client for the API. The other packages do not know the server.
- Every call has a time limit of 10 seconds. Only reading the state is tried again, twice.
- The server's address comes in when the app is built, as `PARAMORPH_API_URL`. Without it the app shows no sign-in at all and works as today. So the code can be merged before anything is online, and a person who runs the app alone is not asked to sign in.
- The CSRF token stays in memory. The app stores nothing about the account in the browser.
- The app's source stays under AGPL. The API client is new code in `app` and takes nothing from `identity`.

## For every screen

- It works with the keyboard alone, and each field has a label that a screen reader reads.
- A message is text, not only a color.
- It works in the light and the dark theme, and from a width of 360 pixels.

## What can go wrong

- A person closes the small window of Google or GitHub. The login page waits at most 5 minutes and can be used again at once.
- The session ends during work. The next AI request shows the login page, and the drawing stays.
