# Sign-in and AI credits

- Issue: none
- Status: Active. The owner said yes to building it on 2027-01-01. Going online needs a separate yes
- Started: 2027-01-01

Each repo holds the plan for its own work. This page has only the goal, what the owner decided, the order and the links. The other pages in this folder are about `studio` itself, or wait for the plan of `infra`.

## What was asked

In the owner's words, on 2027-01-01:

> I would like to have a Google and GitHub sign in alongside email only with the password sign in. Obviously, anyone can come up and work. So I would like you to limit some credits. As of right now, we can keep it as a placeholder... if all the credits are done, they need to contact the staff.

> script stuff is something that we can not do as of right now. Let's do the sign in and the credits and out of credits. Hopefully, all this code should be in infra. First, let's give a session how do they want to design it. Then we can think about going ahead.

## Goal

A person signs in to Paramorph Studio with Google, GitHub, or an email address and a password. Each account has a fixed number of AI credits that the server counts. At zero, Paramorph's AI stops and the app names the staff's address.

## What the owner decided

| Question | Answer |
| --- | --- |
| What can somebody do without an account? | Draw freely, and sign in only for Paramorph's AI |
| How many credits does an account get? | 20, once. The number is a setting and can change later |
| Where does the code go? | Sign-in and credits in `identity`, the Google setup in `infra`, run by `server` |
| Who plans the Google setup? | A plan of its own in `infra`, for a test and a public environment |
| What does it cost online? | The plan of `infra` names it. Nothing until a separate yes |

## The plans

| Repo | Plan |
| --- | --- |
| `identity` | [Accounts, sign-in, credits, database, security](https://github.com/YuvrajGupta1808/paramorph-identity/blob/develop/.plans/sign-in-and-credits.md) |
| `server` | [The program that runs it](https://github.com/YuvrajGupta1808/paramorph-server/blob/develop/.plans/sign-in-server.md) |
| `app` | [The screens, the credit count and the privacy page](https://github.com/YuvrajGupta1808/paramorph-app/blob/develop/.plans/sign-in-screens.md) |
| `infra` | [Test and prod on Google Cloud](https://github.com/YuvrajGupta1808/paramorph-infra/blob/develop/.plans/test-and-prod/README.md) |
| `studio` | [Requirements](requirements.md), the [shared CI](infra.md#the-shared-ci) and the [checks by hand](tests.md) |

Each link to another repo goes to `develop` and works once the pull request with that plan is merged.

## Out of scope

- Scripts and staff tools. Until there is a tool, only the owner can raise somebody's credits, by hand in the database.
- Paramorph's own AI. [Its page](https://github.com/YuvrajGupta1808/paramorph-studio/blob/develop/.plans/core-and-ai.md) comes with [pull request 86](https://github.com/YuvrajGupta1808/paramorph-studio/pull/86).
- Saving projects online and downloading them (ACC-6, and that part of ACC-8).
- Changing the address of an account. A new password goes through "Forgot password?".
- Payments, teams, and a second step at sign-in, such as a code from a phone.

## Pull requests, in order

- [ ] 1. `studio`: the [requirements](requirements.md)
- [ ] 2. `studio`: the [shared CI](infra.md#the-shared-ci), and then the sync into every repo
- [ ] 3. `identity`: the accounts, their tables, and sign-in with email and password
- [ ] 4. `identity`: Google and GitHub, and connecting them to an account
- [ ] 5. `identity`: the credits and their interface
- [ ] 6. `identity`: deleting an account
- [ ] 7. `server`: the program that runs it all, with `identity` as a submodule, and its container image
- [ ] 8. `app`: the login screens, the credit count and the out-of-credits message. Hidden until the address of the server is set
- [ ] 9. `app`: the privacy page
- [ ] 10. `app`: the security headers in `firebase.json`, with `opentype.js` as a package of the app
- [ ] 11. The release workflows and the rollout, as the plan of `infra` orders them, after a separate yes of the owner
- [ ] 12. `studio`: this page moves to the archive

Nothing that decides how the repos connect is merged before the owner has read that section in `docs/architecture.md`. 2 has to be on `main` of studio before 7, because every repo uses the CI from there. 3 to 6 have to be released from `main` of `identity` before 7, which takes a released version. 1 waits for the open pull requests [60](https://github.com/YuvrajGupta1808/paramorph-studio/pull/60) and [73](https://github.com/YuvrajGupta1808/paramorph-studio/pull/73), which change the same file.

Steps 1 to 10 cost nothing and put nothing online.

## Before the public can sign up

- The app no longer loads plugins ([paramorph-app #26](https://github.com/YuvrajGupta1808/paramorph-app/pull/26)). A plugin runs inside the page and could act as the person who is signed in.
- The privacy page (ACC-9), deleting an account (part of ACC-8) and the security headers are there. Steps 6, 9 and 10 build them.

## Done when

- The "done when" of each plan above is met.
- A new person signs up in each of the three ways, signs out, signs in again and lands in the same account.
- At zero credits the app shows the contact address, and drawing, opening and saving still work.

## Decisions

Decided by the owner on 2027-01-01: Google, GitHub, and email with a password. Credits as a placeholder. At zero, people contact the staff. No scripts. Each repo holds its own plan. Also the answers under [What the owner decided](#what-the-owner-decided).

Decided in this plan:

- **No sign-in before drawing.** Rejected: each user would be known, but a visitor would have to sign up before seeing anything. Google does not accept a home page that is [only a login page](https://support.google.com/cloud/answer/15549049), and REL-7 asks for an app that works without an account.
- **The code is in `identity` and not in `infra`.** Code that checks passwords needs other tests and other rights than files that describe a database. With `identity` as a program of its own, each AI request would need a call between two programs. The price: a fix in `identity` takes a second pull request that brings it into `server`.
- **One credit is one request that a person sends to Paramorph's AI.** When the program itself tries again after a failed check, that costs nothing.
- **.NET 10.** It is the long-term version, [supported until November 14, 2028](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), and the shared CI uses it already.
- **Deleted accounts are not remembered**, although somebody can get new credits by deleting and signing up again. Anybody can also use a new address each time, so this would store data about people who left and stop nobody.

The whole plan was checked twice by separate plan checkers on 2027-01-01, before it was split by repo.
