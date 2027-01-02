# How the repos fit together

People see one thing: the CAD app in their browser. Behind it there will be one program online, the server, and two other repos will be built into it. The remaining repos come later, or help to build Paramorph.

## The picture

Thick lines exist today. Dotted lines are planned.

```mermaid
flowchart LR
    person(["A person"])
    subgraph browser["In the browser"]
        app["<b>app</b><br/>draws, shows and saves the part"]
    end
    subgraph google["Planned: Google Cloud Platform setup, in <b>infra</b>"]
        subgraph server["<b>server</b>"]
            identity["<b>identity</b><br/>Who is this?<br/>Any AI credits left?"]
            core["<b>core</b><br/>asks the AI and<br/>checks the answer"]
        end
        database[("Database")]
    end
    ai["An AI service"]
    person <==> app
    app <-.-> server
    %% Written from the database, because Mermaid leaves the line out the other way round.
    database <-.-> server
    core <-.-> ai
    app <==>|"with the person's own key"| ai
```

A request to Paramorph's own AI will go this way:

1. A person types what they want in `app`.
2. `app` sends the words to `server`.
3. `identity` checks who it is and takes one AI credit.
4. `core` asks the AI service and checks the answer. Any service that understands the OpenAI-compatible format will fit, and a setting will say which one.
5. The answer goes back to `app`. The person sees the result and accepts or rejects it.

Drawing needs none of this. It works in the browser alone, without an account.

## The order of the AI work

Paramorph's own AI waits until `core` is ready. It will build new parts from words first. Changing STEP files, a format that most CAD programs can read and write, comes later. How the AI's answer becomes a new part is not designed yet.

This was decided on January 1, 2027, and it counts where the [product requirements](product-requirements.md) still say something else. They start with changing STEP files, list building parts from text as out of scope, name one fixed AI service and leave out the AI credits.

The app also has an AI chat today, which came with Chili3D. It asks an AI service directly, with the person's own key, and costs no credits.

## What each repo is for

- **Now:** people use it, or its code is being written.
- **Next:** sign-in and credits need it to go online.
- **Later:** nothing that is being built needs it.

