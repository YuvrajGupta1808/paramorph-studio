# Plans

Each feature in this repo starts as a plan in this folder. So does a larger fix, a refactor or a test change that links no issue. Outside paramorph-studio, it may link a plan there instead.

- An active plan sits here, named `<issue number>-<short-name>.md`, for example `0012-proof-match-score.md`. Without an issue it is named `<short-name>.md`.
- A plan may also be a folder with a `README.md` and a file for each area that changes, for example `0012-proof-match-score/` with `backend.md` and `database.md` in it. The folder is named like a file, without the ending.
- A finished plan is moved to `archive/` by its last pull request. The archive is emptied before each weekly merge into `main`.
- To start one, copy `TEMPLATE.md`.

The other rules are in the [Dev Bible](https://github.com/YuvrajGupta1808/paramorph-studio/blob/main/standards/dev-bible.md#planning). It names only the single file, but a folder counts too.
