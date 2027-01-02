#!/usr/bin/env bash
# Project-wide settings shared by the scripts in standards/scripts/.

# Submodule paths that are forks of someone else's repo. They keep their own
# .editorconfig, .gitignore and LICENSE and receive only the files in standards/sync-to-all-repos
# and in their own folder in standards/sync-to-one-repo.
readonly FORKED_TARGETS=("app")

readonly GITHUB_OWNER="YuvrajGupta1808"
readonly INTEGRATION_BRANCH="develop"
readonly PARENT_REPOSITORY="paramorph-studio"
