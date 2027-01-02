#!/usr/bin/env bash
# Copies the shared standard files into the parent repo and every submodule, and removes
# files that left the standard.
# See standards/README.md.
#
# Usage: sync-standards.sh [--check]
#   --check   change nothing; list every file that differs and exit 1 if any does
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly AGENT_FILE="CLAUDE.md"
readonly AGENT_INTRO="Notes for coding agents working in this repo. Write repo-specific notes above the managed block. The block itself is replaced on every sync."
readonly ALL_REPOS_DIRECTORY="${REPO_ROOT}/standards/sync-to-all-repos"
readonly BLOCK_END="<!-- paramorph-standards:end -->"
readonly BLOCK_START="<!-- paramorph-standards:start -->"
readonly CHECK_FLAG="--check"
readonly DEV_BIBLE_FILE="${REPO_ROOT}/standards/dev-bible.md"
# Agent notes used to live here, with CLAUDE.md as a link to it. The sync folds it into CLAUDE.md.
readonly LEGACY_AGENT_FILE="AGENTS.md"
# Files that moved inside a repo. The sync writes them at their new path and removes them here.
readonly MOVED_FILES=("SECURITY.md")
readonly NON_FORKS_DIRECTORY="${REPO_ROOT}/standards/sync-to-non-forks"
# Holds one folder per repo, named like the repo on GitHub. A file there replaces the shared one.
readonly ONE_REPO_DIRECTORY="${REPO_ROOT}/standards/sync-to-one-repo"
# The parent calls the pipeline from its own checkout, so it keeps its own workflow files.
readonly PARENT_SKIPPED_PREFIX=".github/workflows/"
# Files that left the standard. The sync removes them from every repo, so only a file that every
# repo got from the sync belongs here.
readonly RETIRED_FILES=(".coderabbit.yaml")

check_only=false
drift_count=0

report_drift() {
    echo "DRIFT ${1}/${2}"
    drift_count=$((drift_count + 1))
}

sync_file() {
    local source_file="$1"
    local target="$2"
    local relative_path="$3"
    local destination="${REPO_ROOT}/${target}/${relative_path}"

    if cmp -s "${source_file}" "${destination}"; then
        return
    fi
    if [ "${check_only}" = true ]; then
        report_drift "${target}" "${relative_path}"
        return
    fi
    mkdir -p "$(dirname "${destination}")"
    cp "${source_file}" "${destination}"
    echo "updated ${target}/${relative_path}"
}

# Prints the folder with the files that only this target gets. The folder may not exist.
own_directory_for() {
    local repository
    # Without the return, a failed lookup would name the folder that holds every repo's own files.
    repository="$(github_repository_for "$1")" || return 1
    echo "${ONE_REPO_DIRECTORY}/${repository#*/}"
}

# Copies every file of a source folder, except those that the target has its own version of.
sync_directory() {
    local source_directory="$1"
    local target="$2"
    local own_directory="$3"
    local source_file relative_path

    while IFS= read -r source_file; do
        relative_path="${source_file#"${source_directory}/"}"
        if [ "${target}" = "${PARENT_TARGET}" ] && [[ "${relative_path}" == "${PARENT_SKIPPED_PREFIX}"* ]]; then
            continue
        fi
        if [ "${source_directory}" != "${own_directory}" ] && [ -f "${own_directory}/${relative_path}" ]; then
            continue
        fi
        sync_file "${source_file}" "${target}" "${relative_path}"
    done < <(find "${source_directory}" -type f | sort)
}

write_managed_block() {
    echo "${BLOCK_START}"
    cat "${DEV_BIBLE_FILE}"
    echo "${BLOCK_END}"
}

replace_managed_block() {
    local agent_path="$1"
    local block_file="$2"
    awk -v start="${BLOCK_START}" -v end="${BLOCK_END}" -v block_file="${block_file}" '
        $0 == start { while ((getline line < block_file) > 0) print line; skipping = 1; next }
        $0 == end { skipping = 0; next }
        !skipping { print }
    ' "${agent_path}"
}

