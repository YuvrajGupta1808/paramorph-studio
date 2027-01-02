# Checks across the repos

Each repo tests its own part, as its plan says. What only shows when everything runs together is checked by hand.

## By hand, once it is online

First in the test environment, then in the public one:

- Each way to sign in, with a new person, in Chrome, Firefox and Safari, on a phone, from a link in LinkedIn's app, and in the installed app.
- The email arrives and is not in the spam folder, at Gmail and at Outlook.
- A faked `X-Forwarded-For` does not get around the limit for a visitor.
- `server_app` cannot create a table.
- Google's log holds no requests, and so no address of a person and no code from Google or GitHub.
- The release is taken back to the one before (REL-6).
