# Requirements

What changes in [product-requirements.md](../../docs/product-requirements.md) after the owner's yes, in the first pull request. The file itself is unchanged so far.

## ACC-1 to ACC-10

| ID | Change | New text or reason |
| --- | --- | --- |
| ACC-1 | None | Sign in with Google is already decided. GitHub gets a row of its own, because IDs stay fixed |
| ACC-2 | New text, **Decided**, from Should to Must | "Sign up and sign in with an email address and a password, with a confirmed address and a way to set a new password." Test: "A new person signs up, confirms, signs out, signs in again and lands in the same account. An address that is not confirmed cannot sign in. After a new password the old one no longer works" |
| ACC-3 | None | The plan covers both kinds of sign-out |
| ACC-4 | Clearer test | "A session ends after 14 days, gets a new cookie at each sign-in, and can't be read by scripts on the page. The database holds no readable password. After 5 wrong passwords the next try is refused" |
| ACC-5 | None | It is about projects. The plan applies the same rule to accounts and credits |
| ACC-6 | None | Saving projects has its own plan |
| ACC-7 | None | The plan keeps the drawing open during the sign-in. Saving it to the account comes with ACC-6 |
| ACC-8 | None | It has to be there before the public can sign up. Deleting also removes the credits |
| ACC-9 | Longer test | The page also names the ID from Google or GitHub, the credit count, and the email service that gets the address |
| ACC-10 | None from this plan | [Pull request 60](https://github.com/YuvrajGupta1808/paramorph-studio/pull/60) withdraws it, because the app loses its plugins. That has to be merged before sign-in goes online |

## New rows

All three are **Decided**, Must and Planned.

| ID | What it must do | How to test it |
| --- | --- | --- |
| ACC-11 | Sign in with GitHub | The same test as ACC-1. Somebody whose address already has an account is asked to sign in the known way first, and can then connect GitHub |
| ACC-12 | Give each account a fixed number of AI credits, counted by the server | Two requests at once for the last credit: one runs and one is refused. A changed number in the browser changes nothing |
| ACC-13 | Stop only the AI when the credits are used up, and say how to contact the staff | At zero, an AI request is refused and the contact address shows. Drawing, opening and saving still work |

## Other lines in the same file

| Place | Change |
| --- | --- |
| "About this file" | It says that the file leaves out "costs, credits and spending limits". New: "costs, the number of credits, and spending limits", because ACC-12 and ACC-13 name credits |
| "Main features at a glance" | "Login, including Google sign-in" becomes "Login with Google, GitHub or email", ACC-1 to ACC-5 and ACC-11. A new line "AI credits", first public version, ACC-12 and ACC-13 |
| "Login and accounts" | GitHub, passwords and credits were asked for on Jan 1, 2027 |
| REL-5 | "Hold no keys. Visitors use their own AI key" is about the files of the app and stays for the test version. The AI plan adds what holds once Paramorph pays for the AI |
| REL-7 | With option 1, from Should to Must: "Work without an account, except for Paramorph's own AI". With option 2 it is withdrawn |

The smallest core still needs no login and no credits.
