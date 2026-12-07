#!/usr/bin/env bash
# Shared helpers: where the repos are and what they are called on GitHub.
# A "target" is a path relative to the parent repo: "." for the parent itself,
# or a submodule path such as "core".

readonly PARENT_TARGET="."

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
readonly REPO_ROOT

# shellcheck source=../../standards/config.sh
source "${REPO_ROOT}/standards/config.sh"

fail() {
    echo "error: $*" >&2
    exit 1
}

github_repository_for() {
    local target="$1"
    if [ "${target}" = "${PARENT_TARGET}" ]; then
        echo "${GITHUB_OWNER}/${PARENT_REPOSITORY}"
        return
    fi
    local url
    url="$(git config --file "${REPO_ROOT}/.gitmodules" "submodule.${target}.url")" \
        || fail "no submodule named '${target}' in .gitmodules"
    url="${url#https://github.com/}"
    echo "${url%.git}"
}

is_forked_target() {
    local target="$1"
    local forked
    for forked in "${FORKED_TARGETS[@]}"; do
        if [ "${forked}" = "${target}" ]; then
            return 0
        fi
    done
    return 1
}

list_submodule_targets() {
    git config --file "${REPO_ROOT}/.gitmodules" --get-regexp '^submodule\..*\.path$' \
        | awk '{ print $2 }' \
        | sort
}

list_all_targets() {
    echo "${PARENT_TARGET}"
    list_submodule_targets
}
