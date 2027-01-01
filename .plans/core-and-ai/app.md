# App

Repo: `paramorph-app`. Pull requests 7 and 8, after or beside the preview of [issue 18](https://github.com/YuvrajGupta1808/paramorph-app/issues/18). All code here is under the AGPL and stays in the app.

## Before this plan

- A STEP file opens as one plain shape for each part, without history.
- The geometry engine has what the three operations need: `pushPull`, `removeFeature`, `booleanCut`, `cylinder` and `simplifyShape` (`packages/core/src/shape/shapeFactory.ts`).
- The preview with Accept, Adjust and Reject is planned in `.plans/0018-change-preview.md` on the branch `feature/change-preview` and not built. It takes the part and a new shape.

## Pull request 7: measure and change

New folder `packages/app/src/partChange/`:

| File | Does |
| --- | --- |
| `describePart.ts` | Turns a shape into a part description |
| `findHoles.ts` | Finds the holes among the faces |
| `applyOperations.ts` | Makes the new shape from a change request |
| `partChangeWorker.ts` | Runs these three in a worker, a second thread that the app can stop |

How each operation is made:

| Operation | Steps |
| --- | --- |
| `moveHole` | Fill the hole, then cut it at the new place |
| `resizeHole`, larger | Cut a larger cylinder |
| `resizeHole`, smaller | Fill the hole, then cut the smaller one |
| `setFaceDistance` | Push or pull the face that moves, then merge the faces |

Rules:

- The change is always made on a copy of the original, also at the second try.
- A hole is a full circle: all inward cylinder faces with the same axis and the same diameter together. One face alone is not enough, as the trial below shows.
- To fill a blind hole, its wall and its floor are removed together.
- A face is movable when it is flat and every face that touches it is at a right angle to it. A face with a rounded edge is not.
- The part has to be one closed solid with at most 1,000 faces. The result is checked for the same.
- The worker is stopped after 30 seconds, and the try counts as `timeLimit`. The preview's plan asks for this limit.

### Tried

With the app at commit `f5377e4`, on a 60 × 40 × 10 mm plate that was saved as STEP and opened again. It has through holes of 6, 6 and 10 mm and a blind hole of 4 mm, 5 mm deep.

| Change | Volume, mm³ | Expected, mm³ | Valid |
| --- | --- | --- | --- |
| None | 22,586.283 | 22,586.283 | Yes |
| Thickness 10 to 13 | 29,343.319 | 29,343.319 | Yes |
| Thickness 10 to 8 | 18,081.593 | 18,081.593 | Yes |
| Length 60 to 67 | 25,386.283 | 25,386.283 | Yes |
| Length 60 to 57 | 21,386.283 | 21,386.283 | Yes |
| Hole 10 to 12 | 22,240.708 | 22,240.708 | Yes |
| Hole 10 to 8 | 22,869.027 | 22,869.027 | Yes |
| Hole moved by 4 | 22,586.283 | 22,586.283 | Yes |
| Blind hole filled | 22,649.115 | 22,649.115 | Yes |

Each thickness and length change took less than 0.15 seconds, with saving and opening. Three things came out that the rules above take care of:

- After "thickness 10 to 13" the wall of each through hole is two faces, one above the other, also after merging.
- Filling the blind hole failed with its wall alone and worked with wall and floor.
- A hole moved over the edge gives a valid solid with a notch. Only the [quick check](ai-loop.md#the-quick-check) finds that.

Not tried: parts from other CAD programs, and the geometry engine in a worker. Pull request 7 starts with both. If the worker does not work, this plan changes before anything else is built on it.

## Pull request 8: the panel

New files `partChangeClient.ts` (the requests), `partChangeSession.ts` (one change from start to end) in the same folder, and `packages/ui/src/partChange/partChangePanel.ts`.

- A panel "Change this part" with a text box and one button. It works on the selected part, or on the only one in the file.
- Under the box, before the first use and always visible: "Your words and the part's sizes go to Google Gemini. The file stays on this computer." (CHG-11)
- While it runs: "Asking the AI", "Making the change", "Checking", and a button to stop.
- Then the preview opens, and the panel shows the receipt in three lists: asked for, kept, and changed without being asked. Above them stands: "Not proven yet. This is a quick check by the app."
- Accept and Reject come from the preview. Adjust closes the preview and puts the words back into the box. Sending them again is a new change.
- When it does not work, the panel shows the reason and says that the part was not changed.
- Text from the AI is shown as text, never as HTML.
- Without `PARAMORPH_API_URL` the panel does not exist, and the app sends nothing. The sign-in plan uses the same setting.

The chat panel of Chili3D stays beside it and does not change.

## How it is tested

With `npm test`, which uses the real geometry engine:

| Pull request | Test |
| --- | --- |
| 7 | Each row of the table above, with volume, bounding box and leftover volume within named tolerances |
| 7 | The description of the plate: 11 faces, 4 holes, and the right size and place for each |
| 7 | After a thickness change there are still 4 holes |
| 7 | A stepped hole and a countersink are found and are not editable. A face with a rounded edge is not movable |
| 7 | Each of the four problems. The worker is stopped at its time limit, and the next change works |
| 7 | One STEP file from another CAD program, with a license that allows it and its source noted |
| 8 | Each step that the server can send, from core's example files, and each failure of the connection |
| 8 | After Reject, after an error and after stopping, the saved file is the same as before |
| 8 | An AI text with HTML in it is shown as text. Without the setting there is no panel and no request |

Step 9 is by hand, in Chrome, with the fake Gemini: open the plate, make one change of each kind, accept, save, open the saved file and measure it. Then reject one, and ask for something impossible.

## What can go wrong

- Real parts have rounded edges almost everywhere, so few faces are movable. The app then says so and changes nothing. How often this happens shows in the first paid requests, and it decides what comes next.
- Finding holes fails on a file from another program, for instance when a hole is made of two half cylinders. The rule looks at the whole circle and not at single faces, and the file from another program in the tests shows whether that is enough.
- The preview of issue 18 takes longer than planned. Pull request 7 does not need it, and 8 does.
