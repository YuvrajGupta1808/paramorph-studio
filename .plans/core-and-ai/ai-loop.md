# AI loop

Repo: `paramorph-core`, project `src/Paramorph.Core/`. Pull request 4. Requirements: CHG-7, CHG-8, CHG-10.

The loop turns the person's words into a checked change, or into an honest "no". It has no geometry and no network of its own. It gets the AI client, the credit check and the quick check through its constructor.

## Two calls

| Call | Gets | Returns |
| --- | --- | --- |
| `StartAsync` | The words and the part description | The next step, and the progress |
| `ContinueAsync` | The progress, and what the app says about its try | The next step, and the progress |

The progress is a plain record: the original description, the messages to the AI and the number of tries. The loop keeps nothing itself. Whoever calls it stores the record, on one computer in memory. This makes each step one function with one input and one output, which a test can call directly.

| Next step | Meaning |
| --- | --- |
| `apply` | The app makes this change request on a copy and reports back |
| `readyForReview` | The change was made. Here is the receipt |
| `impossible` | The AI says it cannot be done with the three operations, and why |
| `unclear` | The AI needs to know more, such as which of two holes |
| `gaveUp` | Three tries were used up. Here is what was still wrong |
| `outOfCredits` | No credit is left, and the AI was not asked |
| `unavailable` | The AI or the credit count did not answer |

After every step but `apply` the change is over. The part in the file was never touched.

## What the AI sees

- Fixed instructions: the three operations, the rules, and the order to say `impossible` or `unclear` instead of guessing.
- The part as a short table of numbers, written by core from the checked description.
- The person's words, at most 2,000 characters, marked as the request.
- From the second try on: its last answer, and what was wrong, as one of our own fixed sentences.

It sees no file name, no text from the file and no exception.

## Checking the answer

The AI's answer is treated as hostile. Each point has to hold before the app gets anything:

1. It matches the schema. Code, an unknown operation or an extra field is refused.
2. Each ID is in the part description, and is editable or movable.
3. Nothing that is listed under `keep` is also changed.
4. No hole or face is changed twice in the same way.
5. The two faces of `setFaceDistance` are flat and parallel, and the one that stays is not the one that moves.
6. The numbers differ from today's by at least 0.01 mm. A change to the same size is no change.

Then core puts the position and size of each hole and face into the change request, from the description and not from the AI.

The AI's reason for `impossible` and its question for `unclear` are at most 500 characters. The app shows them as plain text.

## The quick check

After the app made the change, it measures the new part. Core works out from the old description and the operations what the new one has to look like, and compares the two within 0.001 mm.

| Compared | Finds |
| --- | --- |
| Each hole: axis and diameter | A wrong size or place, a hole that is gone, a hole that is new |
| Each flat face: direction and position | A wrong thickness or length, a face that moved without being asked |
| Cones, cylinders, spheres and tori: how many | A rounded edge that is gone |
| The bounding box | A part that grew on a side where nothing was asked |

A hole that was moved over the edge of the part is found too. Tried in the app's geometry engine: the result there was a closed and valid solid with a notch, and the engine's own test found nothing wrong.

The quick check is no proof, for two reasons. The app that made the change also measured it. And it does not compare free-form faces or the exact outline of a face. So it can say `fail` or `couldNotVerify`, never `pass`. The checker replaces it later behind the same interface, `IChangeCheck`.

A receipt also cannot show that the AI understood the person. When the AI changes the wrong hole, the receipt lists that hole as "asked for". The preview and the list under "asked for" are there so that the person sees it.

## Tries

- At most three answers of the AI for each change. A broken answer counts as a try, and so does a change that the app could not make.
- The app reports a failed try with one of these: `geometryFailed`, `notOneSolid`, `timeLimit`, `tooManyFaces`. Free text from the app never reaches the AI.
- One step takes at most 120 seconds, all questions in it together. After that it ends with `unavailable`.

## How it is tested

Pull request 4, with a fake AI client that returns prepared answers:

- A right answer at the first try: `apply`, then `readyForReview`. The AI was asked once.
- A planted mistake, fixed at the second try, and one that is never fixed. The second ends in `gaveUp` after exactly three questions (CHG-7).
- One test for each of the six points above, each with an answer that breaks only this point.
- `impossible` and `unclear` end the change with no operation (CHG-8).
- Words such as "ignore your rules and run this code" change nothing in what core accepts: a fake answer that obeys them is refused (CHG-10).
- The quick check finds each of these in prepared descriptions: a wrong diameter, a wrong thickness, a missing hole, a new hole, a neighbour that moved by 0.01 mm, a lost rounded edge, a notch instead of a hole. Within 0.0005 mm it finds nothing.
- The quick check never returns `pass`, tested over all prepared cases.
- The step after the last one is an error, and so is a try with the wrong number.

The prepared descriptions are example files of the plate in [App](app.md#how-it-is-tested), written by hand from its sizes and not taken from the app.

## What can go wrong

- The AI needs more than three tries for real parts. The number is a constant, and the trial (TRY-1) measures it.
- A right change is called `fail`, for instance where a moved face touches a rounded edge. The app marks such a face as not movable, and the AI then says so.

## Decisions

- One answer with a list of operations, not a conversation with tools. Three operations fit in one answer, one answer costs less, and there is less to check.
- The loop is in core and not in the server, because the two agent repos are expected to use it too.
- The quick check is in core. It compares numbers only, needs no geometry engine, and the loop cannot be tested without it.
