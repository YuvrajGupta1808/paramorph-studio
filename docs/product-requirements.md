# Paramorph Studio product requirements

Paramorph Studio is an open-source CAD app for single parts. People describe a part in words, draw it the usual way, or open one from anywhere, say what to change, and see proof of what moved and what didn’t.

## About this file

This file is the source of Paramorph Studio’s public product requirements. A requirement is changed here, through a pull request.

The repo is public, so this file leaves out:

- costs, credits and spending limits,
- open decisions,
- personal details,
- research and competitor notes.

## The smallest core

**Open a part, ask for one change, see the proof, save it.** Only building new parts from words (AI-1), with the AI connection that it needs (AI-7), comes before it. Everything else in this document comes after the core works.

**Decided on January 1, 2027:** the AI builds new parts from words first (AI-1), and changes STEP files later. How it builds them is not designed yet. Until it is, the steps below and the stages in this document describe changing a part, which then comes second.

1. Open a STEP file in the app (BASE-2).
2. Say one change in plain words, to a hole, a thickness or a length (CHG-1, CHG-2).
3. The AI makes the change, and the checker compares the part before and after (CHG-7, CHG-10, AI-7, CHK-1 to CHK-7).
4. See the new shape and the receipt: what was asked for, what was kept, and what else moved (CHG-3, CHG-4).
5. Accept or reject it, and save the STEP file (CHG-5, CHG-8).

The core handles imported parts only, runs locally, and needs no login. The tests for CHG-1 and CHG-2 also use a drawn part. The core has to pass them on imported parts, and the drawn part joins in the first public version.

## Main features at a glance

| Feature | Where it comes from | When | Details |
| --- | --- | --- | --- |
| AI that builds new parts from words | Chili3D has a first form of it | Before the core | AI-1, AI-7 |
| Change a part in plain words | Paramorph, on top of Chili3D’s AI | Core | CHG |
| Proof of what changed | Paramorph | Core | CHK |
| Open and save STEP files | Chili3D | Core | BASE-2 |
| Login, including Google sign-in | Paramorph | First public version | ACC-1 to ACC-5 |
| Projects saved to an account | Paramorph | First public version | ACC-6 to ACC-8 |
| Sketches with sizes and constraints | Chili3D | First public version | FORK-1, FORK-2 |
| Solid modeling with an editable history | Chili3D | First public version | FORK-3 to FORK-6 |
| AI that answers questions about parts, and builds them from pictures | Chili3D | First public version | AI-2 to AI-6, AI-8, AI-9 |
| Safe saving, inches, 3MF, a cut-open view, and Paramorph’s own name | Paramorph | First public version | BASE |
| The app online, hosted on Google | Paramorph | First public version | REL |
| Rules that must stay true, such as “this hole stays centered” | Paramorph | Later | RULE |
| Printer fits, a change sheet, and parts from scans | Paramorph | Later | MAKE |

Paramorph’s own features come in five stages:

1. The checker and the 10-request trial (CHK, TRY)
2. The everyday CAD app (BASE)
3. The change panel (CHG)
4. Rules that stay true (RULE)
5. Making the part and learning from it (MAKE)

