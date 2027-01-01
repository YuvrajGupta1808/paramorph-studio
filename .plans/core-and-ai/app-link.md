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
| `POST /api/part-changes` | The person's words and the part description | `200` with the next step |
| `POST /api/part-changes/{changeId}/attempts` | The number of the try, and the new part description or the problem | `200` with the next step |

- The steps are those in [AI loop](ai-loop.md#two-calls). `impossible` and `gaveUp` are normal answers and come with `200`.
- The server makes the ID of the change.
- To stop, the app closes the request. The server then ends the question to the AI. No extra route is needed.
- No message goes to the server when the person presses Accept or Reject. The change is over by then.

| Code | When |
| --- | --- |
| `400` | The body breaks the format |
| `404` | The change is unknown, over, or was replaced by a newer one |
| `409` | The try has the wrong number, or is being worked on already |
| `413` | The body is over 512 KB. The largest allowed part takes about 250 KB (estimate: 1,000 faces at 250 bytes) |

Errors have the form that the sign-in plan uses: `application/problem+json` with a fixed `code`, and no exception, path or text from the request.

## Messages

Three more schemas in `schemas/`, with the same rules and the same kind of examples as the [shared formats](formats.md):

| Schema | Holds |
| --- | --- |
| `part-change-start` | The person's words and the part description |
| `part-change-attempt` | The number of the try, and either a part description or one of the four problems |
| `part-change-step` | The ID of the change, the kind of step, and what belongs to it: a change request with the number of the try, a receipt, or a short text. Also `creditsLeft`, when credits are counted |

The credits left go to the app with every step, so the count on the screen is right without another request.

## When something breaks

| What happens | Result |
| --- | --- |
| The connection is lost while the AI works | The app says so, and the part is unchanged. Sending the words again is a new change and costs a credit |
| The page is closed or loaded again | The same. The server drops the old change when a new one starts |
| The change is started in a second window | The second one wins. The first gets `404` and says that another window started a change |
| The server is stopped | Its memory is empty. The next try gets `404` |

## How it is tested

- Pull request 4: valid and invalid examples of each message, as for the other formats.
- Pull request 5: each route against the real program in the test, with the fake AI client. One test for each code above. The same try sent twice at once gives one `200` and one `409`, and the AI is asked once.
- Pull request 8: the app's caller against a fake server with the same example files: each step, each code, no connection, a wrong answer, and no answer within 130 seconds.

## Decisions

- `part-changes` as the name of the route. It says what it is, and it does not clash with the sign-in routes.
- The time limit of the app, 130 seconds, is longer than the server's 120. The app then shows the server's reason and not its own.
