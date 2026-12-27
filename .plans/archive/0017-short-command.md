# Paramorph Code Reviewer: a short command without folder paths

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Done
- Started: 2026-12-27

## Goal

The owner types `claude-reviewer accept studio 12` in any folder. The messages of the reviewer's commands never show the owner's home folder or user name.

## Out of scope

- A new name for the command, the folder or the LaunchAgent.
- The table "Files on the Mac" in the README. Whoever removes a stuck lock or reads the log needs those places. They start with `~`, so they name nobody.
- `poll.log`, which stays on the Mac.
- What Claude writes in a review. No description, comment, thread or review in the nine repos held a folder of the owner's Mac on 2026-12-27.
- The stack trace of an unexpected error. It names the program's files with their whole path, and without them nobody could find the bug.

## Approach

- `setup` links `~/.local/bin/claude-reviewer` to the launcher that it already writes. The launcher holds the paths, so the old way to start it keeps working.
- Setup never replaces another program with that name. It says so and finishes.
- When the terminal would not find the command, setup says which folder to put on the PATH.
- `status` and `setup` print no path that shows the owner's home folder. The two places in it that `setup` has to name start with `~`: `~/.local/bin` and `~/.claude/settings.json`. The reviewer's own files are named by what they are for, for example "the reviewer's settings file", and Claude Code's settings with their folder, as `.claude/settings.json`, when they are not valid JSON.
- The Claude Code deny rules match `accept` anywhere after the program's name, such as after the quote that closes a path.

## Steps

- [x] The command, the output, the deny rules and the README, in one pull request

## Done when

Unit tests show that:

- setup links the command, does so again without an error, and leaves another program with that name alone,
- `status` and `setup` print no path with the owner's home folder, also when a file cannot be read or written,
- the deny rules stop `accept` by the short command, by its full path with and without quotes, with escaped quotes, with extra spaces and as a list of quoted words, and through `main.ts`.

## Decisions

- The command keeps the name `claude-reviewer`. The old deny rule, where the owner let `setup` add it, already stops the plain form `claude-reviewer accept`. The other forms are stopped only once the owner says yes to the new rules. A new name would have no rule at all until then.
- The old launcher path has a space, so it is typed in quotes, and the old rule did not match a quote between the name and `accept`. One rule with a star for each program closes that, and escaped quotes, extra spaces and a list of quoted words too. The list matters most: a script can give a program that it starts that way an interactive terminal. Rules with the two quotes were tried first: they missed an escaped quote. Rules with a space on both sides of `accept` missed the list. A try in Claude Code itself on 2026-12-27, with a rule of the same form for a harmless stand-in program, stopped all five ways to type the command and let its other commands run. The cost: a shell command that names the program and has `accept` later on, also inside a word such as "accepted", is stopped too. A rule cannot stop everything that a program could build, so the interactive terminal and the typed number stay as they are. Until the owner lets `setup` add them, only the check for an interactive terminal and the typed number stand in the way of the other forms.
- `~/.local/bin` is where Claude Code's own installer puts `claude`, so it is usually on the PATH already, and it needs no administrator rights.