The core is stage 1, BASE-2 from stage 2, and the CHG rows of stage 3 that [the smallest core](#the-smallest-core) names. It uses AI-7, which comes before it. Login joins the first public version, with the rest of stages 2 and 3.

### How to read the tables

- **IDs** stay fixed, so other documents can point to them.
- **Decided** marks what the owner decided. Every other row, stage and priority is a proposal.
- **Must** means its version isn’t finished without it. A version can be finished without its **Should** and **Could** rows.
- **From Chili3D** means the code came with the fork.
- **Partly** means the code that came with the fork does part of it.
- **Built** means Paramorph’s own code for it is on the `develop` branch of its repo. The row’s test still has to pass on the version that is put online.
- **Planned** means none of it exists yet.

## Login and accounts

These belong to the first public version. Login, including Google sign-in, was asked for on Dec 25, 2026. Nothing exists yet: Chili3D has no accounts, and the `identity` and `server` repos hold no code.

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| ACC-1 | **Decided.** Sign in with Google | A new person signs in, signs out, signs in again, and lands in the same account | Must | Planned |
| ACC-2 | Log in with an email address, for people without Google | The same test passes with an email address | Should | Planned |
| ACC-3 | Sign out, on this device or everywhere | After signing out everywhere, a second open browser has to sign in again | Must | Planned |
| ACC-4 | Keep sign-ins safe | A session expires, gets a new ID at each sign-in, and can’t be read by scripts on the page. No readable password is stored | Must | Planned |
| ACC-5 | Show people only their own projects | The first person’s project address is refused to a second signed-in person, and to a visitor who isn’t signed in | Must | Planned |
| ACC-6 | Save projects to the account | Save on one computer and open on another: the part has the same volume, and the steps of a drawn part are still there and can still be edited | Must | Planned |
| ACC-7 | Keep work that was started before signing in | Draw first, then sign in: the part is still there and can be saved | Should | Planned |
| ACC-8 | Let people download their projects and delete their account | A downloaded project opens with the same volume, and the steps of a drawn part are still there and can still be edited. After deleting, no profile, project or file of theirs is left | Must | Planned |
| ACC-9 | Say what is stored, on a privacy page linked from the home page | The page names everything the database and file storage hold | Must | Planned |
| ACC-10 | Keep plugins away from accounts | A test plugin can’t read the session or anyone’s projects | Must | Planned |

## What Chili3D gives Paramorph

The `app` repo is a fork of Chili3D 0.8.0. This list comes from its menus and code. On Dec 25, 2026, its 9,979 tests passed, and the app opened and drew a box. The other features haven’t been tried by hand. The Plan column is a proposal. These rows have no test or priority of their own.

| ID | Feature | What it includes | Plan |
| --- | --- | --- | --- |
| FORK-1 | Sketching | Lines, rectangles, polygons, circles, arcs, ellipses, conics, splines and text. Trim, extend, break, offset, mirror, array, round and chamfer corners, project edges | Use as is |
| FORK-2 | Sketch sizes and constraints | Distance, radius and angle sizes. Coincident, parallel, perpendicular, tangent, equal, symmetric, midpoint and more | Use as is |
| FORK-3 | Building solids, with history | Extrude, revolve, loft, sweep, helix, rib, thicken, basic shapes, and holes in standard sizes from M3 to M20 | Use as is |
| FORK-4 | Editing solids, with history | Fillet, chamfer, draft, shell, offset face, press-pull, split, sew, remove feature, mirror, and linear, circular and curve patterns | Use as is |
| FORK-5 | Combining solids | Join, cut and intersect | Use as is |
| FORK-6 | Variables | Named values that drive sizes or switch a feature off | Use as is |
| FORK-7 | Direct modeling, no history | Shapes, curves and surfaces, plus move, rotate, trim, explode, simplify, check and repair | Use as is |
| FORK-8 | Planes and snapping | Work planes, and snapping to points, edges and faces | Use as is |
| FORK-9 | Measuring and notes | Length, angle, area and volume. Dimensions and text placed on the model | Use as is |
| FORK-10 | Colors and materials | Paint a part or single faces, and edit materials | Use as is |
| FORK-11 | Files | Opens STEP, IGES, BREP and STL. Saves those four, plus PLY and OBJ | Use as is |
| FORK-12 | Documents | Several files open at once, a project tree, folders, groups, undo and redo. Saving needs the fixes in BASE-3 to BASE-5 | Use and fix |
| FORK-13 | View and setup | Light and dark themes, mouse styles from SOLIDWORKS, Creo, Revit and Blender, and four languages | Use as is |
| FORK-14 | AI assistant | See the AI features below | Use and fix |
| FORK-15 | Installing as an app | Keeps its files on the computer, and offers updates | Use as is |
| FORK-16 | Plugins | Loads plugins from a link or a file. Comes with a macro editor and a visual programming editor | Switch off at first |
| FORK-17 | Chili3D’s own extras | Microsoft Clarity tracking (already removed), the WeChat group button, the performance test and links to Chili3D’s pages | Remove |

**Not in the fork:** joints between parts, drawing sheets, inches, 3MF, a cut-open view, a thread tool, and automatic saving. Dragging faces inside a double-clicked part belongs to Chili3D’s paid Pro edition.

## AI features

These belong to the first public version, except AI-1 and AI-7, which come before the core. AI-1 and the core both need AI-7. Plain-words changes are in CHG and suggested rules are in RULE. These are the rest.

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| AI-1 | **Decided**, and before CHG. Build a part from a description | “A 10 × 20 × 5 mm box with 2 mm rounded edges” comes out with those sizes | Must | Partly |
| AI-2 | Build from a reference picture | A dimensioned photo gives a part with the written sizes | Could | From Chili3D |
| AI-3 | Answer questions about a part | The length, area and volume it gives match the measuring tools | Should | From Chili3D |
| AI-4 | Understand what is selected | Select a flange, say “make this thicker”, and only that flange is touched | Must | From Chili3D |
| AI-5 | Undo its work like any other step, or go back to an earlier message | One undo restores the part, and going back restores the part and the chat | Must | From Chili3D |
| AI-6 | Make holes, patterns and shells that stay editable | Each one shows up in the part’s history and can be changed there | Must | Planned |
| AI-7 | **Decided.** Use any AI that has an OpenAI-compatible API. While the app runs locally, the settings of `server` hold its address, key, model and the name of its company. Online, REL-5 applies | The same request runs from start to end with two different AIs, and only the settings differ | Must | Planned |
| AI-8 | Let people pick the AI company and use their own key | Works with an Anthropic key and an OpenAI key, and neither key is saved | Should | From Chili3D |
| AI-9 | Let an outside AI agent work on the open part | An agent on the same computer reads and changes the part | Could | Partly |

**A limit to plan around:** the assistant’s history-keeping tool offers eight operations, and holes, patterns and shells aren’t among them. Its other tool can do more, but Chili3D’s manual warns that using it on a part drawn with history breaks that history. AI-6 and CHG-9 cover this.

## Paramorph’s own features

These are the parts Paramorph adds or finishes itself, grouped by the five stages in [Main features at a glance](#main-features-at-a-glance). REL comes last, because it follows releases. The Today column says which rows start from Chili3D’s code.

### CHK: the checker, stage 1

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| CHK-1 | Compare any two STEP files and write a receipt, without opening the app | One command turns two files into a receipt | Must | Planned |
| CHK-2 | List every face, hole and size that changed, appeared or went away, in millimeters | On test pairs with known edits, it lists every edit and nothing else | Must | Planned |
| CHK-3 | Separate what was asked for from anything else that moved | Every unwanted change planted in the test files is reported | Must | Planned |
| CHK-4 | Answer pass, fail or couldn’t verify, and never pass a part it couldn’t compare | Shapes that differ by 0.00001 to 0.001 mm never get a false pass | Must | Planned |
| CHK-5 | Read the saved files fresh, outside the tool that made the change | The same two files always give the same receipt | Must | Planned |
| CHK-6 | Say when the new part isn’t one closed, valid solid | Open, broken and split test parts are all caught | Must | Planned |
| CHK-7 | Survive damaged or hostile files | Oversized, broken and never-ending files stop with a clear message within the time limit | Must | Planned |

### TRY: the 10-request trial, stage 1

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| TRY-1 | Run 10 change requests on 5 simple parts four ways: Chili3D’s AI alone, the same AI with the checker, and two other tools, Fusion and 3D Builds | 40 results are saved, each with its request and tool | Must | Planned |
| TRY-2 | Be judged by someone who can’t tell which tool made which result | The judge sees numbered results only | Must | Planned |
| TRY-3 | Use only parts whose license allows them in a public repo | Each file has its source and license noted | Must | Planned |

### BASE: the everyday CAD app, stage 2

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| BASE-1 | **Decided.** Let a person draw a part the usual way: sketch, sizes, features and an editable history | Draw a bracket from nothing, change an early size, and the later steps update | Must | From Chili3D |
| BASE-2 | Open and save STEP files | A 10 mm cube saved and reopened in the app still measures 1,000 mm³. A file from another CAD app opens at the right size. A damaged file is refused with a message, and the app keeps running | Must | From Chili3D |
| BASE-3 | Never lose work when a file is closed | Closing offers Save, Don’t save and Cancel, and Cancel keeps the file open | Must | Planned |
| BASE-4 | Save by itself and recover after a crash or a closed tab | Close the tab mid-work and reopen it: at most one minute is lost | Should | Planned |
| BASE-5 | Open files saved by any earlier public version | Saved test files from each version open with the same volume, and the steps of a drawn part are still there and can still be edited | Must | Planned |
| BASE-6 | Work in inches as well as millimeters | Type 1 inch, and the part measures 25.4 mm | Should | Planned |
| BASE-7 | Export 3MF for 3D printing | The file opens in a slicer at the right size | Should | Planned |
| BASE-8 | Cut the view open to see inside | A hidden cavity becomes visible, and the part itself doesn’t change | Should | Planned |
| BASE-9 | Carry Paramorph’s own name and icon | The app shows Paramorph’s name and icon, and Chili3D’s name appears only in the credits, notices and licenses | Must | Planned |
| BASE-10 | Have help in English | Every everyday job in stages 2 and 3 has an English page | Should | Planned |
| BASE-11 | Make real screw threads | An M6 thread prints and takes an M6 bolt | Could | Planned |

### CHG: the change panel, stage 3

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| CHG-1 | Change a single part by saying what to change, whether it was drawn here or in another CAD app | “Fit the larger motor, keep the four base holes” works on one drawn and one imported part | Must | Partly |
| CHG-2 | Handle holes, thickness and length first | At least one accepted change of each kind, on drawn and imported parts | Must | Partly |
| CHG-3 | Show the new shape over the old one, with changed faces colored | The part in the file stays the same until Accept is pressed | Must | Planned |
| CHG-4 | Show the receipt beside it: what was asked for, what was kept, and what else moved | It agrees with the checker’s own receipt | Must | Planned |
| CHG-5 | Offer Accept, Adjust and Reject, with one undo for the whole change | After Reject or undo, the checker finds no difference from the original | Must | Partly |
| CHG-6 | Let the person correct the change by hand, with the receipt keeping up | Drag a face, and the receipt shows the new size | Must | Planned |
| CHG-7 | Send a failed check back to the AI, up to a set number of tries | A planted mistake is either fixed or given up at the limit | Must | Planned |
| CHG-8 | Say so when it can’t make a change, and leave the part alone | An impossible request ends with a reason and an unchanged part | Must | Planned |
| CHG-9 | Keep the editable history of a part that was drawn here | After a change, its steps are still there and can still be edited | Must | Partly |
| CHG-10 | Treat the AI’s answer as a list of allowed operations, never as code to run | A made-up or broken instruction is refused | Must | From Chili3D |
| CHG-11 | Tell the person what leaves their computer before the first AI request | First use names the AI company and what gets sent | Should | Planned |

### RULE: rules that stay true, stage 4

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| RULE-1 | Suggest rules it sees in a part, such as centered, on the same axis or equally spaced | It finds the rules listed by hand for the trial parts, and none counts until the person accepts it | Must | Planned |
| RULE-2 | Keep accepted rules with the part | Save, reopen, and they are still there | Must | Planned |
| RULE-3 | Check every change against the rules, whether the AI or a person made it | Move a centered hole off center by hand, and a warning appears | Must | Planned |
| RULE-4 | Show how far each size can go before something breaks | The part builds just inside the shown limit and breaks just past it | Should | Planned |

### MAKE: making the part and learning from it, stage 5

| ID | What it must do | How to test it | Priority | Today |
| --- | --- | --- | --- | --- |
| MAKE-1 | Correct fits for the person’s own printer | Print, measure, enter the sizes, and the second print fits where the first didn’t | Must | Planned |
| MAKE-2 | Make a one-page sheet of what changed | It prints on one page with old sizes, new sizes and the check result | Should | Planned |
| MAKE-3 | Bring in a part from a scan or photos | The sizes of a known part come back within an agreed error | Could | Planned |

### REL: putting it online

The third column says by which release each row is due. All three due dates fall within the first public version, because that version needs every Must row here to pass.

| ID | What it must do | Due by | How to test it | Priority | Today |
| --- | --- | --- | --- | --- | --- |
| REL-1 | **Decided.** Run on Google | Test version | The address opens, the geometry engine loads, and a STEP file opens | Must | Planned |
| REL-2 | Send no usage data to Chili3D’s author | Test version | Loading the app makes no request to Microsoft Clarity or to a server of Chili3D’s author | Must | Built |
| REL-3 | **Decided** by staying open source. Link to the source of the exact version running | Test version | The link opens the commit that was put online | Must | Built |
| REL-4 | Keep Chili3D’s notices, and use its sketch solver only inside this app | Test version | All its license files ship with the app, and no other repo holds the solver | Must | From Chili3D |
| REL-5 | Hold no keys. Visitors use their own AI key | Test version | A search of the published files finds no key | Must | From Chili3D |
| REL-6 | Go back to the last good version when a release fails | Public release | A deliberately broken test release is replaced by the one before it | Must | Planned |
| REL-7 | Work without an account | Public release | A new browser can draw, save and export with no sign-in | Should | From Chili3D |
| REL-8 | Give visitors the checker’s own receipt too, not only the quick check in the app | Public change panel | A visitor gets the same receipt as a local run gives for the same files | Must | Planned |
| REL-9 | Keep visitors’ files private and delete them after the check | Public change panel | No file is left after a check, and one visitor can’t open another’s | Must | Planned |

## Out of scope for now

- Assemblies with moving joints, drawing sheets, CNC toolpaths, simulation and electronics. Parts can go to those tools as STEP files.
- Rebuilding a full design history from a STEP file.
- Teams, shared editing and payments.
- Matching Fusion feature by feature.

## Limits to work within

**.NET is the main platform for what Paramorph builds.** Chili3D itself is TypeScript and C++, with no Python in it.

**The Google setup is written as code.** Every server, database and setting on Google Cloud should come from files in a repo, so the whole setup can be rebuilt from them.

- **Open source license:** Chili3D is under the [AGPL](https://choosealicense.com/licenses/agpl-3.0/), so anyone who uses a changed version online must be offered its source. This is a reading of the license, not legal advice. Of Paramorph’s repos, only `app` stays under it. On Dec 27, 2026, the [MIT license](../LICENSE) was chosen for all the others. The sync of the shared files brings it to every linked repo but `app`. Code from Chili3D stays in `app`, because it can’t be put under MIT.
- **Sketch solver:** the part that solves sketch constraints isn’t open source. Its license allows free use only inside Chili3D and apps based on it.
- **The checker isn’t fully independent:** it will use the same geometry engine as the app, Open CASCADE 8.0.1, so one engine fault could fool both. CHK-4 exists because that engine failed on nearly identical shapes on Dec 21, 2026.
- **Imported parts have no history:** Paramorph changes their shape, but can’t give them editable steps.
- **Safety rules:** the Dev Bible says how to treat uploaded files and AI answers ([Development assumptions](../standards/dev-bible.md#development-assumptions)), how to keep sign-ins and secrets safe ([Security](../standards/dev-bible.md#security)), and how to check geometry ([Testing](../standards/dev-bible.md#testing)). Its geometry rule covers every test here that checks a shape: volume, bounding box and leftover volume are checked against a named tolerance. Leftover volume is what remains when each shape is subtracted from the other.
- **Browser:** the app needs WebAssembly and WebGL 2, which current browsers have.

## How success is measured

| Version | It works when |
| --- | --- |
| Before the core | The tests of AI-1 and AI-7 pass. The design of AI-1 can add more |
| Core | At least 7 of the 10 trial changes are accepted, at least 2 more than without the checker, and the receipt misses no unwanted change |
| First public version | Someone new signs in with Google, changes a STEP part, saves it, and opens it on another computer without help. Every Must row in ACC, AI, BASE, CHG and REL passes |
| Later | A broken rule is caught on a hand edit, and a second print fits where the first didn’t |

These bars are starting guesses.
