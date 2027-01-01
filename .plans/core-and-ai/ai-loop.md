# AI loop

Repo: `paramorph-core`, project `src/Paramorph.Core/`. Pull request 4. Requirements: CHG-7, CHG-8, CHG-10.

The loop turns the person's words into a checked change, or into an honest "no". It has no geometry and no network of its own. It gets the AI client, the credit check and the quick check through its constructor.

## Two calls

| Call | Gets | Returns |
| --- | --- | --- |
| `StartAsync` | The words and the part description | The next step, and the progress |
| `ContinueAsync` | The progress, and what the app says about its try | The next step, and the progress |

The progress is a plain record: the original description, the messages to the AI and the number of the try. The loop keeps nothing itself. Whoever calls it stores the record. This makes each step one function with one input and one output, which a test can call directly.

| Next step | Meaning |
| --- | --- |
| `apply` | The app makes this change request on a copy and reports back |
| `readyForReview` | The change was made. Here is the receipt |
| `blocked` | The AI company's safety rules stopped this request |
| `gaveUp` | Three tries were used up. Here is the last receipt, or the last problem |
| `impossible` | The AI says it cannot be done with the allowed operations, and why |
| `outOfCredits` | No credit is left, and the AI was not asked |
| `unavailable` | The AI or the credit count did not answer |
| `unclear` | The AI needs to know more, such as which of two holes |

After every step but `apply` the change is over. The part in the file was never touched.

## What the AI sees

- Fixed instructions: the two operations, the rules, and the order to say `impossible` or `unclear` instead of guessing.
- The part as a short table of numbers, written by core from the checked description.
- The person's words, at most 2,000 characters, marked as the request.
- From the second try on: its last answer, and what was wrong, as one of our own fixed sentences with numbers.

It sees no file name, no text from the file and no exception.

## Checking the answer

The AI's answer has a schema of its own, `schemas/ai-answer.schema.json`: a list of operations that name holes and faces by ID only, or `impossible` with a reason, or `unclear` with a question. It is treated as hostile. Each point has to hold before the app gets anything:

1. It matches the schema. Code, an unknown operation or an extra field is refused.
2. Each ID is in the part description, and is editable or movable.
3. Nothing that is listed under `keep` is also changed.
4. No hole is changed twice.
5. A hole moves only across its axis. Along the axis nothing would change.
6. The two faces of `setFaceDistance` are flat and parallel and point away from each other, and they are two different faces.
7. The numbers differ from today's by at least 0.01 mm. A change to the same size is no change.

Then core puts the position and size of each hole and face into the change request, from the description and not from the AI.

The AI's reason and its question are at most 500 characters. The app shows them as plain text.

## The quick check

After the app made the change, it measures the new part. Core works out from the old description and the operations what the new one has to look like, and compares the two. Lengths have to agree within 0.001 mm and the volume within one millionth.

| Compared | Finds |
| --- | --- |
| Each hole: axis, diameter, depth, through or not | A wrong size or place, a hole that is gone or new, a hole that was cut too deep |
| Each surface once: flat faces by direction and position, round ones by axis and diameter | A wrong thickness or length, a face that moved without being asked, a rounded edge that is gone |
| The bounding box | A part that grew on a side where nothing was asked |
| The volume | A notch or a groove that no other line shows |

- **Surfaces, not faces.** After a change one wall can consist of two faces, one above the other. Both lie on one surface, so they count once.
- **The expected volume** is exact for both operations. A hole takes away its circle times its depth. A movable face adds its area times its way, because all its neighbours are at a right angle to it.
- **Side effects.** When a plate gets 3 mm thicker, its through holes get 3 mm deeper, and so does a blind hole that starts at the moved face. Core expects this and lists it in the receipt under `sideEffects`. It is no mistake.

Three wrong results show why each line is there. All three were closed and valid solids for the app's geometry engine:

| Wrong result (tried) | Found by |
| --- | --- |
| A hole moved over the edge, which leaves a notch | The hole is gone |
| A hole under the upright of an L-shaped bracket, cut through all 50 mm of it | Depth and volume |
| A larger hole in the upright that also cuts a groove into the base | Volume |

The quick check is no proof. The app that made the change also measured it. And free-form faces are covered only by the bounding box and the volume, so a mistake there could go unseen. So it can say `fail` or `couldNotVerify`, never `pass`. The checker replaces it later behind the same interface, `IChangeCheck`.

A receipt also cannot show that the AI understood the person. When the AI changes the wrong hole, the receipt lists that hole as "asked for". The preview and that list are there so that the person sees it.

## Tries

- At most three answers of the AI for each change. A broken answer counts as a try, and so does a change that the app could not make or that the quick check calls `fail`.
- Core numbers the tries and sends the number with `apply`. The app sends it back. After one broken answer the first number that the app sees is 2.
- The app reports a failed try with one of these: `geometryFailed`, `notOneSolid`, `timeLimit`, `tooManyFaces`. Free text from the app never reaches the AI.
- One step takes at most 120 seconds, all questions in it together. After that it ends with `unavailable`.
- [AI client](ai-client.md#the-interface) says which step follows when the AI gives no usable answer.

## How it is tested

Pull request 4, with a fake AI client that returns prepared answers:

- A right answer at the first try: `apply`, then `readyForReview`. The AI was asked once.
- A planted mistake, fixed at the second try, and one that is never fixed. The second ends in `gaveUp` with its receipt after exactly three questions (CHG-7).
- A broken first answer and a right second one: `apply` carries the number 2.
- One test for each of the seven points above, each with an answer that breaks only this point.
- One test for each row of the status table in [AI client](ai-client.md#the-interface).
- `impossible` and `unclear` end the change with no operation (CHG-8).
- A fake answer that obeys "ignore your rules and run this code" is refused (CHG-10).
- The quick check calls each of these `fail`: a wrong diameter, a wrong thickness, a missing hole, a new hole, a neighbour that moved by 0.01 mm, a lost rounded edge, and the three wrong results above.
- The quick check accepts each of these: walls in two faces, a floor in two rings, a deeper blind hole after "thicker", and differences of 0.0005 mm.
- The quick check never returns `pass`, tested over all prepared cases.
- A step after the last one is an error, and so is a try with the wrong number.

The prepared descriptions are example files written by hand from the sizes of three parts: the plate, the plate with rounded corners and the bracket in [App](app.md#tried). Nothing in them comes from the app. Whether the app measures the same is tested [before pull request 8](app.md#core-and-app-together).

## What can go wrong

- The AI needs more than three tries for real parts. The number is a constant, and the trial (TRY-1) measures it.
- A right change is still called `fail` on a shape that nobody thought of. The person then sees the receipt with the reason, the part is unchanged, and the credit is used.

## Decisions

- One answer with a list of operations, not a conversation with tools. Two operations fit in one answer, one answer costs less, and there is less to check.
- The loop is in core and not in the server, because the two agent repos are expected to use it too.
- The quick check is in core. It compares numbers only, needs no geometry engine, and the loop cannot be tested without it.