# Prints the file that holds a target's current agent notes, or nothing when there is none.
current_agent_path() {
    local target="$1"
    local agent_path="${REPO_ROOT}/${target}/${AGENT_FILE}"
    local legacy_path="${REPO_ROOT}/${target}/${LEGACY_AGENT_FILE}"

    if [ -f "${agent_path}" ] && [ ! -L "${agent_path}" ]; then
        echo "${agent_path}"
    elif [ -f "${legacy_path}" ]; then
        echo "${legacy_path}"
    fi
}

# Prints what a target's CLAUDE.md should contain.
render_agent_file() {
    local target="$1"
    local block_file="$2"
    local agent_path repository
    agent_path="$(current_agent_path "${target}")"
    repository="$(github_repository_for "${target}")"

    if [ -z "${agent_path}" ]; then
        printf '# %s\n\n%s\n\n' "${repository#*/}" "${AGENT_INTRO}"
        cat "${block_file}"
    elif grep -qxF -- "${BLOCK_START}" "${agent_path}"; then
        replace_managed_block "${agent_path}" "${block_file}"
    else
        cat "${agent_path}"
        echo
        cat "${block_file}"
    fi
}

remove_path() {
    local target="$1"
    local relative_path="$2"
    local path="${REPO_ROOT}/${target}/${relative_path}"

    if [ ! -e "${path}" ] && [ ! -L "${path}" ]; then
        return
    fi
    if [ "${check_only}" = true ]; then
        report_drift "${target}" "${relative_path}"
        return
    fi
    rm "${path}"
    echo "removed ${target}/${relative_path}"
}

# Removes AGENTS.md and the CLAUDE.md link to it, once their notes are rendered.
retire_legacy_agent_files() {
    local target="$1"

    remove_path "${target}" "${LEGACY_AGENT_FILE}"
    if [ -L "${REPO_ROOT}/${target}/${AGENT_FILE}" ]; then
        remove_path "${target}" "${AGENT_FILE}"
    fi
}

retire_old_files() {
    local target="$1"
    local relative_path

    for relative_path in "${MOVED_FILES[@]}" "${RETIRED_FILES[@]}"; do
        remove_path "${target}" "${relative_path}"
    done
}

sync_agents() {
    local target="$1"
    local work_directory="$2"
    local block_file="${work_directory}/block.md"
    local rendered_file="${work_directory}/agent.md"

    write_managed_block > "${block_file}"
    render_agent_file "${target}" "${block_file}" > "${rendered_file}"
    retire_legacy_agent_files "${target}"
    sync_file "${rendered_file}" "${target}" "${AGENT_FILE}"
}

sync_target() {
    local target="$1"
    local work_directory="$2"
    local own_directory
    own_directory="$(own_directory_for "${target}")"

    if [ ! -e "${REPO_ROOT}/${target}/.git" ]; then
        fail "'${target}' is not checked out. Run: git submodule update --init"
    fi
    sync_directory "${ALL_REPOS_DIRECTORY}" "${target}" "${own_directory}"
    if ! is_forked_target "${target}"; then
        sync_directory "${NON_FORKS_DIRECTORY}" "${target}" "${own_directory}"
    fi
    if [ -d "${own_directory}" ]; then
        sync_directory "${own_directory}" "${target}" "${own_directory}"
    fi
    retire_old_files "${target}"
    sync_agents "${target}" "${work_directory}"
}

main() {
    if [ "${1:-}" = "${CHECK_FLAG}" ]; then
        check_only=true
    elif [ "$#" -gt 0 ]; then
        fail "unknown argument '$1'. Usage: sync-standards.sh [${CHECK_FLAG}]"
    fi

    local work_directory target
    work_directory="$(mktemp -d)"
    # Expanded now on purpose: the local variable is gone by the time the trap runs.
    # shellcheck disable=SC2064
    trap "rm -rf '${work_directory}'" EXIT

    while IFS= read -r target; do
        sync_target "${target}" "${work_directory}"
    done < <(list_all_targets)

    if [ "${drift_count}" -gt 0 ]; then
        echo "${drift_count} file(s) differ from the standard. Run standards/scripts/sync-standards.sh to fix." >&2
        exit 1
    fi
    echo "Every repo matches the standard."
}

main "$@"
