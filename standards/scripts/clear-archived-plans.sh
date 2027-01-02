#!/usr/bin/env bash
# Deletes the finished plans in .plans/archive/ so the weekly sync carries none to main.
# See "Weekly sync" in standards/README.md. Git history keeps every deleted plan.
#
# Usage: clear-archived-plans.sh [target ...]
#   target   "." for the parent repo or a submodule path such as "core".
#            With no targets, every repo is cleared.
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly ARCHIVE_DIRECTORY=".plans/archive"
# Git tracks no empty folder, so this file keeps the archive in place for the next plan.
readonly KEEP_FILE=".gitkeep"

clear_target() {
    local target="$1"
    local archive_path="${REPO_ROOT}/${target}/${ARCHIVE_DIRECTORY}"
    local plan_path

    if [ ! -d "${archive_path}" ]; then
        fail "'${target}' has no ${ARCHIVE_DIRECTORY} folder. Run standards/scripts/sync-standards.sh first."
    fi
    while IFS= read -r plan_path; do
        rm "${plan_path}"
        echo "removed ${target}/${plan_path#"${REPO_ROOT}/${target}/"}"
    done < <(find "${archive_path}" -type f ! -name "${KEEP_FILE}" | sort)
}

main() {
    local target
    if [ "$#" -gt 0 ]; then
        for target in "$@"; do
            clear_target "${target}"
        done
        return
    fi
    while IFS= read -r target; do
        clear_target "${target}"
    done < <(list_all_targets)
}

main "$@"
