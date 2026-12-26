#!/usr/bin/env bash
# Turns on GitHub's auto-merge for one pull request, only where the target branch's active
# rules require the "Claude reviewer" check from the reviewer App. See "Branches and pull
# requests" in standards/dev-bible.md.
#
# Usage: PARAMORPH_REVIEWER_APP_ID=<App ID> auto-merge.sh <repo> <number>
#   repo     "studio" or "." for the parent repo, or a submodule such as "core" or "paramorph-core"
#   number   the pull request's number
# It squashes into develop and makes a merge commit into main. It never uses --admin.
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly APP_ID_PATTERN='^[0-9]+$'
readonly NUMBER_PATTERN='^[1-9][0-9]*$'
readonly OPEN_STATE="open"
readonly REPOSITORY_PREFIX="paramorph-"
readonly REVIEWER_CHECK="Claude reviewer"
readonly STUDIO_ALIAS="studio"

usage() {
    fail "usage: PARAMORPH_REVIEWER_APP_ID=<App ID> auto-merge.sh <repo> <number>"
}

# Turns "studio", "core" or "paramorph-core" into a target that lib/repos.sh knows.
target_for() {
    local name="$1"
    if [ "${name}" = "${STUDIO_ALIAS}" ] || [ "${name}" = "${PARENT_REPOSITORY}" ]; then
        echo "${PARENT_TARGET}"
        return
    fi
    echo "${name#"${REPOSITORY_PREFIX}"}"
}

merge_method_for() {
    local base="$1"
    case "${base}" in
        "${INTEGRATION_BRANCH}") echo "--squash" ;;
        "${RELEASE_BRANCH}") echo "--merge" ;;
        *) fail "auto-merge is only for pull requests into ${INTEGRATION_BRANCH} or ${RELEASE_BRANCH}, not '${base}'" ;;
    esac
}

# Prints the IDs of the rulesets whose rules on this branch require the reviewer's check from this App.
reviewer_ruleset_ids() {
    local repository="$1"
    local base="$2"
    local app_id="$3"
    gh api "repos/${repository}/rules/branches/${base}" --jq "
        .[] | select(.type == \"required_status_checks\")
        | select(any(.parameters.required_status_checks[]; .context == \"${REVIEWER_CHECK}\" and .integration_id == ${app_id}))
        | .ruleset_id"
}

# The rules endpoint lists only active rules; each ruleset is read as well, so a disabled one never counts.
require_reviewer_rule() {
    local repository="$1"
    local base="$2"
    local app_id="$3"
    local ruleset_id
    while IFS= read -r ruleset_id; do
        if [ -n "${ruleset_id}" ] && [ "$(gh api "repos/${repository}/rulesets/${ruleset_id}" --jq '.enforcement')" = "active" ]; then
            return
        fi
    done < <(reviewer_ruleset_ids "${repository}" "${base}" "${app_id}")
    fail "${base} in ${repository} has no active rule requiring \"${REVIEWER_CHECK}\" from App ${app_id}; auto-merge stays off"
}

main() {
    if [ "$#" -ne 2 ] || [[ ! "$2" =~ ${NUMBER_PATTERN} ]]; then
        usage
    fi
    if [[ ! "${PARAMORPH_REVIEWER_APP_ID:-}" =~ ${APP_ID_PATTERN} ]]; then
        fail "PARAMORPH_REVIEWER_APP_ID must be the Claude reviewer App's numeric ID"
    fi
    local number="$2"
    local repository pull state base method
    repository="$(github_repository_for "$(target_for "$1")")"
    pull="$(gh api "repos/${repository}/pulls/${number}" --jq '"\(.state) \(.base.ref)"')"
    read -r state base <<< "${pull}"
    if [ "${state}" != "${OPEN_STATE}" ]; then
        fail "${repository}#${number} is not open"
    fi
    method="$(merge_method_for "${base}")"
    require_reviewer_rule "${repository}" "${base}" "${PARAMORPH_REVIEWER_APP_ID}"
    gh pr merge "${number}" --repo "${repository}" --auto "${method}"
    echo "Auto-merge is on for ${repository}#${number} (${method#--}). GitHub merges it once every required check passes."
}

main "$@"
