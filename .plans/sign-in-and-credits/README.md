# Sign-in and AI credits

- Issue: none
- Status: Active. The owner said yes to building it on 2027-01-01. Going online needs a separate yes
- Started: 2027-01-01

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
| What does it cost online? | About $10 to $11 a month and a domain. Nothing until a separate yes ([cost](infra.md#cost-for-a-month)) |

What only the owner can do himself is in [Owner's tasks](owner-tasks.md).

## Where the code goes

The sign-in and credit code goes into `paramorph-identity`, and the files that set up what it runs on at Google go into `paramorph-infra`. The one program that runs online is `paramorph-server`, which takes in the code from `identity`, so there is one thing to run, protect and pay for.

This differs from "all this code should be in infra". Code that checks passwords needs other tests and other rights than files that describe a database. With `identity` as a program of its own, each AI request would need a call between two programs.

The price of this split: a fix in `identity` takes two pull requests, one there and one that brings it into `server`. Putting the code straight into `server` would save that, and `identity` would stay empty.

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
| [Sign-in](sign-in.md) | The three ways in, confirming the address, forgotten password, connecting accounts, sign-out, deleting the account |
| [Credits](credits.md) | The count, the rule for the last credit, and the interface for the AI |
| [Database](database.md) | Eight tables in PostgreSQL |
| [API](api.md) | Twelve routes under `/api`, two callback addresses and a health check |
| [Screens](screens.md) | Login, sign up, the credit count, out of credits, and the small screens |
| [Infra](infra.md) | The Google setup as files, its settings, the cost and the rollout |
| [Security](security.md) | Guessing attacks, cookies, requests from other sites, and who may see what |
| [Tests](tests.md) | What is tested, and where |
| [Requirements](requirements.md) | What changes in ACC-1 to ACC-10, and three new rows |
| [Owner's tasks](owner-tasks.md) | What only the owner can do, and when |

## Out of scope

- Scripts and staff tools. Until there is a tool, only the owner can raise somebody's credits, by hand in the database.
- Paramorph's own AI. "Round 1 Planning - AI Core" plans it, and uses the [interface for credits](credits.md#the-interface-for-the-ai).
- Saving projects online and downloading them (ACC-6, and that part of ACC-8).
- Changing the address of an account. A new password goes through "Forgot password?".
- Payments, teams, and a second step at sign-in, such as a code from a phone.

## Pull requests, in order

Each `feature/` branch gets a short plan in its own repo that links this folder.

- [ ] 1. `paramorph-studio`: the [requirements](requirements.md)
- [ ] 2. `paramorph-studio`: the shared CI, as [Infra](infra.md#the-shared-ci) says, and then the sync into every repo
- [ ] 3. `paramorph-identity`: the accounts, their tables, and sign-in with email and password
- [ ] 4. `paramorph-identity`: Google and GitHub, and connecting them to an account
- [ ] 5. `paramorph-identity`: the credits and their interface
- [ ] 6. `paramorph-identity`: deleting an account
- [ ] 7. `paramorph-server`: the program that runs it all, with `identity` as a submodule, and its container image
- [ ] 8. `paramorph-app`: the login screens, the credit count and the out-of-credits message. Hidden until the address of the server is set
- [ ] 9. `paramorph-app`: the privacy page
- [ ] 10. `paramorph-infra`: the Google setup as files. CI checks them, and nothing is switched on
- [ ] 11. `paramorph-server`: the release workflow, with the migrations. It runs only when the owner starts it
- [ ] 12. `paramorph-app`: the release workflow that uploads the app, started the same way
- [ ] 13. After a separate yes of the owner: the [rollout](infra.md#order-of-the-rollout)
- [ ] 14. `paramorph-studio`: this plan moves to the archive

2 has to be on `main` of studio before 7 and 10, because every repo uses the CI from there. 3 to 6 have to be released from `main` of `identity` before 7, which takes a released version. 1 waits for the open pull requests [60](https://github.com/YuvrajGupta1808/paramorph-studio/pull/60) and [73](https://github.com/YuvrajGupta1808/paramorph-studio/pull/73), which change the same file.

A migration that comes fresh from the tool fails the format check of CI, so `dotnet format` runs before each commit.

Steps 1 to 12 cost nothing and put nothing online.

## Before the public can sign up

- The app no longer loads plugins ([paramorph-app #26](https://github.com/YuvrajGupta1808/paramorph-app/pull/26)). A plugin runs inside the page and could act as the person who is signed in.
- The privacy page (ACC-9) and deleting an account (part of ACC-8) are there. Steps 6 and 9 build them.

## Done when

- A new person signs up in each of the three ways, signs out, signs in again and lands in the same account.
- 40 calls at once for one last credit give exactly one yes.
- At zero, `UseCreditAsync` answers `OutOfCredits`, the app shows the contact address, and drawing, opening and saving still work.
- Every test in [Tests](tests.md) passes.

## Decisions

Decided by the owner on 2027-01-01: Google, GitHub, and email with a password. Credits as a placeholder. At zero, people contact the staff. No scripts. Also the answers under [What the owner decided](#what-the-owner-decided), except the cost, which comes with the rollout.

Decided in this plan:

- One credit is one request that a person sends to Paramorph's AI. When the program itself tries again after a failed check, that costs nothing.
- .NET 10. It is the long-term version, [supported until November 14, 2028](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), and the shared CI uses it already. The packages stay on 10.0, and Dependabot leaves out their next major version.
- `identity` comes into `server` as a git submodule. A NuGet package from GitHub needs a token even for public code.
- Sign-up asks only for the address, and the password is chosen after the link. A password that is chosen before the address is proved lets a stranger block or take over a sign-up.
- The AI panel that the app has today works with a person's own key (AI-8), straight from the browser. The server cannot count that, so it costs no credits. The panel gets the line "Uses your own key, not your credits". Whether it stays is a question for the AI plan.

Checked twice by separate plan checkers on 2027-01-01. Every point of the second check is in the text. Two points of the first were not taken over:

- Remembering deleted accounts, so that nobody gets new credits by deleting and signing up again. Anybody can also use a new address each time, so this would store data about people who left and stop nobody. The [limits](security.md#guessing-and-flooding) and a daily limit in the AI plan do that job.
- Putting the sign-in code straight into `server`. It is simpler, and the owner asked for `identity`. The price stands above.
