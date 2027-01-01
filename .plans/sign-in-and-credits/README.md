# Sign-in and AI credits

- Issue: none
- Status: Active. The design waits for the owner's yes, and nothing is built
- Started: 2027-01-01

## What was asked

In the owner's words, on 2027-01-01:

> I would like to have a Google and GitHub sign in alongside email only with the password sign in. Obviously, anyone can come up and work. So I would like you to limit some credits. As of right now, we can keep it as a placeholder... if all the credits are done, they need to contact the staff.

> script stuff is something that we can not do as of right now. Let's do the sign in and the credits and out of credits. Hopefully, all this code should be in infra. First, let's give a session how do they want to design it. Then we can think about going ahead.

## Goal

A person signs in to Paramorph Studio with Google, GitHub, or an email address and a password. Each account has a fixed number of AI credits that the server counts. At zero the AI stops, and the app names the staff's address.

## Where the code goes

The sign-in and credit code goes into `paramorph-identity`, and the files that set up what it runs on at Google go into `paramorph-infra`. The one program that runs online is `paramorph-server`, which takes in the code from `identity`, so there is one thing to run, protect and pay for.

This adds `server` to the split that was first suggested. With `identity` as a program of its own, each AI request would need a call between two programs, and a sign-in would have to be valid in both. The Dev Bible also gives the database to `server`.

![How the parts talk to each other](pictures/7-parts.png)

## What somebody without an account can do

| Option | For | Against |
| --- | --- | --- |
| 1. Draw freely, sign in for the AI (recommended) | A visitor from LinkedIn sees the app at once. REL-7 already asks for it. Google does not accept a home page that is [only a login page](https://support.google.com/cloud/answer/15549049) | Nobody knows how many visitors only draw |
| 2. Sign in first | Each user is known | A visitor has to sign up before seeing anything. Needs a separate home page for Google, and REL-7 would be dropped |

The plan is written for option 1. Option 2 adds one check at the start of the app and that home page. The rest stays the same.

![The two options](pictures/6-two-options.png)

## What changes, by area

| Area | Change |
| --- | --- |
| [Sign-in](sign-in.md) | The three ways in, email confirmation, forgotten password, connecting accounts, sign-out |
| [Credits](credits.md) | The count, the rule for the last credit, and the interface for the AI |
| [Database](database.md) | Eight tables in PostgreSQL |
| [API](api.md) | Thirteen routes under `/api`, two callback addresses and a health check |
| [Screens](screens.md) | Login, sign up, the credit count, out of credits, and the small screens |
| [Infra](infra.md) | The Google setup as files, its settings, and the cost |
| [Security](security.md) | Guessing attacks, cookies, requests from other sites, and who may see what |
| [Tests](tests.md) | What is tested, and where |
| [Requirements](requirements.md) | What changes in ACC-1 to ACC-10, and three new rows |
| [Owner's tasks](owner-tasks.md) | What only the owner can do, and when |

## Out of scope

- Scripts and staff tools. Until there is a tool, only the owner can raise somebody's credits, by hand in the database.
- The AI itself. "Round 1 Planning - AI Core" plans it, and uses the [interface for credits](credits.md#the-interface-for-the-ai).
- Saving projects online, downloading them and deleting an account (ACC-6 and ACC-8).
- Payments, teams, and a second step at sign-in, such as a code from a phone.

## Pull requests, in order

Each `feature/` branch gets a short plan in its own repo that links this folder.

- [ ] 1. `paramorph-studio`: the [requirements](requirements.md), and an input `submodules` in `reusable-ci.yml`, because `server` holds `identity` as a submodule
- [ ] 2. `paramorph-identity`: the accounts, their tables, and sign-in with email and password
- [ ] 3. `paramorph-identity`: Google and GitHub, and connecting them to an account
- [ ] 4. `paramorph-identity`: the credits and their interface
- [ ] 5. `paramorph-server`: the program that runs it all, with `identity` as a submodule at a released version
- [ ] 6. `paramorph-app`: the login screens, the credit count and the out-of-credits message. Hidden until the address of the server is set
- [ ] 7. `paramorph-infra`: the Google setup as files. CI checks them, and nothing is switched on
- [ ] 8. After a separate yes of the owner: switch it on, in the order of [Infra](infra.md#order-of-the-rollout)
- [ ] 9. `paramorph-studio`: this plan moves to the archive

Steps 2 to 7 run and are tested on one computer, without cost and without anything online.

## Before the public can sign up

- The app no longer loads plugins ([paramorph-app #26](https://github.com/YuvrajGupta1808/paramorph-app/pull/26)). A plugin runs inside the page and could act as the person who is signed in.
- The privacy page exists (ACC-9). Google asks for it as well.
- People can delete their account (ACC-8).

## Done when

- A new person signs up in each of the three ways, signs out, signs in again and lands in the same account.
- 40 requests at once for one last credit give exactly one yes.
- At zero credits the AI route refuses, the app shows the contact address, and drawing, opening and saving still work.
- Every test in [Tests](tests.md) passes.

## Decisions

Decided by the owner on 2027-01-01: Google, GitHub, and email with a password. Credits as a placeholder. At zero, people contact the staff. No scripts.

Proposed here, and open until the owner's yes:

- Option 1 for people without an account.
- 20 credits for each account, once and not each month. The number is a setting.
- One credit is one request that a person sends to the AI. When the program itself tries again after a failed check, that costs nothing.
- .NET 10. Its support runs [until November 14, 2028](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), longer than that of the newer .NET 11.
- `identity` comes into `server` as a git submodule. A NuGet package from GitHub needs a token even for public code.
- The credits count only Paramorph's own AI. A person's own AI key (AI-8) goes from the browser straight to the AI company, so the server cannot count it. Whether that stays is a question for the AI plan.