| Repo | What it does | When | Code today |
| --- | --- | --- | --- |
| [app](https://github.com/YuvrajGupta1808/paramorph-app) | The CAD app in the browser, a fork of Chili3D | Now | Yes, it runs |
| [core](https://github.com/YuvrajGupta1808/paramorph-core) | Will hold what several repos share: the formats for a part and for the result of a check, and the code that asks the AI | Now | The formats are being written. The AI code is not started |
| [identity](https://github.com/YuvrajGupta1808/paramorph-identity) | Will know who a person is, and count their AI credits | Now | Sign-in with email is being written. Credits are not started |
| [infra](https://github.com/YuvrajGupta1808/paramorph-infra) | Will hold the Google Cloud Platform setup, written as files: where the app, the server and the database run | Next | None |
| [server](https://github.com/YuvrajGupta1808/paramorph-server) | The program that will run online: it answers the app, and keeps accounts and projects in the database | Next | None |
| [agent-create](https://github.com/YuvrajGupta1808/paramorph-agent-create) | Will turn a text into a new part. It is not designed yet, so it is also open which part of this work goes here and which into `core` | Later | None |
| [agent-rebuild](https://github.com/YuvrajGupta1808/paramorph-agent-rebuild) | Will turn a STEP file into steps that can be edited | Later, out of scope for now | None |
| [checker](https://github.com/YuvrajGupta1808/paramorph-checker) | Will compare a part before and after a change, and write a receipt | Later, but the first small version needs it | None |

Two repos help to build Paramorph and are not part of the program:

| Repo | What it does | When | There today |
| --- | --- | --- | --- |
| [skills](https://github.com/YuvrajGupta1808/paramorph-skills) | Instructions for Claude Code, the AI tool that helps to write the code | Now | The first skill is being written. Not linked yet: paramorph-studio has no folder for it |
| [studio](https://github.com/YuvrajGupta1808/paramorph-studio) (this repo) | Holds the requirements, the shared rules and the code reviewer, and links the other repos as folders | Now | Yes |

Every repo also gets its shared rules and its automatic checks on GitHub from `studio`, as [standards/README.md](../standards/README.md) says. A mistake there can stop the checks in all of them.

## How the repos connect

The ten repos stay separate. Apart from what `studio` gives to the others, none of these connections exists yet. This is the plan.

An arrow means "uses":

```mermaid
flowchart LR
    app["<b>app</b>"]
    server["<b>server</b>"]
    identity["<b>identity</b>"]
    checker["<b>checker</b>"]
    core["<b>core</b>"]
    subgraph open["Not designed yet"]
        create["<b>agent-create</b>"]
        rebuild["<b>agent-rebuild</b>"]
    end
    app -.->|"asks"| server
    app -.->|"formats"| core
    server -.->|"who is it?"| identity
    server -.->|"ask the AI"| core
    server -.->|"is the part right?"| checker
    checker -.->|"formats"| core
    create -.-> core
    rebuild -.-> core
```

The arrows never lead back. So `core` and `identity` can change inside without a change in the repos that use them. `infra`, `skills` and `studio` are not in the picture, because they are not part of the program.

| Repo | Takes in | Gives back | Never needs to know |
| --- | --- | --- | --- |
| `agent-create` | A person's words | A new part. Its form is not decided yet | Who the person is |
| `agent-rebuild` | A STEP file | Steps that can be edited. Their form is not decided yet | Who the person is |
| `app` | What a person draws, opens and types, and the answers of `server` | The part on the screen, a STEP file, and the measurements of a part for `core` | The key of the AI service, and how credits are counted |
| `checker` | Two STEP files, before and after | A receipt: pass, fail or "couldn't verify", and what changed | Who made the change, a person or an AI |
| `core` | The words, the measurements of the part, and the settings of the AI service | A checked answer, or the reason why there is none | Who the person is, how many credits are left, and how a shape is drawn |
| `identity` | An email address and a password, or later a sign-in with Google or GitHub | Who is signed in, and whether an AI credit is left | What a part is, and what the credit is used for |
| `infra` | The released `app` and `server`, and the list of settings that `server` needs | The place where they run, the database and the safe place for passwords and keys | What the code does |
| `server` | The requests of `app` | The answers of `identity`, `core` and later `checker`, and the saved projects | How a password is checked, and how an answer of the AI is checked |
| `skills` | The change or the plan that somebody works on, and the rules of that project | What is wrong with it, or a better plan | What the project is about |
| `studio` | The newest released commit of each repo | The shared rules, the automatic checks and the reviews | How a repo works inside |

Three rules keep it this way:

- **Only `server` puts parts together.** `core` and `identity` do not know each other. When `core` has to know whether the AI may be used, it asks a plain question, and `server` passes on the answer of `identity`.
- **The formats in `core` are the shared language.** `app`, `core` and `checker` describe a part and a receipt in the same way, and a text that breaks the format is refused.
- **A repo uses another one only in a released version.** A change never arrives by surprise. The price is a second pull request, which brings the new version in.

Not decided yet:

- Where the work of `agent-create` ends and that of `core` begins, and which program runs the two agents.
- How `checker` learns what was asked for. It gets only two files, but the receipt has to separate the wanted changes from the others.
- Which repo starts the count of a credit. The plan for sign-in says `server`, and the newer plan for `core` says `core`, with the plain question above. `identity` stays the same either way.

## Rules for a repo that other projects can use

`checker`, `identity` and `skills` should also work in projects that have nothing to do with Paramorph. None of them meets all of these rules yet.

1. **Nothing inside is only for Paramorph.** Names, limits and prices are settings. This includes what people see, such as the name in an email. A limit that protects somebody has a safe value from the start, so a project that sets nothing is still safe.
2. **Settings are passed in.** The program that uses the repo reads the settings and hands them over. The repo never looks for them itself, because every project names them differently.
3. **No hidden ties to other repos.** What a repo needs stands in its README. It works and can be tested without the rest of Paramorph. `checker` may use the formats in `core`, and says so.
4. **Its own versions.** Each repo is released alone, as the [Dev Bible](../standards/dev-bible.md#versioning) says. Another project can stay on an old version as long as it wants.
5. **A small example in the README.** It shows in a few lines how another project uses the repo, and it is tried before each release.

## Where new work goes

| You want to | Repo |
| --- | --- |
| Add a button, a panel or a drawing tool | `app`. Its [guide to the packages](https://github.com/YuvrajGupta1808/paramorph-app/blob/develop/packages/README.md) names the folder |
| Change how sign-in works, such as how long a person stays signed in | `identity` |
| Change how the sign-in screen looks | `app` |
| Change the AI chat that is in the app today | `app`, in `packages/ai` |
| Add a step to Paramorph's own AI, such as one more check of its answer | `core`. A step that changes the shape itself goes into `app`, where the geometry engine is |
| Build new parts from words | Not decided yet, `agent-create` or `core`. It needs a design first |
| Change a format that two repos read | `core` |
| Change the Google Cloud Platform setup, such as the size of the database | `infra` |
| Connect two parts online, such as "only signed-in people may ask the AI" | `server` |
| Save projects to an account | `server` |
| Change a rule for all repos, such as how code is written | `studio`, in [`standards/`](../standards/README.md) |

One rule holds everywhere: code from `app` never moves to another repo. The app has [another license](product-requirements.md#limits-to-work-within) than the rest.
