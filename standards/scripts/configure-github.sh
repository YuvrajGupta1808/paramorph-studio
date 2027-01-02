#!/usr/bin/env bash
# Applies the standard GitHub settings, security features, variables and rulesets.
# See "GitHub settings" in standards/README.md. Safe to run again at any time.
#
# Usage: configure-github.sh [target ...]
#   target   "." for the parent repo or a submodule path such as "core".
#            With no targets, every repo is configured.
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly GITHUB_DIRECTORY="${REPO_ROOT}/standards/github-settings"
readonly PARENT_VARIABLES_NAME="studio"
readonly VARIABLES_DIRECTORY="${REPO_ROOT}/standards/ci-variables"

require_tools() {
    command -v gh > /dev/null || fail "the GitHub CLI (gh) is required"
    command -v jq > /dev/null || fail "jq is required"
}

require_integration_branch() {
    local repository="$1"
    gh api "repos/${repository}/branches/${INTEGRATION_BRANCH}" > /dev/null 2>&1 \
        || fail "${repository} has no '${INTEGRATION_BRANCH}' branch yet. Create it first."
}

apply_repository_settings() {
    local repository="$1"
    gh api --method PATCH "repos/${repository}" --input "${GITHUB_DIRECTORY}/repository.json" > /dev/null
    echo "  settings applied"
}

apply_security_features() {
    local repository="$1"
    gh api --method PUT "repos/${repository}/vulnerability-alerts" > /dev/null
    gh api --method PUT "repos/${repository}/automated-security-fixes" > /dev/null
    gh api --method PUT "repos/${repository}/private-vulnerability-reporting" > /dev/null
    echo "  security features on"
}

apply_workflow_permissions() {
    local repository="$1"
    gh api --method PUT "repos/${repository}/actions/permissions/workflow" \
        --field default_workflow_permissions=read \
        --field can_approve_pull_request_reviews=false > /dev/null
    echo "  workflow token read-only"
}

find_variables_file() {
    local target="$1"
    local name="${target}"
    if [ "${target}" = "${PARENT_TARGET}" ]; then
        name="${PARENT_VARIABLES_NAME}"
    fi
    echo "${VARIABLES_DIRECTORY}/${name}.env"
}

apply_variables() {
    local repository="$1"
    local variables_file="$2"
    local name value

    if [ ! -f "${variables_file}" ]; then
        return
    fi
    while IFS='=' read -r name value; do
        gh variable set "${name}" --repo "${repository}" --body "${value}"
    done < <(grep -Ev '^(#|$)' "${variables_file}")
    echo "  variables applied from ${variables_file##*/}"
}

apply_ruleset() {
    local repository="$1"
    local ruleset_file="$2"
    local name existing_id
    name="$(jq --raw-output '.name' "${ruleset_file}")"
    existing_id="$(gh api "repos/${repository}/rulesets" --jq ".[] | select(.name == \"${name}\") | .id")"

    if [ -n "${existing_id}" ]; then
        gh api --method PUT "repos/${repository}/rulesets/${existing_id}" --input "${ruleset_file}" > /dev/null
    else
        gh api --method POST "repos/${repository}/rulesets" --input "${ruleset_file}" > /dev/null
    fi
    echo "  ruleset '${name}' applied"
}

apply_rulesets() {
    local repository="$1"
    local ruleset_file
    for ruleset_file in "${GITHUB_DIRECTORY}"/rulesets/*.json; do
        apply_ruleset "${repository}" "${ruleset_file}"
    done
}

# GitHub refuses default setup when a repo has no language CodeQL supports yet,
# so a failure here is reported and does not stop the run.
enable_code_scanning() {
    local repository="$1"
    if gh api --method PATCH "repos/${repository}/code-scanning/default-setup" --field state=configured > /dev/null 2>&1; then
        echo "  CodeQL default setup on"
    else
        echo "  CodeQL default setup not available yet (run again once the repo has code)"
    fi
}

configure_target() {
    local target="$1"
    local repository
    repository="$(build_github_repository_name "${target}")"

    echo "${repository}"
    require_integration_branch "${repository}"
    apply_repository_settings "${repository}"
    apply_security_features "${repository}"
    apply_workflow_permissions "${repository}"
    apply_variables "${repository}" "$(find_variables_file "${target}")"
    apply_rulesets "${repository}"
    enable_code_scanning "${repository}"
}

main() {
    require_tools
    local target
    if [ "$#" -gt 0 ]; then
        for target in "$@"; do
            configure_target "${target}"
        done
        return
    fi
    while IFS= read -r target; do
        configure_target "${target}"
    done < <(list_all_targets)
}

main "$@"
