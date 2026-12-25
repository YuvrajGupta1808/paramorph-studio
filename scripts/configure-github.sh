#!/usr/bin/env bash
# Applies the standard GitHub settings, security features, variables and rulesets.
# See "Maintaining the repos" in README.md. Safe to run again at any time.
#
# Usage: configure-github.sh [--claude-reviewer] [target ...]
#   --claude-reviewer   apply only the claude-reviewer ruleset, which requires the "Claude reviewer"
#                       check from the App in PARAMORPH_REVIEWER_APP_ID, then allow auto-merge.
#                       The default run leaves both alone.
#   target              "." for the parent repo or a submodule path such as "core".
#                       With no targets, every repo is configured.
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly GITHUB_DIRECTORY="${REPO_ROOT}/standards/github-settings"
readonly APP_ID_PATTERN='^[0-9]+$'
readonly CLAUDE_REVIEWER_FLAG="--claude-reviewer"
readonly CLAUDE_REVIEWER_RULESET="${GITHUB_DIRECTORY}/claude-reviewer/ruleset.json"
readonly CLAUDE_REVIEWER_RULESET_NAME="claude-reviewer"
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

# Prints the ID of the repo's claude-reviewer ruleset when it is active, or nothing.
active_reviewer_ruleset_id() {
    local repository="$1"
    gh api "repos/${repository}/rulesets" \
        --jq ".[] | select(.name == \"${CLAUDE_REVIEWER_RULESET_NAME}\" and .enforcement == \"active\") | .id"
}

# Auto-merge stays allowed only where the claude-reviewer ruleset is active, so a re-run
# never turns it on in a repo whose merges the reviewer does not gate.
apply_repository_settings() {
    local repository="$1"
    local allow_auto_merge=false
    if [ -n "$(active_reviewer_ruleset_id "${repository}")" ]; then
        allow_auto_merge=true
    fi
    jq --argjson allowed "${allow_auto_merge}" '.allow_auto_merge = $allowed' "${GITHUB_DIRECTORY}/repository.json" \
        | gh api --method PATCH "repos/${repository}" --input - > /dev/null
    echo "  settings applied (auto-merge allowed: ${allow_auto_merge})"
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

variables_file_for() {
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
    repository="$(github_repository_for "${target}")"

    echo "${repository}"
    require_integration_branch "${repository}"
    apply_repository_settings "${repository}"
    apply_security_features "${repository}"
    apply_workflow_permissions "${repository}"
    apply_variables "${repository}" "$(variables_file_for "${target}")"
    apply_rulesets "${repository}"
    enable_code_scanning "${repository}"
}

require_reviewer_app_id() {
    if [[ ! "${PARAMORPH_REVIEWER_APP_ID:-}" =~ ${APP_ID_PATTERN} ]]; then
        fail "${CLAUDE_REVIEWER_FLAG} needs PARAMORPH_REVIEWER_APP_ID, the Claude reviewer App's numeric ID"
    fi
}

# Writes the claude-reviewer ruleset with the App's ID, so only that App's check counts.
render_reviewer_ruleset() {
    local destination="$1"
    jq --argjson app_id "${PARAMORPH_REVIEWER_APP_ID}" \
        '(.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].integration_id) = $app_id' \
        "${CLAUDE_REVIEWER_RULESET}" > "${destination}"
}

# Set by configure_reviewer_all once the ruleset is rendered with the App's ID.
reviewer_ruleset_file=""

configure_reviewer_target() {
    local target="$1"
    local repository
    repository="$(github_repository_for "${target}")"

    echo "${repository}"
    apply_ruleset "${repository}" "${reviewer_ruleset_file}"
    if [ -z "$(active_reviewer_ruleset_id "${repository}")" ]; then
        fail "the ${CLAUDE_REVIEWER_RULESET_NAME} ruleset is not active in ${repository}, so auto-merge stays off"
    fi
    gh api --method PATCH "repos/${repository}" --field allow_auto_merge=true > /dev/null
    echo "  auto-merge allowed"
}

for_each_target() {
    local configure="$1"
    shift
    local target
    if [ "$#" -gt 0 ]; then
        for target in "$@"; do
            "${configure}" "${target}"
        done
        return
    fi
    while IFS= read -r target; do
        "${configure}" "${target}"
    done < <(list_all_targets)
}

configure_reviewer_all() {
    local work_directory
    work_directory="$(mktemp -d)"
    # Expanded now on purpose: the local variable is gone by the time the trap runs.
    # shellcheck disable=SC2064
    trap "rm -rf '${work_directory}'" EXIT
    reviewer_ruleset_file="${work_directory}/ruleset.json"
    render_reviewer_ruleset "${reviewer_ruleset_file}"
    for_each_target configure_reviewer_target "$@"
}

main() {
    require_tools
    if [ "${1:-}" = "${CLAUDE_REVIEWER_FLAG}" ]; then
        shift
        require_reviewer_app_id
        configure_reviewer_all "$@"
        return
    fi
    for_each_target configure_target "$@"
}

main "$@"
