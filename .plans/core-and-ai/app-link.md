# Link to the app

The messages are in `paramorph-core` (pull request 4), the routes in `paramorph-server` (pull request 5), and the caller in `paramorph-app` (pull request 8).

## Options

| Option | For | Against |
| --- | --- | --- |
| 1. The app asks, the server answers (recommended) | Plain HTTP. The login, its protection and the limits of the sign-in plan work for it without change | The server has to keep the progress between two requests |
| 2. An open line (WebSocket) on which the server calls the app | The loop could wait for the app in one function | A second way to sign in and to be protected, and a broken line has to be repaired |
| 3. The local bridge that came with Chili3D | It exists | It is AGPL code, and its tools include running a program that the AI wrote, which CHG-10 forbids |

## Routes

| Method and path | Sends | Answers |
| --- | --- | --- |
| `POST /api/part-changes` | The person's words and the part description | `200` with the change's ID and the next step |
| `POST /api/part-changes/{changeId}/attempts` | The number of the try, and the new part description or the problem | `200` with the next step |
| `DELETE /api/part-changes/{changeId}` | Nothing | `204`. The person gave up |

- The steps are those in [AI loop](ai-loop.md#two-calls). `impossible` and `gaveUp` are normal answers and come with `200`.
- The server makes the ID. A try for an unknown or finished change gets `404`. A try with the wrong number, or one that is sent twice, gets `409`.
- A body over 512 KB gets `413`, and one that breaks the format gets `400`. The largest allowed part takes about 250 KB (estimate: 1,000 faces at 250 bytes).
- Errors have the form that the sign-in plan uses: `application/problem+json` with a fixed `code`, and no exception, path or text from the request.
- No message goes to the server when the person presses Accept or Reject. The change is over by then.

## Messages

Two more schemas in `schemas/`, with the same rules and the same kind of examples as the [shared formats](formats.md):

| Schema | Holds |
| --- | --- |
| `part-change-attempt` | The number of the try, and either a part description or one of the four problems |
| `part-change-step` | The kind of step, and what belongs to it: a change request, a receipt or a short text. Also `creditsLeft`, when credits are counted |

The credits left go to the app with every step, so the count on the screen is right without another request.

## How it is tested

- Pull request 4: valid and invalid examples of both messages, as for the other formats.
- Pull request 5: each route against the real program in the test, with the fake AI client. One test for each status code above. Two tries sent at the same time give one `200` and one `409`, and the AI is asked once.
- Pull request 8: the app's caller against a fake server with the same example files: each step, no connection, a wrong answer, and no answer within 130 seconds.

## Decisions

- `part-changes` as the name of the route. It says what it is, and it does not clash with the sign-in routes.
- The time limit of the app, 130 seconds, is longer than the server's 120. The app then shows the server's reason and not its own.
