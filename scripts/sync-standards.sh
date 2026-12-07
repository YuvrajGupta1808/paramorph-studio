#!/usr/bin/env bash
# Copies the shared standard files into the parent repo and every submodule.
# See dev-bible/repo-standard.md.
#
# Usage: sync-standards.sh [--check]
#   --check   change nothing; list every file that differs and exit 1 if any does
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly AGENTS_FILE="AGENTS.md"
readonly AGENTS_INTRO="Notes for coding agents working in this repo. Write repo-specific notes above the managed block. The block itself is replaced on every sync."
readonly AGENTS_LINK="CLAUDE.md"
readonly BLOCK_END="<!-- paramorph-standards:end -->"
readonly BLOCK_START="<!-- paramorph-standards:start -->"
readonly CHECK_FLAG="--check"
readonly COMMON_DIRECTORY="${REPO_ROOT}/standards/common"
readonly CORE_RULES_FILE="${REPO_ROOT}/dev-bible/core-rules.md"
readonly OWNED_DIRECTORY="${REPO_ROOT}/standards/owned"
# The parent calls the pipeline from its own checkout, so it keeps its own workflow files.
readonly PARENT_SKIPPED_PREFIX=".github/workflows/"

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

sync_directory() {
    local source_directory="$1"
    local target="$2"
    local source_file relative_path

    while IFS= read -r source_file; do
        relative_path="${source_file#"${source_directory}/"}"
        if [ "${target}" = "${PARENT_TARGET}" ] && [[ "${relative_path}" == "${PARENT_SKIPPED_PREFIX}"* ]]; then
            continue
        fi
        sync_file "${source_file}" "${target}" "${relative_path}"
    done < <(find "${source_directory}" -type f | sort)
}

write_managed_block() {
    echo "${BLOCK_START}"
    cat "${CORE_RULES_FILE}"
    echo "${BLOCK_END}"
}

replace_managed_block() {
    local agents_path="$1"
    local block_file="$2"
    awk -v start="${BLOCK_START}" -v end="${BLOCK_END}" -v block_file="${block_file}" '
        $0 == start { while ((getline line < block_file) > 0) print line; skipping = 1; next }
        $0 == end { skipping = 0; next }
        !skipping { print }
    ' "${agents_path}"
}

# Prints what a target's AGENTS.md should contain.
render_agents_file() {
    local target="$1"
    local block_file="$2"
    local agents_path="${REPO_ROOT}/${target}/${AGENTS_FILE}"
    local repository
    repository="$(github_repository_for "${target}")"

    if [ ! -f "${agents_path}" ]; then
        printf '# %s\n\n%s\n\n' "${repository#*/}" "${AGENTS_INTRO}"
        cat "${block_file}"
    elif grep -qxF -- "${BLOCK_START}" "${agents_path}"; then
        replace_managed_block "${agents_path}" "${block_file}"
    else
        cat "${agents_path}"
        echo
        cat "${block_file}"
    fi
}

sync_agents_link() {
    local target="$1"
    local link_path="${REPO_ROOT}/${target}/${AGENTS_LINK}"

    if [ -e "${link_path}" ] || [ -L "${link_path}" ]; then
        return
    fi
    if [ "${check_only}" = true ]; then
        report_drift "${target}" "${AGENTS_LINK}"
        return
    fi
    ln -s "${AGENTS_FILE}" "${link_path}"
    echo "linked ${target}/${AGENTS_LINK}"
}

sync_agents() {
    local target="$1"
    local work_directory="$2"
    local block_file="${work_directory}/block.md"
    local rendered_file="${work_directory}/agents.md"

    write_managed_block > "${block_file}"
    render_agents_file "${target}" "${block_file}" > "${rendered_file}"
    sync_file "${rendered_file}" "${target}" "${AGENTS_FILE}"
    sync_agents_link "${target}"
}

sync_target() {
    local target="$1"
    local work_directory="$2"

    if [ ! -e "${REPO_ROOT}/${target}/.git" ]; then
        fail "'${target}' is not checked out. Run: git submodule update --init"
    fi
    sync_directory "${COMMON_DIRECTORY}" "${target}"
    if ! is_forked_target "${target}"; then
        sync_directory "${OWNED_DIRECTORY}" "${target}"
    fi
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
        echo "${drift_count} file(s) differ from the standard. Run scripts/sync-standards.sh to fix." >&2
        exit 1
    fi
    echo "Every repo matches the standard."
}

main "$@"
